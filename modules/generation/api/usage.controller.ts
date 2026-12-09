import { Controller, Get, Inject, Query } from '@nestjs/common';
import { CurrentUser, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import { UsageReportQuery, type UsageReportDto } from '../contracts';
import type { UsageReport } from '../server/usage-report';
import { USAGE_REPORT } from './tokens';

@Controller('usage')
export class UsageController {
  constructor(@Inject(USAGE_REPORT) private readonly report: UsageReport) {}

  /** The signed-in user's images, costs and tokens per UTC day of a month (default: this month). */
  @Get()
  get(@CurrentUser() user: RequestUser, @Query(new ZodPipe(UsageReportQuery)) query: UsageReportQuery): Promise<UsageReportDto> {
    return this.report.forMonth(user.id, query.month);
  }
}
