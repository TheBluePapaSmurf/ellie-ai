/**
 * TikTok Shop share links (pure helpers, no I/O). A share link (vm.tiktok.com/…) redirects to the
 * product page and carries TikTok's own link-preview data (title + image, `og_info`), the same data
 * chat apps show for the link. Price and description are NOT in it: the page loads those in the
 * browser, behind a bot check we never try to get past.
 */

const TIKTOK_HOSTS = ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com', 'm.tiktok.com', 'shop.tiktok.com'];
const IMAGE_HOST_SUFFIXES = ['.tiktokcdn.com', '.tiktokcdn-eu.com', '.tiktokcdn-us.com', '.ibyteimg.com'];
/** Size we ask the image CDN for (it serves product photos up to this size). */
export const LINK_PHOTO_SIZE = 1200;

export interface LinkPreview {
  title: string;
  imageUrl: string | null;
}

/** The first http(s) link in a piece of text, or null. */
export function firstUrl(text: string): string | null {
  const match = /\bhttps?:\/\/[^\s<>"']+/i.exec(text);
  return match ? match[0].replace(/[),.;!?]+$/, '') : null;
}

/** Only https TikTok hosts are followed (also every redirect hop): no requests to anything else. */
export function isTikTokUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && TIKTOK_HOSTS.includes(url.hostname.toLowerCase()) && !url.port;
  } catch {
    return false;
  }
}

/** Short share links have to be resolved; product pages show a product id. */
export function isShareLink(value: string): boolean {
  const host = new URL(value).hostname.toLowerCase();
  return host === 'vm.tiktok.com' || host === 'vt.tiktok.com' || /^\/t\/[\w-]+\/?$/.test(new URL(value).pathname);
}

/** The product id of a product page URL (/view/product/123, /pdp/123, /shop/pdp/name/123), or null. */
export function productIdOf(value: string): string | null {
  const match = /\/(?:product|pdp)\/(?:[^/?#]*\/)?(\d{6,25})(?:[/?#]|$)/.exec(new URL(value).pathname);
  return match?.[1] ?? null;
}

/** TikTok's preview data in a share redirect (`og_info={"title":…,"image":…}`), or null. */
export function previewFromUrl(value: string): LinkPreview | null {
  try {
    const raw = new URL(value).searchParams.get('og_info');
    if (!raw) return null;
    const info = JSON.parse(raw) as { title?: unknown; image?: unknown };
    const title = typeof info.title === 'string' ? decodeEntities(info.title).trim() : '';
    if (!title) return null;
    return { title, imageUrl: typeof info.image === 'string' ? safeImageUrl(info.image) : null };
  } catch {
    return null;
  }
}

/** og:title / og:image from a served page; null when the page is a bot check or has no title. */
export function previewFromHtml(html: string): LinkPreview | null {
  const meta = (property: string) => {
    const tag = new RegExp(`<meta[^>]+property="${property}"[^>]*>`, 'i').exec(html)?.[0];
    const content = tag ? /content="([^"]*)"/i.exec(tag)?.[1] : undefined;
    return content ? decodeEntities(content).trim() : '';
  };
  const title = meta('og:title');
  if (!title || /security check/i.test(title)) return null;
  const image = meta('og:image');
  return { title, imageUrl: image ? safeImageUrl(image) : null };
}

/** https on a TikTok image CDN host (no port): the only photo links Ellie downloads. */
export function isTikTokImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.port && IMAGE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

/** A TikTok image-CDN URL (https, known host), asked for at LINK_PHOTO_SIZE; anything else = null. */
export function safeImageUrl(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.port || !IMAGE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
    // The CDN path names the size ("…~tplv-xyz-resize-webp:260:260.webp"); ask for a large copy.
    const larger = url.pathname.replace(/(resize-[a-z]+):\d+:\d+(\.[a-z]+)$/i, `$1:${LINK_PHOTO_SIZE}:${LINK_PHOTO_SIZE}$2`);
    return larger === url.pathname ? url.toString() : `${url.origin}${larger}`;
  } catch {
    return null;
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}
