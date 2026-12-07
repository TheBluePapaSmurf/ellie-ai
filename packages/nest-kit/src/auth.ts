import {
  createParamDecorator,
  Inject,
  Injectable,
  Optional,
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

/** Resolves a personal access token (`Authorization: Bearer …`), e.g. the Chrome extension's. */
export interface AccessTokenResolver {
  resolve(token: string): Promise<RequestUser | null>;
}

export const ACCESS_TOKEN_RESOLVER = Symbol('ACCESS_TOKEN_RESOLVER');

const IS_PUBLIC = 'ellie:isPublic';
const REQUIRED_ROLE = 'ellie:requiredRole';
const EXTENSION_ACCESS = 'ellie:extensionAccess';
const ROLE_RANK: Record<RequestRole, number> = { user: 0, admin: 1 };

/** Opt a route out of authentication (health, webhooks, auth handler). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const RequireRole = (role: RequestRole) => SetMetadata(REQUIRED_ROLE, role);
/**
 * Lets an access token (Bearer) in as well as a session. Only routes with this marker accept a
 * token, so a leaked extension token never opens the rest of the API.
 */
export const ExtensionAccess = () => SetMetadata(EXTENSION_ACCESS, true);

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

/** The token of an `Authorization: Bearer …` header, or null. */
export function bearerToken(headers: RequestWithUser['headers']): string | null {
  const raw = headers.authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  const match = value ? /^Bearer\s+(\S+)$/i.exec(value) : null;
  return match?.[1] ?? null;
}

/**
 * Global guard: every route requires a session unless marked @Public(). Routes marked
 * @ExtensionAccess() also accept an access token; elsewhere a Bearer header is refused.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(SESSION_RESOLVER) private readonly sessions: SessionResolver,
    @Optional() @Inject(ACCESS_TOKEN_RESOLVER) private readonly tokens?: AccessTokenResolver,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = bearerToken(request.headers);
    let user: RequestUser | null;
    if (token) {
      if (!this.tokens || !this.reflector.getAllAndOverride<boolean>(EXTENSION_ACCESS, targets)) throw new UnauthorizedError();
      user = await this.tokens.resolve(token);
    } else {
      user = await this.sessions.resolve(toWebHeaders(request.headers));
    }
    if (!user) throw new UnauthorizedError();
    request.user = user;

    const required = this.reflector.getAllAndOverride<RequestRole | undefined>(REQUIRED_ROLE, targets);
    if (required && ROLE_RANK[user.role] < ROLE_RANK[required]) throw new ForbiddenError();
    return true;
  }
}
