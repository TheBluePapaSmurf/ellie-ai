import {
  TextModelRegistry,
  isProviderError,
  type AudioClip,
  type CallMeta,
  type ProviderId,
  type ProviderUsage,
  type TextCallOptions,
  type TextGenerationRequest,
  type TextGenerationResult,
  type TextModelAdapter,
  type TranscribeOptions,
  type Transcriber,
  type Transcription,
} from '@ellie/ai-providers';
import type { Logger } from '@ellie/observability';
import { AiCallKind, type AiCallLog, type AiCallOutcome } from '../contracts';

/**
 * Records a provider call's cost from its `meta`. A call that failed is recorded only when the
 * provider may have billed it: it reported tokens (an unusable answer) or the outcome is
 * uncertain. Recording never fails the call: a broken log is a warning, not a lost answer.
 */
async function recordCall(log: AiCallLog, logger: Pick<Logger, 'warn'>, meta: CallMeta, outcome: AiCallOutcome, usage: ProviderUsage | undefined): Promise<void> {
  const kind = AiCallKind.safeParse(meta.kind);
  try {
    await log.record({ userId: meta.userId, kind: kind.success ? kind.data : 'other', modelKey: meta.modelKey, outcome, usage });
  } catch (error) {
    logger.warn({ err: error, modelKey: meta.modelKey, kind: meta.kind }, 'could not record AI call cost');
  }
}

async function metered<T extends { usage?: ProviderUsage }>(log: AiCallLog, logger: Pick<Logger, 'warn'>, meta: CallMeta, call: () => Promise<T>): Promise<T> {
  try {
    const result = await call();
    await recordCall(log, logger, meta, 'succeeded', result.usage);
    return result;
  } catch (error) {
    if (isProviderError(error) && error.usage) await recordCall(log, logger, meta, 'succeeded', error.usage);
    else if (isProviderError(error) && error.kind === 'uncertain') await recordCall(log, logger, meta, 'uncertain', undefined);
    throw error;
  }
}

class MeteredTextAdapter implements TextModelAdapter {
  constructor(
    private readonly inner: TextModelAdapter,
    private readonly log: AiCallLog,
    private readonly logger: Pick<Logger, 'warn'>,
  ) {}

  get provider(): ProviderId {
    return this.inner.provider;
  }

  generateJson(request: TextGenerationRequest, options: TextCallOptions): Promise<TextGenerationResult> {
    return metered(this.log, this.logger, options.meta, () => this.inner.generateJson(request, options));
  }
}

/** TEXT_MODELS with every call's cost recorded (drop-in for the plain registry). */
export class MeteredTextModels extends TextModelRegistry {
  constructor(
    private readonly inner: TextModelRegistry,
    private readonly log: AiCallLog,
    private readonly logger: Pick<Logger, 'warn'>,
  ) {
    super([]);
  }

  override get(provider: ProviderId): TextModelAdapter {
    return new MeteredTextAdapter(this.inner.get(provider), this.log, this.logger);
  }
}

/** TRANSCRIBER with every call's cost recorded. */
export class MeteredTranscriber implements Transcriber {
  constructor(
    private readonly inner: Transcriber,
    private readonly log: AiCallLog,
    private readonly logger: Pick<Logger, 'warn'>,
  ) {}

  transcribe(audio: AudioClip, options: TranscribeOptions): Promise<Transcription> {
    return metered(this.log, this.logger, options.meta, () => this.inner.transcribe(audio, options));
  }
}
