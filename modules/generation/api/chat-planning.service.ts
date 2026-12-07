import { Inject, Injectable } from '@nestjs/common';
import type { TextModelRegistry } from '@ellie/ai-providers';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { CHAT_WRITER, type ChatWriter } from '@ellie/mod-prompt-engine/contracts';
import { PRODUCT_READER, type ProductReader } from '@ellie/mod-products/contracts';
import { STORAGE, TEXT_MODELS } from '@ellie/nest-kit';
import type { StoragePort } from '@ellie/storage';
import { ChatPlanning } from '../server/chat-planning';

/** The API's ChatPlanning (Nest DI). The rules live in server/chat-planning.ts. */
@Injectable()
export class ChatPlanningService extends ChatPlanning {
  constructor(
    @Inject(PRODUCT_READER) products: ProductReader,
    @Inject(MODEL_SOURCE) models: ModelSource,
    @Inject(CHAT_WRITER) writer: ChatWriter,
    @Inject(TEXT_MODELS) textModels: TextModelRegistry,
    @Inject(STORAGE) storage: StoragePort,
  ) {
    super(products, models, writer, textModels, storage);
  }
}
