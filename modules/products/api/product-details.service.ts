import { Inject, Injectable } from '@nestjs/common';
import type { TextModelRegistry } from '@ellie/ai-providers';
import { ValidationError } from '@ellie/core';
import { createThumbnail } from '@ellie/imaging';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { PRODUCT_DETAILS_READER, type ProductDetailsReader } from '@ellie/mod-prompt-engine/contracts';
import { LOGGER, STORAGE, TEXT_MODELS } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import type { StoragePort } from '@ellie/storage';
import { MAX_IMAGE_BYTES, type ProductDetailsDraftDto, type ReadProductDetailsInput } from '../contracts';
import { assertOwnUpload } from '../domain/image-plan';
import { askTextModel } from '../server/text-model-call';

/** Screenshots are sent larger than product photos: small shop text must stay readable. */
const SCREENSHOT_SIZE = 1280;

/**
 * Pre-fills the product form from a shop page the seller copied or screenshotted (TikTok Shop
 * pages can't be fetched from a link: they sit behind a bot check). Nothing is stored: the
 * screenshots are temporary uploads, removed after reading.
 */
@Injectable()
export class ProductDetailsService {
  constructor(
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(TEXT_MODELS) private readonly textModels: TextModelRegistry,
    @Inject(PRODUCT_DETAILS_READER) private readonly reader: ProductDetailsReader,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async read(userId: string, input: ReadProductDetailsInput): Promise<ProductDetailsDraftDto> {
    for (const key of input.screenshots) assertOwnUpload(key, userId);
    try {
      const images = await Promise.all(input.screenshots.map((key) => this.screenshot(key)));
      return await askTextModel(this.models, this.textModels, {
        request: this.reader.request({ text: input.text, screenshots: images.length }),
        images,
        temperature: 0.2,
        parse: (json) => this.reader.parse(json),
        notSetUp: 'Reading product pages isn’t set up yet. Ask an admin to enable a text model.',
        unavailable: 'The product details couldn’t be read right now. Try again in a moment, or fill them in yourself.',
      });
    } finally {
      // Temporary uploads; the bucket's uploads/ lifecycle rule is the safety net.
      for (const key of input.screenshots) {
        void this.storage.deleteObject(key).catch((error: unknown) => this.logger.warn({ err: error, key }, 'screenshot cleanup failed'));
      }
    }
  }

  private async screenshot(key: string) {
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
