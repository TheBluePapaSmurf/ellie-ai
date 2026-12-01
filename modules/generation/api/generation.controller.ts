import { Body, Controller, Get, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { NotFoundError } from '@ellie/core';
import { CurrentUser, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { CreateBulkGenerationInput, CreateGenerationInput, type GenerationEvent, type GenerationJobDto } from '../contracts';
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
  ) {}

  @Post()
  @RateLimit({ name: 'generation:create', limit: 20, windowSeconds: 60 })
  create(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateGenerationInput)) input: CreateGenerationInput,
  ): Promise<GenerationJobDto> {
    return this.generations.create(user.id, input);
  }

  @Post('bulk')
  @RateLimit({ name: 'generation:bulk', limit: 5, windowSeconds: 60 })
  createBulk(
    @CurrentUser() user: RequestUser,
    @Body(new ZodPipe(CreateBulkGenerationInput)) input: CreateBulkGenerationInput,
  ): Promise<GenerationJobDto> {
    return this.generations.createBulk(user.id, input);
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
