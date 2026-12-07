import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, ExtensionAccess, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import {
  DailyPinInput,
  DailyScheduleInput,
  type DailyClearDto,
  type DailyExtensionStartDto,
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

  /** "Clear today's drop" (two steps in the page): deletes today's drop so it can be made again. */
  @Delete('today')
  @RateLimit({ name: 'daily:clear', limit: 10, windowSeconds: 3600 })
  clearToday(@CurrentUser() user: RequestUser): Promise<DailyClearDto> {
    return this.daily.clearToday(user.id);
  }
}

/**
 * For the Chrome extension (Bearer token): starts today's drop after it checked the showcase.
 * Same access rule as the rest of Daily Drops.
 */
@UseGuards(DailyAccessGuard)
@ExtensionAccess()
@Controller('daily/extension')
export class DailyExtensionController {
  constructor(private readonly daily: DailyService) {}

  @Post('start')
  @HttpCode(200)
  @RateLimit({ name: 'daily:extension-start', limit: 12, windowSeconds: 3600 })
  start(@CurrentUser() user: RequestUser): Promise<DailyExtensionStartDto> {
    return this.daily.startFromExtension(user.id);
  }

  /** Asked every few minutes: may today's drop start now (run hour passed, not made yet)? */
  @Get('status')
  @RateLimit({ name: 'daily:extension-status', limit: 120, windowSeconds: 3600 })
  status(@CurrentUser() user: RequestUser): Promise<DailyExtensionStartDto> {
    return this.daily.extensionStatus(user.id);
  }
}
