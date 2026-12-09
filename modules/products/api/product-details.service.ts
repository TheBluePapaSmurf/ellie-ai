import { Inject, Injectable } from '@nestjs/common';
import type { BinaryImage, TextModelRegistry } from '@ellie/ai-providers';
import { ValidationError, newId } from '@ellie/core';
import { createThumbnail, inspectImage } from '@ellie/imaging';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_DETAILS_READER, type ProductDetailsReader } from '@ellie/mod-prompt-engine/contracts';
import { SHOP_CATALOG, type ShopCatalog } from '@ellie/mod-shop-connections/contracts';
import { LOGGER, STORAGE, TEXT_MODELS, URL_SIGNER } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import {
  MAX_IMAGE_BYTES,
  MAX_PRODUCT_IMAGES,
  type LinkPhotoDto,
  type ProductDetailsDraftDto,
  type ReadProductDetailsInput,
  type ShopNotice,
} from '../contracts';
import { assertOwnUpload, uploadPrefix } from '../domain/image-plan';
import { SHOP_LINK_READER, type ShopLinkReader } from '../domain/ports';
import { firstUrl, isTikTokUrl } from '../domain/tiktok-link';
import { askTextModel } from '../server/text-model-call';

/** Screenshots are sent larger than product photos: small shop text must stay readable. */
const SCREENSHOT_SIZE = 1280;
const LISTING_PHOTO_SIZE = 768;

interface StoredPhoto {
  data: Buffer;
  dto: LinkPhotoDto;
}

interface Listing {
  title: string | null;
  description: string | null;
  brand: string | null;
  /** Exact regular price from the seller's shop; never guessed by the model. */
  priceCents: number | null;
  photos: StoredPhoto[];
  source: 'shop' | 'link';
  shopNotice: ShopNotice | null;
  /** The product id from the TikTok link. */
  tiktokProductId: string;
}

/**
 * Pre-fills the product form from a shop page. A TikTok Shop link is looked up in the seller's
 * connected TikTok Shop first (exact regular price, all photos, full description); otherwise
 * TikTok's link preview gives the title and one photo. Pasted page text and screenshots add the
 * rest. Nothing is stored: screenshots are removed after reading; link photos become normal
 * uploads the form can attach (the bucket's uploads/ lifecycle rule drops them if not saved).
 */
@Injectable()
export class ProductDetailsService {
  constructor(
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(URL_SIGNER) private readonly urls: CachedUrlSigner,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(TEXT_MODELS) private readonly textModels: TextModelRegistry,
    @Inject(PRODUCT_DETAILS_READER) private readonly reader: ProductDetailsReader,
    @Inject(SHOP_LINK_READER) private readonly links: ShopLinkReader,
    @Inject(SHOP_CATALOG) private readonly catalog: ShopCatalog,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async read(userId: string, input: ReadProductDetailsInput): Promise<ProductDetailsDraftDto> {
    for (const key of input.screenshots) assertOwnUpload(key, userId);
    try {
      const link = firstUrl(input.link) ?? firstUrl(input.text);
      const tiktok = link && isTikTokUrl(link) ? link : null;
      if (input.link !== '' && !tiktok) throw new ValidationError('Paste a TikTok Shop link, like https://vm.tiktok.com/…');
      // Tracking-laden share URLs tell the model nothing; the rest of the text stays.
      const text = tiktok ? input.text.replace(/\bhttps?:\/\/\S+/gi, ' ').trim() : input.text;
      const listing = tiktok ? await this.listing(userId, tiktok, text !== '' || input.screenshots.length > 0) : null;

      const screenshots = await Promise.all(input.screenshots.map((key) => this.screenshot(key)));
      // One photo is enough for the model to see colour and material.
      const cover = listing?.photos[0];
      const listingImages: BinaryImage[] = cover ? [{ mimeType: 'image/webp', data: await createThumbnail(cover.data, LISTING_PHOTO_SIZE) }] : [];
      const draft = await askTextModel(this.models, this.textModels, {
        request: this.reader.request({
          text,
          screenshots: screenshots.length,
          listingTitle: listing?.title,
          listingBrand: listing?.brand,
          listingDescription: listing?.description,
          listingPhotos: listingImages.length,
        }),
        images: [...screenshots, ...listingImages],
        temperature: 0.2,
        meta: { userId, kind: 'product-details' },
        parse: (json) => this.reader.parse(json),
        notSetUp: 'Reading product pages isn’t set up yet. Ask an admin to enable a text model.',
        unavailable: 'The product details couldn’t be read right now. Try again in a moment, or fill them in yourself.',
      });
      return {
        ...draft,
        priceCents: listing?.priceCents ?? draft.priceCents,
        photos: listing?.photos.map((p) => p.dto) ?? [],
        source: listing?.source ?? 'page',
        shopNotice: listing?.shopNotice ?? null,
        tiktokProductId: listing?.tiktokProductId ?? null,
      };
    } finally {
      // Temporary uploads; the bucket's uploads/ lifecycle rule is the safety net.
      for (const key of input.screenshots) {
        void this.storage.deleteObject(key).catch((error: unknown) => this.logger.warn({ err: error, key }, 'screenshot cleanup failed'));
      }
    }
  }

  /**
   * The seller's own shop first (exact data), else TikTok's link preview. Without a usable answer
   * the request continues on the pasted text, or fails when there is none.
   */
  private async listing(userId: string, link: string, hasOtherInput: boolean): Promise<Listing | null> {
    const result = await this.links.read(link);
    if (result.kind === 'not-a-product') {
      throw new ValidationError('This TikTok link doesn’t point to a TikTok Shop product. Share the link from the product page itself.');
    }
    const unreadable = () => {
      this.logger.info({ link: new URL(link).hostname }, 'TikTok link preview unavailable');
      if (hasOtherInput) return null;
      throw new ValidationError('TikTok didn’t share the details of this link right now. Copy the text from the product page, or add screenshots of it.');
    };
    if (result.kind === 'unreadable') return unreadable();

    const lookup = await this.catalog.findProduct(userId, result.productId, { maxImages: MAX_PRODUCT_IMAGES });
    if (lookup.kind === 'found') {
      const { product } = lookup;
      const photos = await Promise.all(product.images.map((image) => this.storePhoto(userId, Buffer.from(image.data))));
      return {
        title: product.title,
        description: product.description,
        brand: product.brand,
        priceCents: product.regularPriceCents,
        photos: photos.filter((p): p is StoredPhoto => p !== null),
        source: 'shop',
        shopNotice: null,
        tiktokProductId: result.productId,
      };
    }

    const shopNotice: ShopNotice = lookup.kind === 'not-connected' ? 'connect' : lookup.kind;
    if (!result.title) return unreadable();
    const photo = result.photo ? await this.storePhoto(userId, result.photo.data) : null;
    return { title: result.title, description: null, brand: null, priceCents: null, photos: photo ? [photo] : [], source: 'link', shopNotice, tiktokProductId: result.productId };
  }

  /** Stores the listing photo as the user's own upload, so saving the form ingests it like any picked photo. */
  private async storePhoto(userId: string, data: Buffer): Promise<StoredPhoto | null> {
    try {
      const info = await inspectImage(data);
      if (data.length > MAX_IMAGE_BYTES) return null;
      const uploadKey = `${uploadPrefix(userId)}${newId()}`;
      await this.storage.putObject(uploadKey, data, { contentType: info.mimeType });
      const url = await this.urls.urlFor(uploadKey);
      return { data, dto: { uploadKey, url, width: info.width, height: info.height } };
    } catch (error) {
      this.logger.warn({ err: error }, 'listing photo unusable; continuing without it');
      return null;
    }
  }

  private async screenshot(key: string): Promise<BinaryImage> {
    const data = await this.storage.getObject(key).catch(() => {
      throw new ValidationError('A screenshot upload has expired or is missing. Add it again.');
    });
    if (data.length > MAX_IMAGE_BYTES) throw new ValidationError('Screenshots can be at most 10 MB');
    const webp = await createThumbnail(data, SCREENSHOT_SIZE).catch(() => {
      throw new ValidationError('Use a JPG, PNG or WebP screenshot');
    });
    return { mimeType: 'image/webp', data: webp };
  }
}
