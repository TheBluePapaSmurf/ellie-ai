import { Module, type DynamicModule } from '@nestjs/common';
import type { Logger } from '@ellie/observability';
import { InfrastructureModule } from '@ellie/nest-kit';
import type { ApiEnv } from './env';
import { HealthController } from './health.controller';

/**
 * Composition root. Feature modules are added here as they are built
 * (e.g. `ProductsApiModule` from '@ellie/mod-products/api'); the shell contains no business logic.
 */
@Module({})
export class AppModule {
  static register(env: ApiEnv, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      imports: [
        InfrastructureModule.forRoot({
          logger,
          databaseUrl: env.DATABASE_URL,
          storage: {
            bucket: env.GCS_BUCKET,
            projectId: env.GCS_PROJECT_ID,
            emulatorHost: env.GCS_EMULATOR_HOST,
          },
        }),
      ],
      controllers: [HealthController],
    };
  }
}
