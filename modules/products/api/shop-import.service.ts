import { Inject, Injectable } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import type { Logger } from '@ellie/observability';
import { DB, LOGGER, STORAGE, URL_SIGNER } from '@ellie/nest-kit';
import { SHOP_CATALOG, type ShopCatalog } from '@ellie/mod-shop-connections/contracts';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import type { ResolveImportConflictInput, ShopImportDto } from '../contracts';
import { PRODUCT_REPOSITORY, type ProductRepository } from '../domain/ports';
import { ShopImportStore, ShopImports } from '../server/shop-imports';
import { ShopProductSync } from '../server/shop-product-sync';

/** Nest wrapper around the request side of the TikTok Shop import (logic in server/shop-imports.ts). */
@Injectable()
export class ShopImportService {
  private readonly imports: ShopImports;

  constructor(
    @Inject(DB) db: DbClient,
    @Inject(PRODUCT_REPOSITORY) repo: ProductRepository,
    @Inject(STORAGE) storage: StoragePort,
    @Inject(URL_SIGNER) urls: CachedUrlSigner,
    @Inject(SHOP_CATALOG) catalog: ShopCatalog,
    @Inject(LOGGER) logger: Logger,
  ) {
    const sync = new ShopProductSync({ repo, storage, catalog, logger, forgetUrls: (keys) => urls.forget(keys) });
    this.imports = new ShopImports(new ShopImportStore(db), sync);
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
