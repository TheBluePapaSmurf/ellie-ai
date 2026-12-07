import { Inject, Injectable } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import { DB, LOGGER, STORAGE, URL_SIGNER } from '@ellie/nest-kit';
import { SHOP_CATALOG, type ShopCatalog } from '@ellie/mod-shop-connections/contracts';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import type { ResolveImportConflictInput, ShopImportDto, ShowcaseBatchInput, ShowcaseBatchResultDto } from '../contracts';
import { PRODUCT_REPOSITORY, type ProductRepository } from '../domain/ports';
import { ShopImportStore, ShopImports } from '../server/shop-imports';
import { ShowcaseCatalog, ShowcaseReceiver } from '../server/showcase';
import { ShopProductSync } from '../server/shop-product-sync';

/** Nest wrapper around the request side of the TikTok Shop and showcase imports (logic in server/). */
@Injectable()
export class ShopImportService {
  private readonly imports: ShopImports;
  private readonly showcase: ShowcaseReceiver;

  constructor(
    @Inject(DB) db: DbClient,
    @Inject(PRODUCT_REPOSITORY) repo: ProductRepository,
    @Inject(STORAGE) storage: StoragePort,
    @Inject(URL_SIGNER) urls: CachedUrlSigner,
    @Inject(SHOP_CATALOG) catalog: ShopCatalog,
    @Inject(LOGGER) logger: Logger,
  ) {
    const forgetUrls = (keys: string[]) => urls.forget(keys);
    const store = new ShopImportStore(db);
    this.imports = new ShopImports(store, {
      shop: new ShopProductSync({ repo, storage, catalog, logger, forgetUrls }),
      showcase: new ShopProductSync({ repo, storage, catalog: new ShowcaseCatalog(db), logger, forgetUrls }),
    });
    this.showcase = new ShowcaseReceiver(db, store);
  }

  /** One request of the extension's showcase read; the final one queues the import. */
  receiveShowcase(userId: string, input: ShowcaseBatchInput): Promise<ShowcaseBatchResultDto> {
    return this.showcase.receive(userId, input);
  }

  start(userId: string): Promise<ShopImportDto> {
    return this.imports.start(userId);
  }

  latest(userId: string): Promise<ShopImportDto | null> {
    return this.imports.latest(userId);
  }

  resolve(userId: string, importId: string, input: ResolveImportConflictInput): Promise<ShopImportDto> {
    return this.imports.resolve(userId, importId, input);
  }
}
