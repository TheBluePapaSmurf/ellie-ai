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
  /** apps/extension/dist/template: the built extension the download is made from. */
  extensionTemplateDir: string;
}

/** TikTok Studio scheduling through the Chrome extension (finished Daily Drop posts) + its download. */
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
          useFactory: (storage: StoragePort) => new ExtensionPackager(storage, { templateDir: options.extensionTemplateDir, appUrl: options.appUrl }),
        },
      ],
    };
  }
}
