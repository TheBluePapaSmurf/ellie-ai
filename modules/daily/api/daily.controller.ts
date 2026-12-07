import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import {
  DailyPinInput,
  DailyScheduleInput,
  type DailyPinDto,
  type DailyPreviewDto,
  type DailyScheduleDto,
  type DailyTodayDto,
} from '../contracts';
import { DailyAccessGuard } from './daily-access';
import { DailyService } from './daily.service';

const Id = z.uuid();

/** Admins and custom-plan customers only (DailyAccessGuard). */
@UseGuards(DailyAccessGuard)
@Controller('daily')
export class DailyController {
  constructor(private readonly daily: DailyService) {}

  @Get('schedule')
  schedule(@CurrentUser() user: RequestUser): Promise<DailyScheduleDto> {
    return this.daily.schedule(user.id);
  }

  @Put('schedule')
  saveSchedule(@CurrentUser() user: RequestUser, @Body(new ZodPipe(DailyScheduleInput)) input: DailyScheduleInput): Promise<DailyScheduleDto> {
    return this.daily.saveSchedule(user.id, input);
  }

  @Get('pins')
  pins(@CurrentUser() user: RequestUser): Promise<DailyPinDto[]> {
    return this.daily.pins(user.id);
  }

  @Post('pins')
  @HttpCode(200)
  pin(@CurrentUser() user: RequestUser, @Body(new ZodPipe(DailyPinInput)) input: DailyPinInput): Promise<DailyPinDto[]> {
    return this.daily.pin(user.id, input);
  }

  @Delete('pins/:id')
  unpin(@CurrentUser() user: RequestUser, @Param('id', new ZodPipe(Id)) id: string): Promise<DailyPinDto[]> {
    return this.daily.unpin(user.id, id);
  }

  @Get('today')
  today(@CurrentUser() user: RequestUser): Promise<DailyTodayDto> {
    return this.daily.today(user.id);
  }

  /** Step 1 of "Run now": what today's drop costs. */
  @Get('preview')
  @RateLimit({ name: 'daily:preview', limit: 30, windowSeconds: 60 })
  preview(@CurrentUser() user: RequestUser): Promise<DailyPreviewDto> {
    return this.daily.preview(user.id);
  }

  /** Step 2 of "Run now": confirmed by the user after the preview. */
  @Post('run')
  @HttpCode(202)
  @RateLimit({ name: 'daily:run', limit: 5, windowSeconds: 60 })
  run(@CurrentUser() user: RequestUser): Promise<DailyPreviewDto> {
    return this.daily.runNow(user.id);
  }
}
