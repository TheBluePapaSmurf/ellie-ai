import { newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { UserDirectory } from '@ellie/mod-auth/contracts';
import { monthStartUtc, type UsageStatements } from '@ellie/mod-custom-plans/contracts';
import type { ModelSource } from '@ellie/mod-models/contracts';
import type { Logger } from '@ellie/observability';
import type { BillingGateway } from '../domain/billing-events';
import { MIN_USAGE_INVOICE_CENTS, invoiceTotalCents, usageInvoiceLines, usagePeriodLabel } from '../domain/usage-invoice';

export interface UsageInvoicerDeps {
  db: DbClient;
  statements: UsageStatements;
  users: UserDirectory;
  models: ModelSource;
  /** Null when Stripe isn't configured: nothing is invoiced (usage keeps waiting). */
  gateway: BillingGateway | null;
  taxRateId: string | null;
  logger: Logger;
  now?: () => Date;
}

export interface UsageInvoiceRunResult {
  invoiced: number;
  carriedOver: number;
  failed: number;
}

/**
 * Monthly invoices for custom-plan usage. For every user with captured, uninvoiced usage from
 * before the current UTC month: claim the charges and create a pending `usage_invoices` row in ONE
 * transaction (so a charge is invoiced exactly once), then create the Stripe invoice. A pending row
 * whose Stripe call failed is retried on the next run (the gateway is idempotent per invoice id).
 * Below Stripe's minimum (€0.50) the usage carries over to the next month.
 */
export class UsageInvoicer {
  constructor(private readonly deps: UsageInvoicerDeps) {}

  async run(): Promise<UsageInvoiceRunResult> {
    const result: UsageInvoiceRunResult = { invoiced: 0, carriedOver: 0, failed: 0 };
    if (!this.deps.gateway) {
      this.deps.logger.debug('usage invoices skipped: Stripe is not configured');
      return result;
    }
    const periodEnd = monthStartUtc(this.deps.now?.() ?? new Date());
    const names = await this.modelNames();

    const retries = await this.deps.db.usageInvoice.findMany({ where: { status: 'pending' }, select: { id: true } });
    for (const { id } of retries) this.count(result, await this.send(id, names));

    for (const userId of await this.deps.statements.usersWithUninvoiced(periodEnd)) {
      const preview = usageInvoiceLines(await this.deps.statements.pending(userId, periodEnd), names);
      if (invoiceTotalCents(preview) < MIN_USAGE_INVOICE_CENTS) {
        result.carriedOver++;
        continue;
      }
      const invoiceId = newId();
      await this.deps.db.$transaction(async (tx) => {
        const claimed = await this.deps.statements.claim(tx, userId, periodEnd, invoiceId);
        await tx.usageInvoice.create({
          data: {
            id: invoiceId,
            userId,
            periodEnd,
            amountCents: invoiceTotalCents(usageInvoiceLines(claimed, names)),
            images: claimed.reduce((sum, line) => sum + line.images, 0),
          },
        });
      });
      this.count(result, await this.send(invoiceId, names));
    }
    if (result.invoiced || result.failed) this.deps.logger.info(result, 'usage invoices run');
    return result;
  }

  private count(result: UsageInvoiceRunResult, sent: boolean): void {
    if (sent) result.invoiced++;
    else result.failed++;
  }

  /** Creates the Stripe invoice for a pending row. False = failed (stays pending for the next run). */
  private async send(invoiceId: string, names: (key: string) => string): Promise<boolean> {
    const { db, gateway, logger } = this.deps;
    const row = await db.usageInvoice.findUnique({ where: { id: invoiceId } });
    if (!row || row.status !== 'pending' || !gateway) return false;
    try {
      const customerId = await this.customerFor(row.userId);
      const lines = usageInvoiceLines(await this.deps.statements.invoiceLines(invoiceId), names);
      const created = await gateway.createUsageInvoice({
        customerId,
        usageInvoiceId: invoiceId,
        description: `Ellie.ai usage, ${usagePeriodLabel(row.periodEnd)} (custom plan, at cost)`,
        lines,
        taxRateId: this.deps.taxRateId,
      });
      await db.usageInvoice.update({
        where: { id: invoiceId },
        data: { status: created.paid ? 'paid' : 'open', stripeInvoiceId: created.invoiceId, hostedUrl: created.hostedUrl, lastError: null },
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error({ invoiceId, userId: row.userId, err: error }, 'usage invoice failed; retried next run');
      await db.usageInvoice.update({ where: { id: invoiceId }, data: { lastError: message.slice(0, 500) } });
      return false;
    }
  }

  /** The user's Stripe customer (created on first use, like at checkout). */
  private async customerFor(userId: string): Promise<string> {
    const existing = await this.deps.db.billingSubscription.findUnique({ where: { userId }, select: { stripeCustomerId: true } });
    if (existing) return existing.stripeCustomerId;
    const user = await this.deps.users.find(userId);
    if (!user) throw new Error(`User ${userId} no longer exists`);
    const customerId = await this.deps.gateway!.ensureCustomer({ id: user.id, email: user.email, name: user.name }, null);
    await this.deps.db.billingSubscription.upsert({
      where: { userId },
      create: { userId, stripeCustomerId: customerId },
      update: {},
    });
    return customerId;
  }

  private async modelNames(): Promise<(key: string) => string> {
    const models = await this.deps.models.list({ includeDisabled: true });
    const names = new Map(models.map((m) => [m.key, m.displayName]));
    return (key) => names.get(key) ?? key;
  }
}
