import { AppError, ValidationError, newId } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';
import {
  ALPHA_STARTER_CREDITS,
  type CaptureActual,
  type CreditBalanceDto,
  type CreditHold,
  type CreditLedger,
  type MeteredFunding,
  type TransactionHandle,
} from '../contracts';

export class InsufficientCreditsError extends AppError {
  constructor(needed: number, available: number) {
    super('PAYMENT_REQUIRED', `This needs ${needed} credits; you have ${available} available.`, {
      details: { needed, available },
    });
  }
}

/**
 * Ledger on PostgreSQL. Every balance change is a single conditional UPDATE (no read-modify-write),
 * so concurrent requests can never overspend, and settlement uses `status = 'held'` as the guard,
 * so a hold is captured or released exactly once even if a job runs twice.
 *
 * Users on a custom plan are funded by `metered` (custom-plans) instead: it is asked first and
 * says whether it handled the call; their credit balance is left untouched.
 */
export class PrismaCreditLedger implements CreditLedger {
  constructor(
    private readonly db: DbClient,
    private readonly starterCredits = ALPHA_STARTER_CREDITS,
    private readonly metered: MeteredFunding | null = null,
  ) {}

  async reserve(handle: TransactionHandle, userId: string, holds: CreditHold[]): Promise<void> {
    const tx = handle as TxClient;
    if (holds.length === 0) return;
    if (holds.some((h) => !Number.isInteger(h.amount) || h.amount < 0)) throw new ValidationError('Invalid credit amount');
    if (this.metered && (await this.metered.reserve(handle, userId, holds))) return;
    // Free items (revisions) hold nothing on the balance.
    const paid = holds.filter((h) => h.amount > 0);
    if (paid.length === 0) return;
    const total = paid.reduce((sum, h) => sum + h.amount, 0);

    await this.ensureAccount(tx, userId);
    const updated = await tx.$executeRaw`
      UPDATE credit_accounts SET reserved = reserved + ${total}, updated_at = now()
      WHERE user_id = ${userId} AND balance - reserved >= ${total}`;
    if (updated === 0) {
      const account = await tx.creditAccount.findUnique({ where: { userId }, select: { balance: true, reserved: true } });
      throw new InsufficientCreditsError(total, account ? account.balance - account.reserved : 0);
    }

    await tx.creditReservation.createMany({
      data: paid.map((h) => ({ id: h.referenceId, userId, amount: h.amount })),
    });
    await tx.creditTransaction.createMany({
      data: paid.map((h) => ({
        id: newId(),
        userId,
        type: 'RESERVE',
        amount: h.amount,
        referenceId: h.referenceId,
        idempotencyKey: `reserve:${h.referenceId}`,
      })),
    });
  }

  capture(handle: TransactionHandle, referenceId: string, actual?: CaptureActual): Promise<boolean> {
    return this.settleAny(handle, referenceId, 'captured', actual);
  }

  release(handle: TransactionHandle, referenceId: string): Promise<boolean> {
    return this.settleAny(handle, referenceId, 'released');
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
    const total = holds.reduce((sum, h) => sum + h.amount, 0);
    if (total === 0) return true;
    return (await this.balance(userId)).available >= total;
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
    await this.ensureAccount(tx, userId);
    const inserted = await tx.$executeRaw`
      INSERT INTO credit_transactions (id, user_id, type, amount, idempotency_key, note, created_at)
      VALUES (${newId()}::uuid, ${userId}, 'GRANT', ${amount}, ${idempotencyKey}, ${note}, now())
      ON CONFLICT (idempotency_key) DO NOTHING`;
    if (inserted === 0) return false;
    await tx.$executeRaw`UPDATE credit_accounts SET balance = balance + ${amount}, updated_at = now() WHERE user_id = ${userId}`;
    return true;
  }

  async renewSubscription(handle: TransactionHandle, userId: string, credits: number, idempotencyKey: string, note: string): Promise<boolean> {
    const tx = handle as TxClient;
    await this.ensureAccount(tx, userId);
    const claimed = await tx.$executeRaw`
      INSERT INTO credit_transactions (id, user_id, type, amount, idempotency_key, note, created_at)
      VALUES (${newId()}::uuid, ${userId}, 'GRANT', ${credits}, ${idempotencyKey}, ${note}, now())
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
      UPDATE credit_accounts SET balance = balance - ${expire} + ${credits}, subscription_remaining = ${credits}, updated_at = now()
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
      balance: account.balance,
      reserved: account.reserved,
      available: account.balance - account.reserved,
      fromSubscription: Math.min(account.subscriptionRemaining, account.balance),
      funding: this.metered && (await this.metered.isMetered(userId)) ? 'custom' : 'credits',
    };
  }

  private async settleAny(handle: TransactionHandle, referenceId: string, to: 'captured' | 'released', actual?: CaptureActual): Promise<boolean> {
    if (this.metered) {
      const outcome = await this.metered.settle(handle, referenceId, to, actual);
      if (outcome !== 'none') return outcome === 'settled';
    }
    return this.settle(handle as TxClient, referenceId, to);
  }

  private async settle(tx: TxClient, referenceId: string, to: 'captured' | 'released'): Promise<boolean> {
    const rows = await tx.$queryRaw<{ user_id: string; amount: number }[]>`
      UPDATE credit_reservations SET status = ${to}, settled_at = now()
      WHERE id = ${referenceId}::uuid AND status = 'held'
      RETURNING user_id, amount`;
    const hold = rows[0];
    if (!hold) return false;

    if (to === 'captured') {
      await tx.$executeRaw`
        UPDATE credit_accounts SET balance = balance - ${hold.amount}, reserved = reserved - ${hold.amount},
          subscription_remaining = GREATEST(0, subscription_remaining - ${hold.amount}), updated_at = now()
        WHERE user_id = ${hold.user_id}`;
    } else {
      await tx.$executeRaw`
        UPDATE credit_accounts SET reserved = reserved - ${hold.amount}, updated_at = now()
        WHERE user_id = ${hold.user_id}`;
    }
    await tx.creditTransaction.create({
      data: {
        id: newId(),
        userId: hold.user_id,
        type: to === 'captured' ? 'CAPTURE' : 'RELEASE',
        amount: hold.amount,
        referenceId,
        idempotencyKey: `${to === 'captured' ? 'capture' : 'release'}:${referenceId}`,
      },
    });
    return true;
  }

  /** Creates the account on first use, with the alpha starter grant (exactly once). */
  private async ensureAccount(tx: TxClient, userId: string): Promise<void> {
    const created = await tx.$executeRaw`
      INSERT INTO credit_accounts (user_id, balance, reserved, created_at, updated_at)
      VALUES (${userId}, ${this.starterCredits}, 0, now(), now())
      ON CONFLICT (user_id) DO NOTHING`;
    if (created > 0 && this.starterCredits > 0) {
      await tx.creditTransaction.create({
        data: {
          id: newId(),
          userId,
          type: 'GRANT',
          amount: this.starterCredits,
          idempotencyKey: `starter:${userId}`,
          note: 'Alpha starter credits',
        },
      });
    }
  }
}
