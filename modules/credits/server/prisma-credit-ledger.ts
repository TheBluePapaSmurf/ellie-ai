import { AppError, ValidationError, newId } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import {
  ALPHA_STARTER_CREDITS,
  creditsForCost,
  type CaptureActual,
  type CaptureResult,
  type CreditBalanceDto,
  type CreditHold,
  type CreditLedger,
  type CreditPricer,
  type MeteredFunding,
  type TransactionHandle,
} from '../contracts';

/** Credits (one decimal) ↔ the tenths the tables store. */
export const toTenths = (credits: number): number => Math.round(credits * 10);
export const fromTenths = (tenths: number): number => tenths / 10;

export class InsufficientCreditsError extends AppError {
  constructor(needed: number, available: number) {
    const n = fromTenths(needed);
    const a = fromTenths(available);
    super('PAYMENT_REQUIRED', `This needs about ${n} credits; you have ${a} available.`, {
      details: { needed: n, available: a },
    });
  }
}

/**
 * Ledger on PostgreSQL. Every balance change is a single conditional UPDATE (no read-modify-write),
 * so concurrent requests can never overspend, and settlement uses `status = 'held'` as the guard,
 * so a hold is captured or released exactly once even if a job runs twice.
 *
 * Amounts in the API are credits with one decimal; the tables hold tenths (whole numbers).
 * A hold remembers the rates it was priced at; its capture charges the real cost at those rates,
 * never more than the hold (an overrun is logged), and gives the rest back.
 *
 * Users on a custom plan are funded by `metered` (custom-plans) instead: it is asked first and
 * says whether it handled the call; their credit balance is left untouched.
 */
export class PrismaCreditLedger implements CreditLedger {
  constructor(
    private readonly db: DbClient,
    private readonly starterCredits = ALPHA_STARTER_CREDITS,
    private readonly metered: MeteredFunding | null = null,
    private readonly pricer: CreditPricer | null = null,
    private readonly logger?: Pick<Logger, 'warn'>,
  ) {}

  async reserve(handle: TransactionHandle, userId: string, holds: CreditHold[]): Promise<void> {
    const tx = handle as TxClient;
    if (holds.length === 0) return;
    if (holds.some((h) => !(h.amount >= 0) || Math.abs(toTenths(h.amount) - h.amount * 10) > 1e-6)) throw new ValidationError('Invalid credit amount');
    if (this.metered && (await this.metered.reserve(handle, userId, holds))) return;
    // Free items (revisions) hold nothing on the balance.
    const paid = holds.filter((h) => h.amount > 0);
    if (paid.length === 0) return;
    const total = paid.reduce((sum, h) => sum + toTenths(h.amount), 0);
    const rates = this.pricer ? await this.pricer.rates() : null;

    await this.ensureAccount(tx, userId);
    const updated = await tx.$executeRaw`
      UPDATE credit_accounts SET reserved = reserved + ${total}, updated_at = now()
      WHERE user_id = ${userId} AND balance - reserved >= ${total}`;
    if (updated === 0) {
      const account = await tx.creditAccount.findUnique({ where: { userId }, select: { balance: true, reserved: true } });
      throw new InsufficientCreditsError(total, account ? account.balance - account.reserved : 0);
    }

    await tx.creditReservation.createMany({
      data: paid.map((h) => ({
        id: h.referenceId,
        userId,
        amount: toTenths(h.amount),
        fxRate: rates?.fxRate ?? null,
        creditValueEur: rates?.creditValueEur ?? null,
      })),
    });
    await tx.creditTransaction.createMany({
      data: paid.map((h) => ({
        id: newId(),
        userId,
        type: 'RESERVE',
        amount: toTenths(h.amount),
        referenceId: h.referenceId,
        idempotencyKey: `reserve:${h.referenceId}`,
      })),
    });
  }

  async capture(handle: TransactionHandle, referenceId: string, actual?: CaptureActual): Promise<CaptureResult> {
    if (this.metered) {
      const outcome = await this.metered.settle(handle, referenceId, 'captured', actual);
      if (outcome !== 'none') return { settled: outcome === 'settled', credits: 0 };
    }
    return this.captureCredits(handle as TxClient, referenceId, actual);
  }

  async release(handle: TransactionHandle, referenceId: string): Promise<boolean> {
    if (this.metered) {
      const outcome = await this.metered.settle(handle, referenceId, 'released');
      if (outcome !== 'none') return outcome === 'settled';
    }
    return (await this.releaseCredits(handle as TxClient, [referenceId])) > 0;
  }

  async releaseMany(handle: TransactionHandle, referenceIds: readonly string[]): Promise<number> {
    const tx = handle as TxClient;
    if (referenceIds.length === 0) return 0;
    let meteredReleased = 0;
    if (this.metered) {
      const { owned, released } = await this.metered.releaseMany(handle, referenceIds);
      meteredReleased = released;
      const ownedSet = new Set(owned);
      referenceIds = referenceIds.filter((id) => !ownedSet.has(id));
      if (referenceIds.length === 0) return meteredReleased;
    }
    return meteredReleased + (await this.releaseCredits(tx, referenceIds));
  }

  async canCover(userId: string, holds: CreditHold[]): Promise<boolean> {
    const metered = this.metered ? await this.metered.canCover(userId, holds) : null;
    if (metered !== null) return metered;
    const total = holds.reduce((sum, h) => sum + toTenths(h.amount), 0);
    if (total === 0) return true;
    return toTenths((await this.balance(userId)).available) >= total;
  }

  private async releaseCredits(tx: TxClient, referenceIds: readonly string[]): Promise<number> {
    const released = await tx.$queryRaw<{ id: string; user_id: string; amount: number }[]>`
      UPDATE credit_reservations SET status = 'released', settled_at = now()
      WHERE id = ANY(${[...referenceIds]}::uuid[]) AND status = 'held'
      RETURNING id, user_id, amount`;
    if (released.length === 0) return 0;

    const perUser = new Map<string, number>();
    for (const r of released) perUser.set(r.user_id, (perUser.get(r.user_id) ?? 0) + r.amount);
    for (const [userId, amount] of perUser) {
      await tx.$executeRaw`UPDATE credit_accounts SET reserved = reserved - ${amount}, updated_at = now() WHERE user_id = ${userId}`;
    }
    await tx.creditTransaction.createMany({
      data: released.map((r) => ({
        id: newId(),
        userId: r.user_id,
        type: 'RELEASE',
        amount: r.amount,
        referenceId: r.id,
        idempotencyKey: `release:${r.id}`,
      })),
      skipDuplicates: true,
    });
    return released.length;
  }

  async grant(handle: TransactionHandle, userId: string, amount: number, idempotencyKey: string, note: string): Promise<boolean> {
    const tx = handle as TxClient;
    const tenths = toTenths(amount);
    await this.ensureAccount(tx, userId);
    const inserted = await tx.$executeRaw`
      INSERT INTO credit_transactions (id, user_id, type, amount, idempotency_key, note, created_at)
      VALUES (${newId()}::uuid, ${userId}, 'GRANT', ${tenths}, ${idempotencyKey}, ${note}, now())
      ON CONFLICT (idempotency_key) DO NOTHING`;
    if (inserted === 0) return false;
    await tx.$executeRaw`UPDATE credit_accounts SET balance = balance + ${tenths}, updated_at = now() WHERE user_id = ${userId}`;
    return true;
  }

  async renewSubscription(handle: TransactionHandle, userId: string, credits: number, idempotencyKey: string, note: string): Promise<boolean> {
    const tx = handle as TxClient;
    const tenths = toTenths(credits);
    await this.ensureAccount(tx, userId);
    const claimed = await tx.$executeRaw`
      INSERT INTO credit_transactions (id, user_id, type, amount, idempotency_key, note, created_at)
      VALUES (${newId()}::uuid, ${userId}, 'GRANT', ${tenths}, ${idempotencyKey}, ${note}, now())
      ON CONFLICT (idempotency_key) DO NOTHING`;
    if (claimed === 0) return false;

    // Lock the row, expire last period's unused credits (minus anything currently held), then grant.
    const [account] = await tx.$queryRaw<{ balance: number; reserved: number; subscription_remaining: number }[]>`
      SELECT balance, reserved, subscription_remaining FROM credit_accounts WHERE user_id = ${userId} FOR UPDATE`;
    const expire = Math.max(0, Math.min(account!.subscription_remaining, account!.balance - account!.reserved));
    if (expire > 0) {
      await tx.creditTransaction.create({
        data: { id: newId(), userId, type: 'EXPIRE', amount: expire, idempotencyKey: `expire:${idempotencyKey}`, note: 'Unused subscription credits expired' },
      });
    }
    await tx.$executeRaw`
      UPDATE credit_accounts SET balance = balance - ${expire} + ${tenths}, subscription_remaining = ${tenths}, updated_at = now()
      WHERE user_id = ${userId}`;
    return true;
  }

  async balance(userId: string): Promise<CreditBalanceDto> {
    let account = await this.db.creditAccount.findUnique({ where: { userId }, select: { balance: true, reserved: true, subscriptionRemaining: true } });
    if (!account) {
      await this.db.$transaction((tx) => this.ensureAccount(tx, userId));
      account = await this.db.creditAccount.findUniqueOrThrow({ where: { userId }, select: { balance: true, reserved: true, subscriptionRemaining: true } });
    }
    return {
      balance: fromTenths(account.balance),
      reserved: fromTenths(account.reserved),
      available: fromTenths(account.balance - account.reserved),
      fromSubscription: fromTenths(Math.min(account.subscriptionRemaining, account.balance)),
      funding: this.metered && (await this.metered.isMetered(userId)) ? 'custom' : 'credits',
    };
  }

  private async captureCredits(tx: TxClient, referenceId: string, actual?: CaptureActual): Promise<CaptureResult> {
    // Lock the hold, then price the real cost at the hold's own rates.
    const [hold] = await tx.$queryRaw<{ user_id: string; amount: number; fx_rate: number | null; credit_value_eur: number | null }[]>`
      SELECT user_id, amount, fx_rate, credit_value_eur FROM credit_reservations
      WHERE id = ${referenceId}::uuid AND status = 'held' FOR UPDATE`;
    if (!hold) return { settled: false, credits: 0 };

    let spent = hold.amount;
    if (actual?.providerCostUsd !== undefined && hold.fx_rate !== null && hold.credit_value_eur !== null) {
      const real = toTenths(creditsForCost(actual.providerCostUsd, { fxRate: hold.fx_rate, creditValueEur: hold.credit_value_eur }));
      if (real > hold.amount) {
        this.logger?.warn(
          { referenceId, heldCredits: fromTenths(hold.amount), realCredits: fromTenths(real), providerCostUsd: actual.providerCostUsd },
          'credit capture capped at the hold: the real cost was higher than the estimate',
        );
      }
      spent = Math.min(hold.amount, real);
    }

    await tx.$executeRaw`
      UPDATE credit_reservations SET status = 'captured', captured_amount = ${spent}, settled_at = now()
      WHERE id = ${referenceId}::uuid`;
    await tx.$executeRaw`
      UPDATE credit_accounts SET balance = balance - ${spent}, reserved = reserved - ${hold.amount},
        subscription_remaining = GREATEST(0, subscription_remaining - ${spent}), updated_at = now()
      WHERE user_id = ${hold.user_id}`;
    await tx.creditTransaction.create({
      data: { id: newId(), userId: hold.user_id, type: 'CAPTURE', amount: spent, referenceId, idempotencyKey: `capture:${referenceId}` },
    });
    return { settled: true, credits: fromTenths(spent) };
  }

  /** Creates the account on first use, with the alpha starter grant (exactly once). */
  private async ensureAccount(tx: TxClient, userId: string): Promise<void> {
    const starter = toTenths(this.starterCredits);
    const created = await tx.$executeRaw`
      INSERT INTO credit_accounts (user_id, balance, reserved, created_at, updated_at)
      VALUES (${userId}, ${starter}, 0, now(), now())
      ON CONFLICT (user_id) DO NOTHING`;
    if (created > 0 && starter > 0) {
      await tx.creditTransaction.create({
        data: {
          id: newId(),
          userId,
          type: 'GRANT',
          amount: starter,
          idempotencyKey: `starter:${userId}`,
          note: 'Alpha starter credits',
        },
      });
    }
  }
}
