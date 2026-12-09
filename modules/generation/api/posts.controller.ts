import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AI_COST_ESTIMATOR, type AiCostEstimator } from '@ellie/mod-ai-usage/contracts';
import { NotFoundError } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { CREDIT_LEDGER, CREDIT_PRICER, type CreditLedger, type CreditPricer } from '@ellie/mod-credits/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { CurrentUser, DB, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { CreatePostBatchInput, CreatePostInput, PlanPostInput, type GenerationJobDto, type PostBatchDto, type PostPlanDto, type PostTemplateDto } from '../contracts';
import { PostBatches } from '../server/post-batches';
import { GenerationService } from './generation.service';
import { PostPlanningService } from './post-planning.service';

/**
 * Posts of the post templates (verhaal, meme, …). Like carousels: 1) the code chooses and the AI
 * writes the post (free), 2) the slides are made from the (possibly edited) post. Bulk batches
 * are planned by the worker.
 */
@Controller('posts')
export class PostsController {
  private readonly batches: PostBatches;

  constructor(
    private readonly planning: PostPlanningService,
    private readonly generations: GenerationService,
    @Inject(DB) db: DbClient,
    @Inject(CREDIT_LEDGER) ledger: CreditLedger,
    @Inject(MODEL_SOURCE) models: ModelSource,
    @Inject(AI_COST_ESTIMATOR) costs: AiCostEstimator,
    @Inject(CREDIT_PRICER) pricer: CreditPricer,
  ) {
    this.batches = new PostBatches(db, ledger, models, costs, pricer);
  }

  /** Templates switched on in the prompt library. */
  @Get('templates')
  templates(): Promise<PostTemplateDto[]> {
    return this.planning.activeTemplates();
  }

  @Post('plan')
  @HttpCode(200)
  @RateLimit({ name: 'post:plan', limit: 20, windowSeconds: 60 })
  async plan(@CurrentUser() user: RequestUser, @Body(new ZodPipe(PlanPostInput)) input: PlanPostInput): Promise<PostPlanDto> {
    const planned = await this.planning.plan(user.id, input);
    return { choice: planned.choice, plan: planned.plan, language: planned.language, offer: planned.offer };
  }

  @Post()
  @RateLimit({ name: 'generation:create', limit: 20, windowSeconds: 60 })
  create(@CurrentUser() user: RequestUser, @Body(new ZodPipe(CreatePostInput)) input: CreatePostInput): Promise<GenerationJobDto> {
    return this.generations.createPost(user.id, input);
  }

  @Post('batches')
  @RateLimit({ name: 'generation:bulk', limit: 5, windowSeconds: 60 })
  createBatch(@CurrentUser() user: RequestUser, @Body(new ZodPipe(CreatePostBatchInput)) input: CreatePostBatchInput): Promise<PostBatchDto> {
    return this.batches.create(user.id, input);
  }

  @Get('batches/:id')
  async batch(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(z.uuid())) id: string): Promise<PostBatchDto> {
    const batch = await this.batches.get(user.id, id);
    if (!batch) throw new NotFoundError('Post batch', id);
    return batch;
  }
}
