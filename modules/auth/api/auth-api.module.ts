import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { toNodeHandler } from 'better-auth/node';
import type { Express } from 'express';
import type { DbClient } from '@ellie/db';
import { ACCESS_TOKEN_RESOLVER, DB, SESSION_RESOLVER, SessionGuard } from '@ellie/nest-kit';
import { AUTH_BASE_PATH, USER_DIRECTORY, USER_STATS, type UserDirectory, type UserStats } from '../contracts';
import { BetterAuthSessionResolver, ExtensionTokens, PrismaUserDirectory, createAuth, type Auth } from '../server';
import { AUTH, EXTENSION_TOKENS } from './auth.tokens';
import { ExtensionUserGuard } from './extension-access.guard';
import { ExtensionTokensController } from './extension-tokens.controller';
import { MeController } from './me.controller';

export interface AuthApiOptions {
  secret: string;
  appUrl: string;
  production: boolean;
}

/**
 * Auth API layer: provides the Better Auth instance, the SessionResolver used by the global
 * SessionGuard (every route is protected unless @Public()), and GET /api/me.
 */
@Module({})
export class AuthApiModule {
  static forRoot(options: AuthApiOptions): DynamicModule {
    return {
      module: AuthApiModule,
      controllers: [MeController, ExtensionTokensController],
      providers: [
        {
          provide: AUTH,
          inject: [DB],
          useFactory: (db: DbClient): Auth =>
            createAuth({
              db,
              secret: options.secret,
              baseURL: options.appUrl,
              trustedOrigins: [options.appUrl],
              production: options.production,
            }),
        },
        {
          provide: SESSION_RESOLVER,
          inject: [AUTH],
          useFactory: (auth: Auth) => new BetterAuthSessionResolver(auth),
        },
        ExtensionUserGuard,
        { provide: EXTENSION_TOKENS, inject: [DB], useFactory: (db: DbClient) => new ExtensionTokens(db) },
        { provide: ACCESS_TOKEN_RESOLVER, useExisting: EXTENSION_TOKENS },
        { provide: APP_GUARD, useClass: SessionGuard },
        {
          provide: USER_STATS,
          inject: [DB],
          useFactory: (db: DbClient): UserStats => ({
            async counts(since) {
              const [total, fresh] = await Promise.all([db.user.count(), db.user.count({ where: { createdAt: { gte: since } } })]);
              return { total, new: fresh };
            },
          }),
        },
        { provide: USER_DIRECTORY, inject: [DB], useFactory: (db: DbClient): UserDirectory => new PrismaUserDirectory(db) },
      ],
      exports: [AUTH, SESSION_RESOLVER, ACCESS_TOKEN_RESOLVER, USER_STATS, USER_DIRECTORY],
      global: true,
    };
  }
}

/**
 * Mounts Better Auth's HTTP handler. Must run BEFORE any body parser is registered,
 * because Better Auth reads the raw request body itself.
 */
export function mountAuthHandler(app: INestApplication): void {
  const auth = app.get<Auth>(AUTH);
  const express = app.getHttpAdapter().getInstance() as Express;
  express.all(`${AUTH_BASE_PATH}/*splat`, toNodeHandler(auth));
}
