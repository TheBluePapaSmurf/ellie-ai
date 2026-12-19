import { Module, type DynamicModule } from '@nestjs/common';
import { STORAGE } from '@ellie/nest-kit';
import type { StoragePort } from '@ellie/storage';
import { ExtensionPackager } from '../server';
import { ExtensionAccessGuard, ExtensionDownloadController } from './extension-download.controller';
import { PostSchedulerController } from './post-scheduler.controller';
import { PostSchedulerService } from './post-scheduler.service';
import { TikTokAccountService } from './tiktok-account.service';
import { EXTENSION_PACKAGER } from './tokens';

export interface PostSchedulerApiOptions {
  appUrl: string;
  /** apps/extension/dist: the built extension per browser (`<browser>/template`) the downloads are made from. */
  extensionDistDir: string;
  /** apps/extension/signed/firefox: Mozilla-signed Firefox add-ons (committed per version + environment). */
  extensionSignedFirefoxDir: string;
}

/** TikTok Studio scheduling through the browser extension (Chrome, Firefox) (finished Daily Drop posts) + its download. */
@Module({})
export class PostSchedulerApiModule {
  static forRoot(options: PostSchedulerApiOptions): DynamicModule {
    return {
      module: PostSchedulerApiModule,
      controllers: [PostSchedulerController, ExtensionDownloadController],
      providers: [
        PostSchedulerService,
        TikTokAccountService,
        ExtensionAccessGuard,
        {
          provide: EXTENSION_PACKAGER,
          inject: [STORAGE],
          useFactory: (storage: StoragePort) => new ExtensionPackager(storage, { distDir: options.extensionDistDir, signedFirefoxDir: options.extensionSignedFirefoxDir, appUrl: options.appUrl }),
        },
      ],
    };
  }
}
