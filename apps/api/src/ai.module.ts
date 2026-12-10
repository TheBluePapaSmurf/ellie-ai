import { Global, Module, type DynamicModule } from '@nestjs/common';
import { FakeTextAdapter, FakeTranscriber, OpenAITextAdapter, OpenAITranscriber, TextModelRegistry, type Transcriber } from '@ellie/ai-providers';
import { AI_CALL_LOG, type AiCallLog } from '@ellie/mod-ai-usage/contracts';
import { MeteredTextModels, MeteredTranscriber } from '@ellie/mod-ai-usage/api';
import { fakeTextModelAnswer } from '@ellie/mod-prompt-engine/api';
import { LOGGER, TEXT_MODELS, TRANSCRIBER } from '@ellie/nest-kit';
import type { Logger } from '@ellie/observability';
import type { ApiEnv } from './env';

/**
 * AI adapters the API process uses directly (text models for planning/analysis, speech-to-text).
 * Real providers when keys are set and AI_FAKE_PROVIDERS is off; free fakes otherwise. Every call's
 * cost is recorded (ai-usage) from the `meta` its caller passes.
 */
@Global()
@Module({})
export class AiModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: AiModule,
      providers: [
        { provide: TEXT_MODELS, useFactory: (log: AiCallLog, logger: Logger) => new MeteredTextModels(createTextModels(env), log, logger), inject: [AI_CALL_LOG, LOGGER] },
        { provide: TRANSCRIBER, useFactory: (log: AiCallLog, logger: Logger) => new MeteredTranscriber(createTranscriber(env), log, logger), inject: [AI_CALL_LOG, LOGGER] },
      ],
      exports: [TEXT_MODELS, TRANSCRIBER],
    };
  }
}

function createTextModels(env: ApiEnv): TextModelRegistry {
  if (env.AI_FAKE_PROVIDERS || !env.OPENAI_API_KEY) return new TextModelRegistry([], new FakeTextAdapter(fakeTextModelAnswer));
  return new TextModelRegistry([new OpenAITextAdapter({ apiKey: env.OPENAI_API_KEY, project: env.OPENAI_PROJECT_ID })]);
}

function createTranscriber(env: ApiEnv): Transcriber {
  if (env.AI_FAKE_PROVIDERS || !env.OPENAI_API_KEY) return new FakeTranscriber();
  return new OpenAITranscriber({ apiKey: env.OPENAI_API_KEY, project: env.OPENAI_PROJECT_ID, model: env.OPENAI_TRANSCRIBE_MODEL || undefined });
}
