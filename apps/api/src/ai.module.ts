import { Global, Module, type DynamicModule } from '@nestjs/common';
import { FakeTextAdapter, FakeTranscriber, OpenAITextAdapter, OpenAITranscriber, TextModelRegistry, type Transcriber } from '@ellie/ai-providers';
import { fakeTextModelAnswer } from '@ellie/mod-prompt-engine/api';
import { TEXT_MODELS, TRANSCRIBER } from '@ellie/nest-kit';
import type { ApiEnv } from './env';

/**
 * AI adapters the API process uses directly (text models for planning/analysis, speech-to-text).
 * Real providers when keys are set and AI_FAKE_PROVIDERS is off; free fakes otherwise.
 */
@Global()
@Module({})
export class AiModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: AiModule,
      providers: [
        { provide: TEXT_MODELS, useValue: createTextModels(env) },
        { provide: TRANSCRIBER, useValue: createTranscriber(env) },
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
