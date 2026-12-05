import { Inject, Injectable } from '@nestjs/common';
import type { BinaryImage, TextModelRegistry } from '@ellie/ai-providers';
import { ValidationError, newId } from '@ellie/core';
import { createThumbnail, inspectImage } from '@ellie/imaging';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_DETAILS_READER, type ProductDetailsReader } from '@ellie/mod-prompt-engine/contracts';
import { LOGGER, STORAGE, TEXT_MODELS, URL_SIGNER } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import type { CachedUrlSigner, StoragePort } from '@ellie/storage';
import { MAX_IMAGE_BYTES, type LinkPhotoDto, type ProductDetailsDraftDto, type ReadProductDetailsInput } from '../contracts';
import { assertOwnUpload, uploadPrefix } from '../domain/image-plan';
import { SHOP_LINK_READER, type ShopLinkReader } from '../domain/ports';
import { firstUrl, isTikTokUrl } from '../domain/tiktok-link';
import { askTextModel } from '../server/text-model-call';

/** Screenshots are sent larger than product photos: small shop text must stay readable. */
const SCREENSHOT_SIZE = 1280;
const LISTING_PHOTO_SIZE = 768;

interface Listing {
  title: string;
  photo: { data: Buffer; dto: LinkPhotoDto } | null;
}

/**
 * Pre-fills the product form from a shop page. A TikTok Shop link gives TikTok's link preview
 * (title + product photo; never the price); pasted page text and screenshots add the rest.
 * Nothing is stored: screenshots are removed after reading, the listing photo becomes a normal
 * upload the form can attach (the bucket's uploads/ lifecycle rule drops it if it isn't saved).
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
      const listingImages: BinaryImage[] = listing?.photo
        ? [{ mimeType: 'image/webp', data: await createThumbnail(listing.photo.data, LISTING_PHOTO_SIZE) }]
        : [];
      const draft = await askTextModel(this.models, this.textModels, {
        request: this.reader.request({ text, screenshots: screenshots.length, listingTitle: listing?.title, listingPhotos: listingImages.length }),
        images: [...screenshots, ...listingImages],
        temperature: 0.2,
        parse: (json) => this.reader.parse(json),
        notSetUp: 'Reading product pages isn’t set up yet. Ask an admin to enable a text model.',
        unavailable: 'The product details couldn’t be read right now. Try again in a moment, or fill them in yourself.',
      });
      return { ...draft, photo: listing?.photo?.dto ?? null, fromLink: listing !== null };
    } finally {
      // Temporary uploads; the bucket's uploads/ lifecycle rule is the safety net.
      for (const key of input.screenshots) {
        void this.storage.deleteObject(key).catch((error: unknown) => this.logger.warn({ err: error, key }, 'screenshot cleanup failed'));
      }
    }
  }

  /** Reads the link; without a usable answer the request continues on the pasted text, or fails when there is none. */
  private async listing(userId: string, link: string, hasOtherInput: boolean): Promise<Listing | null> {
    const result = await this.links.read(link);
    if (result.kind === 'not-a-product') {
      throw new ValidationError('This TikTok link doesn’t point to a TikTok Shop product. Share the link from the product page itself.');
    }
    if (result.kind === 'unreadable') {
      this.logger.info({ link: new URL(link).hostname }, 'TikTok link preview unavailable');
      if (hasOtherInput) return null;
      throw new ValidationError('TikTok didn’t share the details of this link right now. Copy the text from the product page, or add screenshots of it.');
    }
    return { title: result.title, photo: result.photo ? await this.storePhoto(userId, result.photo.data) : null };
  }

  /** Stores the listing photo as the user's own upload, so saving the form ingests it like any picked photo. */
  private async storePhoto(userId: string, data: Buffer): Promise<Listing['photo']> {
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
