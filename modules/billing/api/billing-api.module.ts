import { Body, Controller, Get, Headers, HttpCode, Inject, Module, Param, Patch, Post, Req, type DynamicModule } from '@nestjs/common';
import type { Request } from 'express';
import { ValidationError } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { CREDIT_LEDGER, type CreditLedger } from '@ellie/mod-credits/contracts';
import type { Logger } from '@ellie/observability';
import { CurrentUser, DB, LOGGER, Public, RateLimit, RequireRole, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { BILLING_STATS, CheckoutInput, ConfirmCheckoutInput, UpdatePlanInput, type AdminPlanDto, type BillingOverviewDto, type RedirectDto, type UsageInvoiceDto } from '../contracts';
import { PrismaBillingStats } from '../server/billing-stats';
import { BillingService } from '../server/billing-service';
import { StripeGateway } from '../server/stripe-gateway';

const BILLING_SERVICE = Symbol('BILLING_SERVICE');

export interface BillingApiOptions {
  appUrl: string;
  stripeSecretKey?: string;
  stripeWebhookSecret?: string;
}

@Controller('billing')
class BillingController {
  constructor(@Inject(BILLING_SERVICE) private readonly billing: BillingService) {}

  @Get()
  overview(@CurrentUser() user: RequestUser): Promise<BillingOverviewDto> {
    return this.billing.overview(user.id);
  }

  @Get('usage-invoices')
  usageInvoices(@CurrentUser() user: RequestUser): Promise<UsageInvoiceDto[]> {
    return this.billing.usageInvoices(user.id);
  }

  @Post('checkout')
  @RateLimit({ name: 'billing:checkout', limit: 10, windowSeconds: 60 })
  async checkout(@CurrentUser() user: RequestUser, @Body(new ZodPipe(CheckoutInput)) input: CheckoutInput): Promise<RedirectDto> {
    return { url: await this.billing.checkout(user, input.planKey) };
  }

  /** Back from Stripe Checkout: credits and plan show at once, without waiting for the webhook. */
  @Post('checkout/confirm')
  @HttpCode(200)
  @RateLimit({ name: 'billing:confirm', limit: 20, windowSeconds: 60 })
  confirm(@CurrentUser() user: RequestUser, @Body(new ZodPipe(ConfirmCheckoutInput)) input: ConfirmCheckoutInput): Promise<BillingOverviewDto> {
    return this.billing.confirmCheckout(user.id, input.sessionId);
  }

  @Post('portal')
  @RateLimit({ name: 'billing:portal', limit: 10, windowSeconds: 60 })
  async portal(@CurrentUser() user: RequestUser): Promise<RedirectDto> {
    return { url: await this.billing.portal(user.id) };
  }

  /** Stripe → Ellie. Authenticated by Stripe's signature over the RAW body, not by a session. */
  @Public()
  @Post('webhooks/stripe')
  @HttpCode(200)
  async webhook(@Req() req: Request & { rawBody?: Buffer }, @Headers('stripe-signature') signature?: string): Promise<{ received: true }> {
    if (!req.rawBody || !signature) throw new ValidationError('Missing webhook body or signature');
    await this.billing.handleWebhook(req.rawBody, signature);
    return { received: true };
  }
}

@RequireRole('admin')
@Controller('admin/plans')
class AdminPlansController {
  constructor(@Inject(BILLING_SERVICE) private readonly billing: BillingService) {}

  @Get()
  list(): Promise<AdminPlanDto[]> {
    return this.billing.adminPlans();
  }

  @Patch(':key')
  update(@Param('key') key: string, @Body(new ZodPipe(UpdatePlanInput)) input: UpdatePlanInput): Promise<AdminPlanDto> {
    return this.billing.updatePlan(key, input);
  }
}

@Module({})
export class BillingApiModule {
  static forRoot(options: BillingApiOptions): DynamicModule {
    return {
      module: BillingApiModule,
      global: true,
      controllers: [BillingController, AdminPlansController],
      providers: [
        {
          provide: BILLING_SERVICE,
          inject: [DB, CREDIT_LEDGER, LOGGER],
          useFactory: (db: DbClient, ledger: CreditLedger, logger: Logger) =>
            new BillingService({
              db,
              ledger,
              gateway: options.stripeSecretKey ? new StripeGateway(options.stripeSecretKey, options.stripeWebhookSecret) : null,
              appUrl: options.appUrl,
              logger: logger.child({ component: 'billing' }),
            }),
        },
        { provide: BILLING_STATS, inject: [DB], useFactory: (db: DbClient) => new PrismaBillingStats(db) },
      ],
      exports: [BILLING_STATS],
    };
  }
}
