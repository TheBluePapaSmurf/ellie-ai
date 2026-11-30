import { Global, Module } from '@nestjs/common';
import { PROMPT_BUILDER } from '../contracts';
import { PromptEngine } from '../domain/prompt-engine';

/** Provides the Prompt Engine behind its contract token (global, so generation needs no import). */
@Global()
@Module({ providers: [{ provide: PROMPT_BUILDER, useValue: new PromptEngine() }], exports: [PROMPT_BUILDER] })
export class PromptEngineApiModule {}
