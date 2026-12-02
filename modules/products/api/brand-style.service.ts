import { Inject, Injectable } from '@nestjs/common';
import { isProviderError, type ProviderId, type TextModelRegistry } from '@ellie/ai-providers';
import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import { createThumbnail, extractPalette } from '@ellie/imaging';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { BRAND_STYLE_ANALYST, type BrandStyle, type BrandStyleAnalyst } from '@ellie/mod-prompt-engine/contracts';
import { LOGGER, STORAGE, TEXT_MODELS } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import type { StoragePort } from '@ellie/storage';
import type { BrandStyleProvider } from '../contracts';
import { combinePalettes, readBrandStyle } from '../domain/brand-style';
import { PRODUCT_REPOSITORY, type ProductRecord, type ProductRepository } from '../domain/ports';

const PHOTOS = 3;

/**
 * Detects a product's house style: exact colours measured from the photos (sharp), then a text
 * model looks at the photos to assign palette roles and describe type, graphics and mood.
 * A style the user edited is never replaced unless they ask for it.
 */
@Injectable()
export class BrandStyleService implements BrandStyleProvider {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
    @Inject(TEXT_MODELS) private readonly textModels: TextModelRegistry,
    @Inject(BRAND_STYLE_ANALYST) private readonly analyst: BrandStyleAnalyst,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async detect(userId: string, productId: string, options: { force?: boolean } = {}): Promise<BrandStyle> {
    const product = await this.products.findOwned(userId, productId);
    if (!product) throw new NotFoundError('Product', productId);
    const current = readBrandStyle(product.brandStyle);
    if (current?.source === 'edited' && !options.force) return current;

    const style = await this.analyse(product);
    await this.products.update(productId, { brandStyle: style });
    return style;
  }

  /** For generation: the saved style, or a fresh detection; null when that isn't possible now. */
  async ensure(userId: string, productId: string): Promise<BrandStyle | null> {
    const product = await this.products.findOwned(userId, productId);
    if (!product) return null;
    const current = readBrandStyle(product.brandStyle);
    if (current) return current;
    try {
      const style = await this.analyse(product);
      await this.products.update(productId, { brandStyle: style });
      return style;
    } catch (error) {
      this.logger.warn({ err: error, productId }, 'house style detection failed; continuing without it');
      return null;
    }
  }

  private async analyse(product: ProductRecord): Promise<BrandStyle> {
    const [model] = await this.models.list({ capability: 'text' });
    if (!model) throw new AppError('UNAVAILABLE', 'House style detection isn’t set up yet. Ask an admin to enable a text model.');

    const originals = await Promise.all(product.images.slice(0, PHOTOS).map((image) => this.storage.getObject(image.storageKey)));
    const [palettes, photos] = await Promise.all([
      Promise.all(originals.map((data) => extractPalette(data))),
      // Smaller copies are plenty for reading a label, and cheaper to send.
      Promise.all(originals.map((data) => createThumbnail(data, 512))),
    ]);
    const request = this.analyst.request({ product, measuredColors: combinePalettes(palettes) });
    const adapter = this.textModels.get(model.provider as ProviderId);
    const images = photos.map((data) => ({ mimeType: 'image/webp', data }));

    for (let attempt = 1; ; attempt++) {
      try {
        const answer = await adapter.generateJson(
          { providerModelId: model.providerModelId, ...request, images, temperature: 0.3 },
          { signal: AbortSignal.timeout(model.timeoutMs) },
        );
        return this.analyst.parse(answer.json);
      } catch (error) {
        const retryable = (isProviderError(error) && error.retryable) || error instanceof ValidationError;
        if (attempt < 2 && retryable) continue;
        throw new AppError('UNAVAILABLE', 'The house style couldn’t be detected right now. Try again in a moment.');
      }
    }
  }
}
