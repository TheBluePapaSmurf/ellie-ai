import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { CLOCK, DB, type RequestUser } from '@ellie/nest-kit';
import type { LinkTikTokAccountInput, SchedulerAccountDto } from '../contracts';

/**
 * The TikTok account an Ellie user schedules for. The extension confirms it once ("this TikTok
 * account belongs to this Ellie account") and refuses to schedule while TikTok Studio shows another
 * one. Only the link lives here; reading who is logged in to TikTok is the extension's job.
 */
@Injectable()
export class TikTokAccountService {
  constructor(
    @Inject(DB) private readonly db: DbClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async get(user: RequestUser): Promise<SchedulerAccountDto> {
    const link = await this.db.tikTokAccountLink.findUnique({ where: { userId: user.id }, select: { handle: true, displayName: true, confirmedAt: true } });
    return {
      ellie: { name: user.name, email: user.email },
      tiktok: link ? { handle: link.handle, displayName: link.displayName, confirmedAt: link.confirmedAt.toISOString() } : null,
    };
  }

  /** Links (or replaces) the account: the user confirmed it in the extension. */
  async link(user: RequestUser, input: LinkTikTokAccountInput): Promise<SchedulerAccountDto> {
    const data = { handle: input.handle, displayName: input.displayName ?? null, confirmedAt: this.clock.now() };
    await this.db.tikTokAccountLink.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
    return this.get(user);
  }

  async unlink(user: RequestUser): Promise<SchedulerAccountDto> {
    await this.db.tikTokAccountLink.deleteMany({ where: { userId: user.id } });
    return this.get(user);
  }
}
