import { AppError, ValidationError, newId } from '@ellie/core';
import type { DbClient, TxClient } from '@ellie/db';
import {
  ALPHA_STARTER_CREDITS,
  type CreditBalanceDto,
  type CreditHold,
  type CreditLedger,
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
 */
export class PrismaCreditLedger implements CreditLedger {
  constructor(
    private readonly db: DbClient,
    private readonly starterCredits = ALPHA_STARTER_CREDITS,
  ) {}

  async reserve(handle: TransactionHandle, userId: string, holds: CreditHold[]): Promise<void> {
    const tx = handle as TxClient;
    if (holds.length === 0) return;
    if (holds.some((h) => !Number.isInteger(h.amount) || h.amount <= 0)) throw new ValidationError('Invalid credit amount');
    const total = holds.reduce((sum, h) => sum + h.amount, 0);

    await this.ensureAccount(tx, userId);
    const updated = await tx.$executeRaw`
      UPDATE credit_accounts SET reserved = reserved + ${total}, updated_at = now()
      WHERE user_id = ${userId} AND balance - reserved >= ${total}`;
    if (updated === 0) {
      const account = await tx.creditAccount.findUnique({ where: { userId }, select: { balance: true, reserved: true } });
      throw new InsufficientCreditsError(total, account ? account.balance - account.reserved : 0);
    }

    await tx.creditReservation.createMany({
      data: holds.map((h) => ({ id: h.referenceId, userId, amount: h.amount })),
    });
    await tx.creditTransaction.createMany({
      data: holds.map((h) => ({
        id: newId(),
        userId,
        type: 'RESERVE',
        amount: h.amount,
        referenceId: h.referenceId,
        idempotencyKey: `reserve:${h.referenceId}`,
      })),
    });
  }

  capture(handle: TransactionHandle, referenceId: string): Promise<boolean> {
    return this.settle(handle as TxClient, referenceId, 'captured');
  }

  release(handle: TransactionHandle, referenceId: string): Promise<boolean> {
    return this.settle(handle as TxClient, referenceId, 'released');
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

  async balance(userId: string): Promise<CreditBalanceDto> {
    let account = await this.db.creditAccount.findUnique({ where: { userId }, select: { balance: true, reserved: true } });
    if (!account) {
      await this.db.$transaction((tx) => this.ensureAccount(tx, userId));
      account = await this.db.creditAccount.findUniqueOrThrow({ where: { userId }, select: { balance: true, reserved: true } });
    }
    return { balance: account.balance, reserved: account.reserved, available: account.balance - account.reserved };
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
        UPDATE credit_accounts SET balance = balance - ${hold.amount}, reserved = reserved - ${hold.amount}, updated_at = now()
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
