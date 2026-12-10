import { Body, Controller, Get, Global, Inject, Module, Patch, type DynamicModule } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { AI_COST_ESTIMATOR, type AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { CurrentUser, DB, LOGGER, RequireRole, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import {
  CREDIT_LEDGER,
  CREDIT_PRICER,
  CREDIT_STATS,
  CreditSettingsInput,
  METERED_FUNDING,
  type CreditBalanceDto,
  type CreditLedger,
  type CreditPriceDto,
  type CreditSettingsDto,
  type MeteredFunding,
} from '../contracts';
import { CreditPriceList } from '../server/credit-price-list';
import { PrismaCreditPricer } from '../server/credit-pricer';
import { PrismaCreditStats } from '../server/credit-stats';
import { PrismaCreditLedger } from '../server/prisma-credit-ledger';

const PRICE_LIST = Symbol('CREDIT_PRICE_LIST');

export interface CreditsApiOptions {
  /** Euros per US dollar (USD_EUR_RATE). */
  usdEurRate: number;
}

@Controller('credits')
class CreditsController {
  constructor(
    @Inject(CREDIT_LEDGER) private readonly ledger: CreditLedger,
    @Inject(PRICE_LIST) private readonly prices: CreditPriceList,
  ) {}

  @Get()
  balance(@CurrentUser() user: RequestUser): Promise<CreditBalanceDto> {
    return this.ledger.balance(user.id);
  }

  /** Estimated credits per image per model (the Studio's "± credits"). */
  @Get('prices')
  priceList(): Promise<CreditPriceDto[]> {
    return this.prices.list();
  }
}

/** Admin write path (owner module): what one credit is worth. */
@RequireRole('admin')
@Controller('admin/credit-settings')
class AdminCreditSettingsController {
  constructor(@Inject(CREDIT_PRICER) private readonly pricer: PrismaCreditPricer) {}

  @Get()
  get(): Promise<CreditSettingsDto> {
    return this.pricer.settings();
  }

  @Patch()
  update(@CurrentUser() admin: RequestUser, @Body(new ZodPipe(CreditSettingsInput)) input: CreditSettingsInput): Promise<CreditSettingsDto> {
    return this.pricer.update(admin.id, input.creditValueEur);
  }
}

/**
 * Global: other api modules (generation) inject CREDIT_LEDGER / CREDIT_PRICER by their contract
 * tokens without importing this module's code — modules stay coupled only through contracts.
 */
@Global()
@Module({})
export class CreditsApiModule {
  static forRoot(options: CreditsApiOptions): DynamicModule {
    return {
      module: CreditsApiModule,
      global: true,
      controllers: [CreditsController, AdminCreditSettingsController],
      providers: [
        { provide: CREDIT_PRICER, inject: [DB], useFactory: (db: DbClient) => new PrismaCreditPricer(db, options.usdEurRate) },
        {
          provide: CREDIT_LEDGER,
          // Custom plans (pay-as-you-go) plug in through the METERED_FUNDING port when that module is loaded.
          inject: [DB, CREDIT_PRICER, LOGGER, { token: METERED_FUNDING, optional: true }],
          useFactory: (db: DbClient, pricer: PrismaCreditPricer, logger: Logger, metered?: MeteredFunding) =>
            new PrismaCreditLedger(db, undefined, metered ?? null, pricer, logger.child({ component: 'credits' })),
        },
        {
          provide: PRICE_LIST,
          inject: [MODEL_SOURCE, AI_COST_ESTIMATOR, CREDIT_PRICER],
          useFactory: (models: ModelSource, costs: AiCostEstimator, pricer: PrismaCreditPricer) => new CreditPriceList(models, costs, pricer),
        },
        { provide: CREDIT_STATS, inject: [DB], useFactory: (db: DbClient) => new PrismaCreditStats(db) },
      ],
      exports: [CREDIT_LEDGER, CREDIT_PRICER, CREDIT_STATS],
    };
  }
}
