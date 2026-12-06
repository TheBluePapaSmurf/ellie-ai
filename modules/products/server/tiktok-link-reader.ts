import { MAX_IMAGE_BYTES } from '../contracts';
import type { ShopLinkReader, ShopLinkResult } from '../domain/ports';
import { isTikTokUrl, previewFromHtml, previewFromUrl, productIdOf, type LinkPreview } from '../domain/tiktok-link';

/** Honest identification, like any link-preview service. */
const USER_AGENT = 'Mozilla/5.0 (compatible; EllieLinkPreview/1.0)';
const MAX_HOPS = 5;
const TIMEOUT_MS = 10_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

type Fetch = typeof fetch;

/**
 * Reads a TikTok Shop link the way a chat app builds a link preview: follow the share redirect
 * (TikTok hosts only, checked on every hop) and take TikTok's preview data (title + image). It
 * never retries, never pretends to be a browser and stops at a bot check.
 */
export class TikTokLinkReader implements ShopLinkReader {
  constructor(private readonly fetchFn: Fetch = fetch) {}

  async read(link: string): Promise<ShopLinkResult> {
    const found = await this.preview(link);
    if (found === 'not-a-product' || found === 'unreadable') return { kind: found };
    const { productId, preview } = found;
    return {
      kind: 'product',
      productId,
      title: preview?.title ?? null,
      photo: preview?.imageUrl ? await this.photo(preview.imageUrl) : null,
    };
  }

  /** Follows the link to the product page; the preview is null when TikTok didn't give one (bot check). */
  private async preview(link: string): Promise<{ productId: string; preview: LinkPreview | null } | 'not-a-product' | 'unreadable'> {
    let url = link;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      if (!isTikTokUrl(url)) return 'unreadable';
      const productId = productIdOf(url);
      // A share redirect already carries the preview: no need to load the page.
      const fromUrl = productId ? previewFromUrl(url) : null;
      if (productId && fromUrl) return { productId, preview: fromUrl };

      const response = await this.get(url);
      if (!response) return productId ? { productId, preview: null } : 'unreadable';
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        url = new URL(location, url).toString();
        continue;
      }
      if (!productId) {
        await response.body?.cancel();
        return 'not-a-product';
      }
      if (!response.ok) return { productId, preview: null };
      const html = await readLimited(response, MAX_HTML_BYTES);
      return { productId, preview: html ? previewFromHtml(html.toString('utf8')) : null };
    }
    return 'unreadable';
  }

  private async photo(imageUrl: string): Promise<{ data: Buffer; contentType: string } | null> {
    const response = await this.get(imageUrl);
    const contentType = response?.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response?.ok || !IMAGE_TYPES.includes(contentType)) {
      await response?.body?.cancel();
      return null;
    }
    const data = await readLimited(response, MAX_IMAGE_BYTES);
    return data ? { data, contentType } : null;
  }

  private async get(url: string): Promise<Response | null> {
    try {
      return await this.fetchFn(url, {
        redirect: 'manual',
        headers: { 'user-agent': USER_AGENT, accept: 'text/html,image/webp,image/*;q=0.9,*/*;q=0.5' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return null;
    }
  }
}

/** Reads at most `max` bytes; null when the body is larger. */
async function readLimited(response: Response, max: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > max) {
    await response.body?.cancel();
    return null;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return buffer.length > max ? null : buffer;
}
