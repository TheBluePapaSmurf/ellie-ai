import { Controller, Get, Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { ForbiddenError } from '@ellie/core';
import { CurrentUser, type RequestUser } from '@ellie/nest-kit';
import type { DailyAccessDto } from '../contracts';
import type { DailyAccess } from '../server';
import { DAILY_ACCESS } from './tokens';

/** Every Daily Drops endpoint: admins and custom-plan customers only (403 for everyone else). */
@Injectable()
export class DailyAccessGuard implements CanActivate {
  constructor(@Inject(DAILY_ACCESS) private readonly access: DailyAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<{ user?: RequestUser }>().user;
    if (!user || !(await this.access.allows(user))) throw new ForbiddenError('Daily Drops is available on a custom plan');
    return true;
  }
}

/** Whether the signed-in user may use Daily Drops (menu item and page). */
@Controller('daily/access')
export class DailyAccessController {
  constructor(@Inject(DAILY_ACCESS) private readonly access: DailyAccess) {}

  @Get()
  async check(@CurrentUser() user: RequestUser): Promise<DailyAccessDto> {
    return { allowed: await this.access.allows(user) };
  }
}
