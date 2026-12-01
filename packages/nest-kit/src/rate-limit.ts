import {
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RateLimitedError } from '@ellie/core';
import type { Limiter } from '@ellie/queue';
import { RATE_LIMITER } from './tokens';

interface RateLimitOptions {
  /** Bucket name, e.g. "generation:create". */
  name: string;
  limit: number;
  windowSeconds: number;
}

const RATE_LIMIT = 'ellie:rateLimit';

/**
 * Per-user request limit for an endpoint, shared across API instances (Redis).
 * Runs after the global SessionGuard, so the limit is per signed-in user (IP for anonymous).
 */
export const RateLimit = (options: RateLimitOptions) =>
  applyDecorators(SetMetadata(RATE_LIMIT, options), UseGuards(RateLimitGuard));

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(RATE_LIMITER) private readonly limiter: Limiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.get<RateLimitOptions | undefined>(RATE_LIMIT, context.getHandler());
    if (!options) return true;
    const request = context.switchToHttp().getRequest<{ user?: { id: string }; ip?: string }>();
    const subject = request.user?.id ?? `ip:${request.ip ?? 'unknown'}`;
    const waitMs = await this.limiter.hit(`rl:api:${options.name}:${subject}`, options.limit, options.windowSeconds * 1000);
    if (waitMs > 0) throw new RateLimitedError(Math.ceil(waitMs / 1000));
    return true;
  }
}
