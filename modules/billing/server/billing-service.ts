import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { CreditLedger } from '@ellie/mod-credits/contracts';
import type { Logger } from '@ellie/observability';
import type { AdminPlanDto, BillingOverviewDto, PlanDto, SubscriptionDto, SubscriptionStatus, UpdatePlanInput } from '../contracts';
import type { TxClient } from '@ellie/db';
import { configurePortal } from './plans';
import { CREDIT_GRANTING_REASONS, InvalidWebhookSignatureError, normaliseStatus, type BillingEvent, type BillingGateway } from '../domain/billing-events';

export interface BillingServiceDeps {
  db: DbClient;
  ledger: CreditLedger;
  /** Null when Stripe isn't configured: plans still show, checkout/portal are unavailable. */
  gateway: BillingGateway | null;
  appUrl: string;
  logger: Logger;
}

class BillingNotConfiguredError extends AppError {
  constructor() {
    super('UNAVAILABLE', 'Payments aren’t set up in this environment yet.');
  }
}

const PLAN_SELECT = { key: true, name: true, description: true, priceCents: true, currency: true, monthlyCredits: true } as const;

export class BillingService {
  constructor(private readonly deps: BillingServiceDeps) {}

  async overview(userId: string): Promise<BillingOverviewDto> {
    const [plans, subscription] = await Promise.all([
      this.deps.db.billingPlan.findMany({ where: { enabled: true }, orderBy: { sortOrder: 'asc' }, select: PLAN_SELECT }),
      this.deps.db.billingSubscription.findUnique({ where: { userId } }),
    ]);
    return {
      configured: Boolean(this.deps.gateway),
      plans: plans as PlanDto[],
      subscription: toSubscriptionDto(subscription),
    };
  }

  /** Stripe Checkout for a plan. Existing subscribers change plans in the Customer Portal instead. */
  async checkout(user: { id: string; email: string; name: string }, planKey: string): Promise<string> {
    const gateway = this.requireGateway();
    const plan = await this.deps.db.billingPlan.findFirst({ where: { key: planKey, enabled: true } });
    if (!plan) throw new NotFoundError('Plan', planKey);
    if (!plan.stripePriceId) throw new ValidationError('This plan is not available for purchase yet.');

    const existing = await this.deps.db.billingSubscription.findUnique({ where: { userId: user.id } });
    if (existing && ['active', 'trialing', 'past_due'].includes(existing.status)) {
      throw new ValidationError('You already have a subscription. Use “Manage subscription” to change plans.');
    }
    const customerId = await gateway.ensureCustomer(user, existing?.stripeCustomerId ?? null);
    await this.deps.db.billingSubscription.upsert({
      where: { userId: user.id },
      create: { userId: user.id, stripeCustomerId: customerId },
      update: { stripeCustomerId: customerId },
    });
    return gateway.createCheckout({
      customerId,
      priceId: plan.stripePriceId,
      userId: user.id,
      planKey: plan.key,
      successUrl: `${this.deps.appUrl}/account?checkout=success`,
      cancelUrl: `${this.deps.appUrl}/account?checkout=cancelled`,
    });
  }

  async portal(userId: string): Promise<string> {
    const gateway = this.requireGateway();
    const subscription = await this.deps.db.billingSubscription.findUnique({ where: { userId } });
    if (!subscription) throw new ValidationError('You don’t have a subscription yet.');
    return gateway.createPortal({ customerId: subscription.stripeCustomerId, returnUrl: `${this.deps.appUrl}/account` });
  }

  /**
   * Verifies and applies a webhook. Each Stripe event id is applied exactly once. A bad signature is a
   * 400; anything else (e.g. Stripe unreachable while reading the fresh state) is a 5xx so Stripe retries.
   */
  async handleWebhook(rawBody: Buffer, signature: string): Promise<void> {
    const gateway = this.requireGateway();
    let event: BillingEvent;
    try {
      event = await gateway.parseEvent(rawBody, signature);
    } catch (error) {
      if (error instanceof InvalidWebhookSignatureError) throw new ValidationError('Invalid webhook signature', { reason: error.message });
      throw error;
    }
    await this.apply(event);
  }

  /** Applies a normalised event (public for tests and replays). */
  async apply(event: BillingEvent): Promise<void> {
    if (event.kind === 'ignored') return;
    await this.deps.db.$transaction(async (tx) => {
      const fresh = await tx.stripeEvent.createMany({ data: [{ id: event.eventId, type: event.type }], skipDuplicates: true });
      if (fresh.count === 0) return; // already processed (Stripe retry)

      switch (event.kind) {
        case 'checkout_completed':
          await tx.billingSubscription.upsert({
            where: { userId: event.userId },
            create: { userId: event.userId, stripeCustomerId: event.customerId, stripeSubscriptionId: event.subscriptionId },
            update: { stripeCustomerId: event.customerId, ...(event.subscriptionId ? { stripeSubscriptionId: event.subscriptionId } : {}) },
          });
          return;

        case 'subscription_changed': {
          const plan = event.priceId ? await findPlanByPrice(tx, event.priceId) : null;
          const updated = await tx.billingSubscription.updateMany({
            where: { stripeCustomerId: event.customerId },
            data: {
              stripeSubscriptionId: event.subscriptionId,
              planKey: plan?.key ?? null,
              status: normaliseStatus(event.status),
              currentPeriodEnd: event.currentPeriodEnd,
              cancelAtPeriodEnd: event.cancelAtPeriodEnd,
            },
          });
          if (updated.count === 0) this.deps.logger.warn({ customerId: event.customerId }, 'subscription event for unknown customer');
          return;
        }

        case 'subscription_deleted':
          await tx.billingSubscription.updateMany({
            where: { stripeCustomerId: event.customerId, stripeSubscriptionId: event.subscriptionId },
            data: { status: 'canceled', cancelAtPeriodEnd: false },
          });
          return;

        case 'invoice_paid': {
          if (!event.billingReason || !CREDIT_GRANTING_REASONS.has(event.billingReason)) return;
          const [subscription, plan] = await Promise.all([
            tx.billingSubscription.findUnique({ where: { stripeCustomerId: event.customerId } }),
            event.priceId ? findPlanByPrice(tx, event.priceId) : null,
          ]);
          if (!subscription || !plan) {
            this.deps.logger.error({ invoiceId: event.invoiceId, customerId: event.customerId, priceId: event.priceId }, 'paid invoice without known customer or plan');
            return;
          }
          await this.deps.ledger.renewSubscription(
            tx,
            subscription.userId,
            plan.monthlyCredits,
            `invoice:${event.invoiceId}`,
            `${plan.name} plan: ${plan.monthlyCredits} credits`,
          );
          this.deps.logger.info({ userId: subscription.userId, plan: plan.key, credits: plan.monthlyCredits }, 'subscription credits granted');
          return;
        }
      }
    });
  }

  // ---- Admin ----

  async adminPlans(): Promise<AdminPlanDto[]> {
    return this.deps.db.billingPlan.findMany({
      orderBy: { sortOrder: 'asc' },
      select: { ...PLAN_SELECT, enabled: true, sortOrder: true, stripePriceId: true },
    });
  }

  /**
   * Edits a plan. A new price (or currency) needs a new Stripe price: it is created right away when
   * Stripe is configured; the old price id is kept so existing subscribers still map to this plan.
   */
  async updatePlan(key: string, input: UpdatePlanInput): Promise<AdminPlanDto> {
    const plan = await this.deps.db.billingPlan.findUnique({ where: { key } });
    if (!plan) throw new NotFoundError('Plan', key);
    const priceChanged = input.priceCents !== undefined && input.priceCents !== plan.priceCents;
    const updated = await this.deps.db.billingPlan.update({
      where: { key },
      data: {
        ...input,
        ...(priceChanged && plan.stripePriceId
          ? { stripePriceId: null, legacyPriceIds: { push: plan.stripePriceId } }
          : {}),
      },
    });
    const portalChanged = priceChanged || (input.enabled !== undefined && input.enabled !== plan.enabled);
    if (this.deps.gateway && portalChanged) {
      if (priceChanged) {
        const prices = await this.deps.gateway.syncPrices([updated]);
        await this.deps.db.billingPlan.update({ where: { key }, data: { stripePriceId: prices[key] } });
      }
      // Customers can only switch to current prices of enabled plans.
      await configurePortal(this.deps.db, this.deps.gateway);
    }
    return (await this.adminPlans()).find((p) => p.key === key)!;
  }

  private requireGateway(): BillingGateway {
    if (!this.deps.gateway) throw new BillingNotConfiguredError();
    return this.deps.gateway;
  }
}

/** Current price first, then prices the plan had before (existing subscribers). */
function findPlanByPrice(tx: TxClient, priceId: string) {
  return tx.billingPlan.findFirst({ where: { OR: [{ stripePriceId: priceId }, { legacyPriceIds: { has: priceId } }] } });
}

function toSubscriptionDto(row: { planKey: string | null; status: string; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean } | null): SubscriptionDto {
  if (!row) return { planKey: null, status: 'none', currentPeriodEnd: null, cancelAtPeriodEnd: false };
  return {
    planKey: row.planKey,
    status: row.status as SubscriptionStatus,
    currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
  };
}
