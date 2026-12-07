import type { ShowcaseProductPayload } from '@ellie/mod-products/contracts/extension';
import { SHOWCASE_MAX_PRODUCTS, SHOWCASE_PAGE_SIZE, parseShowcasePage, showcasePageUrl } from './source';

export type ShowcaseRead = { ok: true; products: ShowcaseProductPayload[] } | { ok: false; error: string };

/**
 * Runs in the TikTok Studio tab (content script): pages through the creator's showcase list the way
 * Studio's own product picker does, with the user's own session, at a calm pace. Read-only.
 */
export async function readShowcase(fetchFn: typeof fetch = fetch, pause = () => new Promise((r) => setTimeout(r, 400 + Math.random() * 600))): Promise<ShowcaseRead> {
  const products = new Map<string, ShowcaseProductPayload>();
  for (let offset = 0; offset < SHOWCASE_MAX_PRODUCTS; offset += SHOWCASE_PAGE_SIZE) {
    let json: unknown;
    try {
      const response = await fetchFn(showcasePageUrl(offset), { credentials: 'include', headers: { accept: 'application/json' } });
      if (!response.ok) return { ok: false, error: `TikTok answered ${response.status} for the showcase list` };
      json = await response.json();
    } catch (error) {
      return { ok: false, error: `The showcase list didn’t load: ${error instanceof Error ? error.message : String(error)}` };
    }
    const page = parseShowcasePage(json);
    if (page.kind === 'error') return { ok: false, error: page.message };
    for (const product of page.products) products.set(product.productId, product);
    if (page.rows < SHOWCASE_PAGE_SIZE) break;
    await pause();
  }
  return { ok: true, products: [...products.values()] };
}
