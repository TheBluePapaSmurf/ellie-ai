import type { AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import type { Delivery, ModelSource } from '@ellie/mod-models/contracts';
import type { CreditPriceDto, CreditPricer } from '../contracts';

/**
 * The Studio's "± credits per image": the same estimate a hold uses (recent token costs of like
 * images + headroom), converted at the current credit value. Per model, any format and per format.
 */
export class CreditPriceList {
  constructor(
    private readonly models: ModelSource,
    private readonly costs: AiCostEstimator,
    private readonly pricer: CreditPricer,
  ) {}

  async list(): Promise<CreditPriceDto[]> {
    const models = await this.models.list({ capability: 'image' });
    return Promise.all(
      models.map(async (model) => {
        const quality = model.qualityOptions[0]?.key;
        const price = async (delivery: Delivery, aspectRatio?: string) =>
          this.pricer.creditsFor((await this.costs.estimateImage({ modelKey: model.key, delivery, quality, ...(aspectRatio ? { aspectRatio } : {}) })).usd);
        const byAspectRatio = Object.fromEntries(
          await Promise.all(model.aspectRatios.map(async (ratio) => [ratio, { direct: await price('direct', ratio), batch: await price('batch', ratio) }] as const)),
        );
        return { modelKey: model.key, direct: await price('direct'), batch: await price('batch'), byAspectRatio };
      }),
    );
  }
}
