import { Controller, Get, Global, Inject, Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { CurrentUser, DB, type RequestUser } from '@ellie/nest-kit';
import { CREDIT_LEDGER, CREDIT_STATS, METERED_FUNDING, type CreditBalanceDto, type CreditLedger, type MeteredFunding } from '../contracts';
import { PrismaCreditStats } from '../server/credit-stats';
import { PrismaCreditLedger } from '../server/prisma-credit-ledger';

@Controller('credits')
class CreditsController {
  constructor(@Inject(CREDIT_LEDGER) private readonly ledger: CreditLedger) {}

  @Get()
  balance(@CurrentUser() user: RequestUser): Promise<CreditBalanceDto> {
    return this.ledger.balance(user.id);
  }
}

/**
 * Global: other api modules (generation) inject CREDIT_LEDGER by its contract token without
 * importing this module's code — modules stay coupled only through contracts.
 */
@Global()
@Module({
  controllers: [CreditsController],
  providers: [
    {
      provide: CREDIT_LEDGER,
      // Custom plans (pay-as-you-go) plug in through the METERED_FUNDING port when that module is loaded.
      inject: [DB, { token: METERED_FUNDING, optional: true }],
      useFactory: (db: DbClient, metered?: MeteredFunding) => new PrismaCreditLedger(db, undefined, metered ?? null),
    },
    { provide: CREDIT_STATS, inject: [DB], useFactory: (db: DbClient) => new PrismaCreditStats(db) },
  ],
  exports: [CREDIT_LEDGER, CREDIT_STATS],
})
export class CreditsApiModule {}
