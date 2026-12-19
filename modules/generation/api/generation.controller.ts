import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { SUPPORTED_AUDIO_TYPES, baseAudioType, isProviderError, type Transcriber } from '@ellie/ai-providers';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppError, NotFoundError, ValidationError } from '@ellie/core';
import { aiCallMeta } from '@ellie/mod-ai-usage/contracts';
import { MODEL_SOURCE, type ModelSource } from '@ellie/mod-models/contracts';
import { CurrentUser, RateLimit, TRANSCRIBER, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { CreateBulkGenerationInput, CreateCarouselInput, CreateChatInput, CreateGenerationInput, CreateRevisionInput, CreateTemplateTestInput, MAX_VOICE_BYTES, type GenerationEvent, type GenerationJobDto, type TranscriptionDto } from '../contracts';
import type { GenerationEventHub } from '../server/events';
import type { JobViews } from '../server/job-views';
import { GenerationService } from './generation.service';
import { EVENT_HUB, JOB_VIEWS } from './tokens';

const JobId = z.uuid();
const HEARTBEAT_MS = 15_000;
const TERMINAL = new Set(['completed', 'partially_failed', 'failed', 'cancelled']);

@Controller('generations')
export class GenerationController {
  constructor(
    private readonly generations: GenerationService,
    @Inject(JOB_VIEWS) private readonly views: JobViews,
    @Inject(EVENT_HUB) private readonly hub: GenerationEventHub,
    @Inject(TRANSCRIBER) private readonly transcriber: Transcriber,
    @Inject(MODEL_SOURCE) private readonly models: ModelSource,
  ) {}

  /**
   * Voice prompt → text. The raw audio clip is the request body (a few hundred KB; it is not
   * stored), parsed by the `audio/*` raw body parser in main.ts.
   */
  @Post('transcriptions')
  @HttpCode(200)
  @RateLimit({ name: 'generation:transcribe', limit: 30, windowSeconds: 60 })
  async transcribe(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<TranscriptionDto> {
    const type = baseAudioType(req.headers['content-type'] ?? '');
    const data = req.body as unknown;
    if (!SUPPORTED_AUDIO_TYPES.includes(type) || !Buffer.isBuffer(data)) throw new ValidationError('Send the recording as audio (webm, ogg, mp4, mp3 or wav).');
    if (data.length === 0) throw new ValidationError('The recording is empty. Try again.');
    if (data.length > MAX_VOICE_BYTES) throw new ValidationError('The recording is too long. Keep it under two minutes.');
    // The registry's transcription row says which model runs (and its token rates price the call).
    const [model] = await this.models.list({ capability: 'transcription' });
    if (!model) throw new AppError('UNAVAILABLE', 'Speech recognition isn’t set up. Type your prompt instead.');
    try {
      const result = await this.transcriber.transcribe(
        { data, mimeType: type },
        { providerModelId: model.providerModelId, meta: aiCallMeta(model, user.id, 'transcription') },
      );
      return { text: result.text };
    } catch (error) {
      if (isProviderError(error)) throw new AppError('UNAVAILABLE', 'Speech recognition isn’t available right now. Type your prompt or try again.');
      throw error;
    }
  }

  @Post()
  @RateLimit({ name: 'generation:create', limit: 20, windowSeconds: 60 })
  create(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateGenerationInput)) input: CreateGenerationInput,
  ): Promise<GenerationJobDto> {
    return this.generations.create(user.id, input);
  }

  /** "Test this template" from the user's own template page (images or a carousel of slides). */
  @Post('template-test')
  @RateLimit({ name: 'generation:create', limit: 20, windowSeconds: 60 })
  createTemplateTest(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateTemplateTestInput)) input: CreateTemplateTestInput,
  ): Promise<GenerationJobDto> {
    return this.generations.createTemplateTest(user.id, input);
  }

  /** Step 2 of a carousel: three slides from the (possibly edited) plan. */
  @Post('carousel')
  @RateLimit({ name: 'generation:create', limit: 20, windowSeconds: 60 })
  createCarousel(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateCarouselInput)) input: CreateCarouselInput,
  ): Promise<GenerationJobDto> {
    return this.generations.createCarousel(user.id, input);
  }

  /** Step 2 of a WhatsApp chat: the (possibly edited) conversation as a screenshot. */
  @Post('chat')
  @RateLimit({ name: 'generation:create', limit: 20, windowSeconds: 60 })
  createChat(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateChatInput)) input: CreateChatInput,
  ): Promise<GenerationJobDto> {
    return this.generations.createChat(user.id, input);
  }

  @Post('bulk')
  @RateLimit({ name: 'generation:bulk', limit: 5, windowSeconds: 60 })
  createBulk(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateBulkGenerationInput)) input: CreateBulkGenerationInput,
  ): Promise<GenerationJobDto> {
    return this.generations.createBulk(user.id, input);
  }

  /** "Adjust" / "Regenerate" a finished image (free, max FREE_REVISIONS_PER_IMAGE per image). */
  @Post('items/:itemId/revisions')
  @RateLimit({ name: 'generation:revise', limit: 15, windowSeconds: 60 })
  revise(
    @CurrentUser() user: RequestUser,
    @Param('itemId', new ZodPipe(JobId)) itemId: string,
    @Body(new ZodPipe(CreateRevisionInput)) input: CreateRevisionInput,
  ): Promise<GenerationJobDto> {
    return this.generations.revise(user.id, itemId, input);
  }

  @Get()
  recent(@CurrentUser() user: RequestUser): Promise<GenerationJobDto[]> {
    return this.generations.recent(user.id);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(JobId)) id: string): Promise<GenerationJobDto> {
    return this.generations.get(user.id, id);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(JobId)) id: string): Promise<GenerationJobDto> {
    return this.generations.cancel(user.id, id);
  }

  /**
   * Server-sent events for one job. Every connection starts with a full snapshot from the
   * database (the source of truth), so a reconnect — e.g. after Cloud Run's 60-minute request
   * limit — never misses state. Then item/job events follow until the job is finished.
   */
  @Get(':id/events')
  async events(
    @CurrentUser() user: RequestUser,
    @Param('id', new ZodPipe(JobId)) id: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const snapshot = await this.views.job(user.id, id);
    if (!snapshot) throw new NotFoundError('Generation', id);

    res.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    let eventId = 0;
    const send = (event: GenerationEvent) => {
      res.write(`id: ${++eventId}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    // Tell the browser how soon to reconnect if the connection drops.
    res.write('retry: 3000\n\n');
    send({ type: 'snapshot', job: snapshot });

    if (TERMINAL.has(snapshot.status)) {
      res.end();
      return;
    }

    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), HEARTBEAT_MS);
    const unsubscribe = await this.hub.subscribe(user.id, (event) => {
      if (event.type === 'snapshot' || event.jobId !== id) return;
      send(event);
      if (event.type === 'job' && TERMINAL.has(event.status)) close();
    });
    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    };
    req.on('close', close);
    // Subscribe first, then read: no update can fall between the snapshot and the live events.
    const fresh = await this.views.job(user.id, id);
    if (fresh) send({ type: 'snapshot', job: fresh });
    if (!fresh || TERMINAL.has(fresh.status)) close();
  }
}
