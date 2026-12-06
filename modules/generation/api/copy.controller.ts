import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { CurrentUser, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { SuggestHeadlinesInput, type HeadlineSuggestionsDto } from '../contracts';
import { HeadlineService } from './headline.service';

/** Copy helpers for the Studio's text fields. Free, so limited per user to keep text-model costs bounded. */
@Controller('copy')
export class CopyController {
  constructor(private readonly headlines: HeadlineService) {}

  @Post('headlines')
  @HttpCode(200)
  @RateLimit({ name: 'copy:headlines', limit: 20, windowSeconds: 60 })
  suggestHeadlines(@CurrentUser() user: RequestUser, @Body(new ZodPipe(SuggestHeadlinesInput)) input: SuggestHeadlinesInput): Promise<HeadlineSuggestionsDto> {
    return this.headlines.suggest(user.id, input);
  }
}
