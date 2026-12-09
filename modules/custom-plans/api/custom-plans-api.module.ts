import { Body, Controller, Delete, Get, HttpCode, Inject, Module, Param, Put, type DynamicModule } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { USER_DIRECTORY, type UserDirectory } from '@ellie/mod-auth/contracts';
import { METERED_FUNDING } from '@ellie/mod-credits/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { CurrentUser, DB, LOGGER, RequireRole, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import { AI_COST_ESTIMATOR, type AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import {
  AssignCustomPlanInput,
  CUSTOM_PLAN_DIRECTORY,
  CUSTOM_PLAN_MEMBERS,
  USAGE_CHARGE_READER,
  USAGE_PRICER,
  USAGE_STATEMENTS,
  type AdminCustomPlanDto,
  type CustomPlanUsageDto,
} from '../contracts';
import { CustomPlanService, PrismaMeteredFunding } from '../server';

const CUSTOM_PLAN_SERVICE = Symbol('CUSTOM_PLAN_SERVICE');

export interface CustomPlansApiOptions {
  /** Euros per US dollar for usage prices. */
  usdEurRate: number;
}

@Controller('custom-plan')
class CustomPlanController {
  constructor(@Inject(CUSTOM_PLAN_SERVICE) private readonly plans: CustomPlanService) {}

  /** The signed-in user's plan terms, this month's usage and prices per image. */
  @Get()
  usage(@CurrentUser() user: RequestUser): Promise<CustomPlanUsageDto> {
    return this.plans.usage(user.id);
  }
}

/** Admin write path (owner module): give or take away a user's custom plan. */
@RequireRole('admin')
@Controller('admin/users/:userId/custom-plan')
class AdminCustomPlanController {
  constructor(@Inject(CUSTOM_PLAN_SERVICE) private readonly plans: CustomPlanService) {}

  @Put()
  assign(
    @CurrentUser() admin: RequestUser,
    @Param('userId') userId: string,
    @Body(new ZodPipe(AssignCustomPlanInput)) input: AssignCustomPlanInput,
  ): Promise<AdminCustomPlanDto> {
    return this.plans.assign(admin.id, userId, input);
  }

  @Delete()
  @HttpCode(204)
  async remove(@Param('userId') userId: string): Promise<void> {
    await this.plans.remove(userId);
  }
}

/**
 * Global: the credits ledger picks up METERED_FUNDING, admin reads CUSTOM_PLAN_DIRECTORY, Daily Drops
 * reads CUSTOM_PLAN_MEMBERS, billing reads USAGE_STATEMENTS and generation's usage report reads
 * USAGE_CHARGE_READER, all by their contract tokens.
 */
@Module({})
export class CustomPlansApiModule {
  static forRoot(options: CustomPlansApiOptions): DynamicModule {
    return {
      module: CustomPlansApiModule,
      global: true,
      controllers: [CustomPlanController, AdminCustomPlanController],
      providers: [
        {
          provide: CUSTOM_PLAN_SERVICE,
          inject: [DB, MODEL_SOURCE, USER_DIRECTORY, AI_COST_ESTIMATOR],
          useFactory: (db: DbClient, models: ModelSource, users: UserDirectory, costs: AiCostEstimator) =>
            new CustomPlanService({ db, models, users, fxRate: options.usdEurRate, costs }),
        },
        {
          provide: METERED_FUNDING,
          inject: [DB, LOGGER],
          useFactory: (db: DbClient, logger: Logger) => new PrismaMeteredFunding(db, options.usdEurRate, undefined, logger.child({ component: 'custom-plans' })),
        },
        { provide: CUSTOM_PLAN_DIRECTORY, useExisting: CUSTOM_PLAN_SERVICE },
        { provide: CUSTOM_PLAN_MEMBERS, useExisting: CUSTOM_PLAN_SERVICE },
        { provide: USAGE_STATEMENTS, useExisting: CUSTOM_PLAN_SERVICE },
        { provide: USAGE_CHARGE_READER, useExisting: CUSTOM_PLAN_SERVICE },
        { provide: USAGE_PRICER, useExisting: CUSTOM_PLAN_SERVICE },
      ],
      exports: [METERED_FUNDING, CUSTOM_PLAN_DIRECTORY, CUSTOM_PLAN_MEMBERS, USAGE_STATEMENTS, USAGE_CHARGE_READER, USAGE_PRICER],
    };
  }
}
