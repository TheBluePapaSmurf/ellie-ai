import { Body, Controller, Get, Global, Inject, Module, Param, Patch, Query, type OnModuleInit } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB, INVALIDATION_BUS, RequireRole, ZodPipe } from '@ellie/nest-kit';
import { InvalidationTopic, type InvalidationBus } from '@ellie/queue';
import { ListModelsQuery, MODEL_SOURCE, UpdateModelInput, toAiModelDto, type AdminModelDto, type AiModelDto } from '../contracts';
import { ModelAdmin } from '../server/model-admin';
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

const MODEL_ADMIN = Symbol('MODEL_ADMIN');

/** Admin console: full model settings (role "admin" only). */
@RequireRole('admin')
@Controller('admin/models')
class AdminModelsController {
  constructor(@Inject(MODEL_ADMIN) private readonly admin: ModelAdmin) {}

  @Get()
  list(): Promise<AdminModelDto[]> {
    return this.admin.list();
  }

  @Patch(':key')
  update(@Param('key') key: string, @Body(new ZodPipe(UpdateModelInput)) input: UpdateModelInput): Promise<AdminModelDto> {
    return this.admin.update(key, input);
  }
}

/** Global: other api modules resolve models through the MODEL_SOURCE contract token. */
@Global()
@Module({
  controllers: [ModelsController, AdminModelsController],
  providers: [
    { provide: MODEL_REGISTRY, inject: [DB], useFactory: (db: DbClient) => new ModelRegistry(db) },
    { provide: MODEL_SOURCE, useExisting: MODEL_REGISTRY },
    {
      provide: MODEL_ADMIN,
      inject: [DB, MODEL_REGISTRY, INVALIDATION_BUS],
      useFactory: (db: DbClient, registry: ModelRegistry, bus: InvalidationBus) =>
        new ModelAdmin(db, registry, () => bus.publish(InvalidationTopic.Models)),
    },
  ],
  exports: [MODEL_REGISTRY, MODEL_SOURCE],
})
export class ModelsApiModule implements OnModuleInit {
  constructor(
    @Inject(MODEL_REGISTRY) private readonly registry: ModelRegistry,
    @Inject(INVALIDATION_BUS) private readonly bus: InvalidationBus,
  ) {}

  /** Another instance changed a model: drop this instance's cached registry. */
  async onModuleInit(): Promise<void> {
    await this.bus.subscribe(InvalidationTopic.Models, () => this.registry.invalidate());
  }
}
