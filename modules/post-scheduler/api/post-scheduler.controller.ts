import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser, ExtensionAccess, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { ClaimInput, TaskResultInput, type ClaimResultDto, type ScheduledPostDto, type SchedulerStatusDto } from '../contracts';
import { PostSchedulerService } from './post-scheduler.service';

/** Used by the Chrome extension (access token) and the Daily page (session). */
@ExtensionAccess()
@Controller('post-scheduler')
export class PostSchedulerController {
  constructor(private readonly scheduler: PostSchedulerService) {}

  /** The next post to schedule, or idle/done. */
  @Post('claim')
  @HttpCode(200)
  @RateLimit({ name: 'post-scheduler:claim', limit: 30, windowSeconds: 60 })
  claim(@CurrentUser() user: RequestUser, @Body(new ZodPipe(ClaimInput)) input: ClaimInput): Promise<ClaimResultDto> {
    return this.scheduler.claim(user.id, input);
  }

  @Post('tasks/:id/result')
  @HttpCode(200)
  report(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body(new ZodPipe(TaskResultInput)) input: TaskResultInput,
  ): Promise<ScheduledPostDto> {
    return this.scheduler.report(user.id, id, input);
  }

  @Get('status')
  status(@CurrentUser() user: RequestUser): Promise<SchedulerStatusDto> {
    return this.scheduler.status(user.id);
  }
}
