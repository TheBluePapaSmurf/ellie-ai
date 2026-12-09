import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { CurrentUser, ExtensionAccess, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { ClaimInput, LinkTikTokAccountInput, TaskResultInput, type ClaimResultDto, type DropOverviewDto, type ScheduledPostDto, type SchedulerAccountDto, type SchedulerStatusDto } from '../contracts';
import { PostSchedulerService } from './post-scheduler.service';
import { TikTokAccountService } from './tiktok-account.service';

/** Used by the Chrome extension (access token) and the Daily page (session). */
@ExtensionAccess()
@Controller('post-scheduler')
export class PostSchedulerController {
  constructor(
    private readonly scheduler: PostSchedulerService,
    private readonly accounts: TikTokAccountService,
  ) {}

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

  /** The newest drop before planning it (the extension's confirmation screen and summary). */
  @Get('overview')
  @RateLimit({ name: 'post-scheduler:overview', limit: 30, windowSeconds: 60 })
  overview(@CurrentUser() user: RequestUser): Promise<DropOverviewDto> {
    return this.scheduler.overview(user.id);
  }

  @Get('status')
  status(@CurrentUser() user: RequestUser): Promise<SchedulerStatusDto> {
    return this.scheduler.status(user.id);
  }

  /** The Ellie account and the TikTok account it schedules for (popup header, account check). */
  @Get('account')
  account(@CurrentUser() user: RequestUser): Promise<SchedulerAccountDto> {
    return this.accounts.get(user);
  }

  /** "This TikTok account belongs to this Ellie account" (first time, or a deliberate change). */
  @Put('account')
  @RateLimit({ name: 'post-scheduler:account', limit: 20, windowSeconds: 3600 })
  linkAccount(@CurrentUser() user: RequestUser, @Body(new ZodPipe(LinkTikTokAccountInput)) input: LinkTikTokAccountInput): Promise<SchedulerAccountDto> {
    return this.accounts.link(user, input);
  }

  @Delete('account')
  unlinkAccount(@CurrentUser() user: RequestUser): Promise<SchedulerAccountDto> {
    return this.accounts.unlink(user);
  }
}
