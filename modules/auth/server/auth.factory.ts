import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { AUTH_BASE_PATH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../contracts';

export interface CreateAuthOptions {
  db: DbClient;
  secret: string;
  /** Public origin the browser talks to (the web app, which proxies /api to the API). */
  baseURL: string;
  trustedOrigins: string[];
  production: boolean;
}

/**
 * Single place where Better Auth is configured. Used by the API (HTTP handler + session lookup)
 * and by the seed script, so both behave identically (same hashing, ids and defaults).
 */
export function createAuth({ db, secret, baseURL, trustedOrigins, production }: CreateAuthOptions) {
  return betterAuth({
    appName: 'Ellie.ai',
    secret,
    baseURL,
    basePath: AUTH_BASE_PATH,
    trustedOrigins,
    database: prismaAdapter(db, { provider: 'postgresql' }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      // Alpha: no mandatory verification yet; enabled once transactional mail is wired up.
      requireEmailVerification: false,
      autoSignIn: true,
    },
    user: {
      additionalFields: {
        // Never settable by the client; changed by admins only.
        role: { type: 'string', defaultValue: 'user', input: false },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      // Signed short-lived cookie cache: most requests resolve the session without a DB query.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 100 },
    advanced: {
      cookiePrefix: 'ellie',
      useSecureCookies: production,
      database: { generateId: () => newId() },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
