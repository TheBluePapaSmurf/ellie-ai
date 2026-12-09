import { attributeWorkTo, type Logger } from '@ellie/observability';
import type { ShopCatalog } from '@ellie/mod-shop-connections/contracts';
import type { ImportSource } from '../contracts';
import { readConflicts, sourceOf, withConflict, type ShopImportStore } from './shop-imports';
import type { ShopProductSync } from './shop-product-sync';

/** Shop outages in a row before the import gives up (each retry waits longer). */
export const MAX_IMPORT_ATTEMPTS = 4;
const RETRY_BASE_MS = 60_000;

/**
 * Worker side of the TikTok Shop import: pages through the seller's live products and syncs each
 * one. Progress is stored per product and per page, so a redelivered or retried job continues
 * where it stopped; re-syncing a product is harmless (unchanged products stay unchanged).
 */
export class ShopImportRunner {
  constructor(
    private readonly deps: {
      store: ShopImportStore;
      /** Where products come from: the seller's own shop, or the showcase the extension sent. */
      sources: Record<ImportSource, { sync: ShopProductSync; catalog: ShopCatalog }>;
      logger: Logger;
      /** After a finished import (the shared library passes the products on to custom-plan members). */
      onFinished?: (userId: string) => Promise<void>;
    },
  ) {}

  async run(importId: string): Promise<void> {
    const { store, logger } = this.deps;
    const row = await store.find(importId);
    if (!row) return;
    attributeWorkTo(row.userId);
    if (!(await store.claim(importId))) return;
    const { sync, catalog } = this.deps.sources[sourceOf(row)];
    const log = logger.child({ importId });
    let conflicts = readConflicts(row.conflicts);
    let pageToken = row.pageToken;

    for (;;) {
      const page = await catalog.listProducts(row.userId, pageToken);
      if (page.kind === 'not-connected' || page.kind === 'reconnect') {
        await store.fail(importId, page.kind);
        return;
      }
      if (page.kind === 'unavailable') {
        const attempt = (await store.find(importId))?.attempts ?? 0;
        if (attempt + 1 >= MAX_IMPORT_ATTEMPTS) {
          await store.fail(importId, 'unavailable');
        } else {
          await store.retryLater(importId, attempt + 1, RETRY_BASE_MS * 2 ** attempt);
          log.warn({ attempt: attempt + 1 }, 'TikTok Shop unavailable; import retried later');
        }
        return;
      }

      for (const ref of page.products) {
        const outcome = await sync.sync(row.userId, ref);
        if (outcome.kind === 'stop') {
          await store.fail(importId, outcome.problem);
          return;
        }
        const conflict = outcome.kind === 'failed' ? null : outcome.conflict;
        if (conflict) conflicts = withConflict(conflicts, conflict);
        // False = the run was closed meanwhile (stale): leave it alone.
        if (!(await store.count(importId, outcome.kind, conflict ? conflicts : null))) return;
      }

      await store.pageDone(importId, page.nextPageToken);
      if (!page.nextPageToken) {
        log.info('shop import finished');
        await this.deps.onFinished?.(row.userId).catch((error: unknown) => log.warn({ err: error }, 'after-import step failed'));
        return;
      }
      pageToken = page.nextPageToken;
    }
  }
}
