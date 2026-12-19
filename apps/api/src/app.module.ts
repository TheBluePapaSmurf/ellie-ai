import path from 'node:path';
import { Module, type DynamicModule } from '@nestjs/common';
import { AdminApiModule } from '@ellie/mod-admin/api';
import { AiUsageApiModule } from '@ellie/mod-ai-usage/api';
import { CloudUsageApiModule } from '@ellie/mod-cloud-usage/api';
import { AuthApiModule } from '@ellie/mod-auth/api';
import { AvatarsApiModule } from '@ellie/mod-avatars/api';
import { BillingApiModule } from '@ellie/mod-billing/api';
import { CreditsApiModule } from '@ellie/mod-credits/api';
import { CustomPlansApiModule } from '@ellie/mod-custom-plans/api';
import { DailyApiModule } from '@ellie/mod-daily/api';
import { EditorApiModule } from '@ellie/mod-editor/api';
import { GenerationApiModule } from '@ellie/mod-generation/api';
import { MediaApiModule } from '@ellie/mod-media/api';
import { ModelsApiModule } from '@ellie/mod-models/api';
import { PostSchedulerApiModule } from '@ellie/mod-post-scheduler/api';
import { ProductsApiModule } from '@ellie/mod-products/api';
import { PromptEngineApiModule } from '@ellie/mod-prompt-engine/api';
import { PromptLibraryApiModule } from '@ellie/mod-prompt-library/api';
import { ShopConnectionsApiModule } from '@ellie/mod-shop-connections/api';
import { TemplatesApiModule } from '@ellie/mod-templates/api';
import type { Logger } from '@ellie/observability';
import { InfrastructureModule } from '@ellie/nest-kit';
import type { ApiEnv } from './env';
import { AiModule } from './ai.module';
import { HealthController } from './health.controller';

/**
 * Composition root. Feature modules plug in here; the shell contains no business logic.
 * AuthApiModule installs the global SessionGuard: every route requires a session unless @Public().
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
          redisUrl: env.REDIS_URL,
          storage: {
            bucket: env.GCS_BUCKET,
            projectId: env.GCS_PROJECT_ID,
            emulatorHost: env.GCS_EMULATOR_HOST,
          },
        }),
        AuthApiModule.forRoot({
          secret: env.AUTH_SECRET,
          appUrl: env.APP_URL,
          production: env.NODE_ENV === 'production',
        }),
        ShopConnectionsApiModule.forRoot({
          appUrl: env.APP_URL,
          authSecret: env.AUTH_SECRET,
          production: env.NODE_ENV === 'production',
          tiktokShop:
            env.TIKTOK_SHOP_APP_KEY && env.TIKTOK_SHOP_APP_SECRET && env.TIKTOK_SHOP_SERVICE_ID
              ? { appKey: env.TIKTOK_SHOP_APP_KEY, appSecret: env.TIKTOK_SHOP_APP_SECRET, serviceId: env.TIKTOK_SHOP_SERVICE_ID }
              : undefined,
        }),
        ProductsApiModule,
        ModelsApiModule,
        PromptLibraryApiModule,
        TemplatesApiModule,
        PromptEngineApiModule,
        CreditsApiModule.forRoot({ usdEurRate: env.USD_EUR_RATE }),
        CustomPlansApiModule.forRoot({ usdEurRate: env.USD_EUR_RATE }),
        MediaApiModule,
        EditorApiModule,
        AiUsageApiModule.forRoot({ usdEurRate: env.USD_EUR_RATE }),
        CloudUsageApiModule.forRoot({ usdEurRate: env.USD_EUR_RATE, billingExportTable: env.GCP_BILLING_EXPORT_TABLE }),
        AiModule.forRoot(env),
        GenerationApiModule,
        AvatarsApiModule,
        DailyApiModule,
        PostSchedulerApiModule.forRoot({
          appUrl: env.APP_URL,
          // The built extension (pnpm extension:build); the api runs from apps/api.
          extensionDistDir: path.resolve(process.cwd(), '../extension/dist'),
          extensionSignedFirefoxDir: path.resolve(process.cwd(), '../extension/signed/firefox'),
        }),
        AdminApiModule,
        BillingApiModule.forRoot({
          appUrl: env.APP_URL,
          stripeSecretKey: env.STRIPE_SECRET_KEY || undefined,
          stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || undefined,
        }),
      ],
      controllers: [HealthController],
    };
  }
}
