import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import type { DbClient } from '@ellie/db';
import { DB, Public } from '@ellie/nest-kit';

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly db: DbClient) {}

  /** Liveness: the process is up. Never touches dependencies. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: dependencies reachable. Used by deploy smoke tests. */
  @Get('ready')
  async ready() {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'ok' };
    } catch {
      throw new ServiceUnavailableException('database unreachable');
    }
  }
}
