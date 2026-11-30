import {
  createParamDecorator,
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ForbiddenError, UnauthorizedError } from '@ellie/core';

/**
 * Generic, provider-agnostic auth plumbing. Feature modules only use `@CurrentUser()`,
 * `@Public()` and `@RequireRole()`; the auth module supplies the SessionResolver implementation.
 */
export type RequestRole = 'user' | 'admin';

export interface RequestUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: RequestRole;
}

export interface SessionResolver {
  resolve(headers: Headers): Promise<RequestUser | null>;
}

export const SESSION_RESOLVER = Symbol('SESSION_RESOLVER');

const IS_PUBLIC = 'ellie:isPublic';
const REQUIRED_ROLE = 'ellie:requiredRole';
const ROLE_RANK: Record<RequestRole, number> = { user: 0, admin: 1 };

/** Opt a route out of authentication (health, webhooks, auth handler). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const RequireRole = (role: RequestRole) => SetMetadata(REQUIRED_ROLE, role);

interface RequestWithUser {
  headers: Record<string, string | string[] | undefined>;
  user?: RequestUser;
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const user = ctx.switchToHttp().getRequest<RequestWithUser>().user;
  if (!user) throw new UnauthorizedError();
  return user;
});

export function toWebHeaders(raw: RequestWithUser['headers']): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  }
  return headers;
}

/** Global guard: every route requires a session unless marked @Public(). */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(SESSION_RESOLVER) private readonly sessions: SessionResolver,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = await this.sessions.resolve(toWebHeaders(request.headers));
    if (!user) throw new UnauthorizedError();
    request.user = user;

    const required = this.reflector.getAllAndOverride<RequestRole | undefined>(REQUIRED_ROLE, targets);
    if (required && ROLE_RANK[user.role] < ROLE_RANK[required]) throw new ForbiddenError();
    return true;
  }
}
