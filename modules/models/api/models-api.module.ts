import { Controller, Get, Inject, Module, Query } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB, ZodPipe } from '@ellie/nest-kit';
import { ListModelsQuery, toAiModelDto, type AiModelDto } from '../contracts';
import { ModelRegistry } from '../server/model-registry';

/** DI token so other api modules (generation) can resolve models via the shared registry instance. */
export const MODEL_REGISTRY = Symbol('MODEL_REGISTRY');

@Controller('models')
class ModelsController {
  constructor(@Inject(MODEL_REGISTRY) private readonly registry: ModelRegistry) {}

  /** Enabled models for pickers. Served from memory; no per-request query. */
  @Get()
  async list(@Query(new ZodPipe(ListModelsQuery)) query: ListModelsQuery): Promise<AiModelDto[]> {
    return (await this.registry.list({ capability: query.capability })).map(toAiModelDto);
  }
}

@Module({
  controllers: [ModelsController],
  providers: [{ provide: MODEL_REGISTRY, inject: [DB], useFactory: (db: DbClient) => new ModelRegistry(db) }],
  exports: [MODEL_REGISTRY],
})
export class ModelsApiModule {}
