import { Controller, Get, Global, Inject, Module } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { CurrentUser, DB, type RequestUser } from '@ellie/nest-kit';
import { CREDIT_LEDGER, CREDIT_STATS, type CreditBalanceDto, type CreditLedger } from '../contracts';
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
    { provide: CREDIT_LEDGER, inject: [DB], useFactory: (db: DbClient) => new PrismaCreditLedger(db) },
    { provide: CREDIT_STATS, inject: [DB], useFactory: (db: DbClient) => new PrismaCreditStats(db) },
  ],
  exports: [CREDIT_LEDGER, CREDIT_STATS],
})
export class CreditsApiModule {}
