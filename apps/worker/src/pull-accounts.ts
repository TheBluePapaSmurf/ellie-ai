import { z } from 'zod';
import { baseEnv, databaseEnv, loadEnv } from '@ellie/config';
import { createPrismaClient } from '@ellie/db';
import { copyAccounts, isLocalDatabase, parseEmails, readOnlyConnection } from '@ellie/mod-auth/server';

/**
 * `pnpm accounts:pull --email=you@example.com[,other@example.com] [--replace]`
 *
 * Copies the named accounts (name, role, email/password login) from production into the LOCAL
 * database, so you sign in to the test environment with your real email and password.
 * Production is only read (the connection is read-only in Postgres itself); the target must be a
 * database on this computer. Needs `SOURCE_DATABASE_URL` (production, e.g. through the Cloud SQL
 * Auth Proxy): see docs/DEPLOY.md → "Your real accounts locally".
 */
const env = loadEnv(
  baseEnv.extend(databaseEnv.shape).extend({
    SOURCE_DATABASE_URL: z.string().min(1, 'Set SOURCE_DATABASE_URL to the production database (see docs/DEPLOY.md)'),
  }),
);

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

const MESSAGES = {
  copied: 'copied: you can sign in locally with your production password',
  updated: 'updated (name, role and password as in production)',
  replaced: 'copied; the local account with this email was removed first (--replace)',
  'not-found': 'not found in production',
  'no-password': 'has no email/password login in production: nothing copied',
  'local-conflict': 'already used locally by another account: run again with --replace to remove that local account (and its local data)',
} as const;

async function main() {
  if (env.NODE_ENV === 'production') throw new Error('accounts:pull only runs on a development machine.');
  if (!isLocalDatabase(env.DATABASE_URL)) throw new Error('DATABASE_URL is not a local database: accounts:pull only writes to the database on this computer.');
  if (isLocalDatabase(env.SOURCE_DATABASE_URL) && env.SOURCE_DATABASE_URL === env.DATABASE_URL) throw new Error('SOURCE_DATABASE_URL is the same as DATABASE_URL.');
  const emails = parseEmails(argument('email') ?? '');
  if (emails.length === 0) throw new Error('Name the accounts to copy: --email=you@example.com[,other@example.com]');

  const source = createPrismaClient(readOnlyConnection(env.SOURCE_DATABASE_URL), { poolSize: 1 });
  const target = createPrismaClient(env.DATABASE_URL, { poolSize: 1 });
  try {
    const outcomes = await copyAccounts(source, target, emails, { replace: process.argv.includes('--replace') });
    for (const outcome of outcomes) console.warn(`[accounts] ${outcome.email}: ${MESSAGES[outcome.result]}`);
    if (outcomes.some((o) => o.result === 'local-conflict' || o.result === 'not-found')) process.exitCode = 1;
  } finally {
    await Promise.all([source.$disconnect(), target.$disconnect()]);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
