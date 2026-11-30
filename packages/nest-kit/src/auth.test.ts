import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { ForbiddenError, UnauthorizedError } from '@ellie/core';
import { Public, RequireRole, SessionGuard, type RequestUser, type SessionResolver } from './auth';

class Routes {
  open() {}
  privateRoute() {}
  adminOnly() {}
}
Public()(Routes.prototype, 'open', Object.getOwnPropertyDescriptor(Routes.prototype, 'open')!);
RequireRole('admin')(Routes.prototype, 'adminOnly', Object.getOwnPropertyDescriptor(Routes.prototype, 'adminOnly')!);

function context(handler: keyof Routes, request: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const user = (role: RequestUser['role']): RequestUser => ({ id: 'u1', email: 'a@b.co', name: 'A', role });
const resolverFor = (result: RequestUser | null): SessionResolver => ({ resolve: async () => result });

describe('SessionGuard', () => {
  it('lets @Public routes through without a session lookup', async () => {
    const guard = new SessionGuard(new Reflector(), { resolve: async () => { throw new Error('should not be called'); } });
    await expect(guard.canActivate(context('open', { headers: {} }))).resolves.toBe(true);
  });

  it('rejects anonymous requests and attaches the user otherwise', async () => {
    await expect(
      new SessionGuard(new Reflector(), resolverFor(null)).canActivate(context('privateRoute', { headers: {} })),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    const request: Record<string, unknown> = { headers: { cookie: 'x' } };
    await new SessionGuard(new Reflector(), resolverFor(user('user'))).canActivate(context('privateRoute', request));
    expect(request.user).toMatchObject({ id: 'u1' });
  });

  it('enforces @RequireRole', async () => {
    await expect(
      new SessionGuard(new Reflector(), resolverFor(user('user'))).canActivate(context('adminOnly', { headers: {} })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      new SessionGuard(new Reflector(), resolverFor(user('admin'))).canActivate(context('adminOnly', { headers: {} })),
    ).resolves.toBe(true);
  });
});
