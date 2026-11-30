import type { DbClient } from '@ellie/db';
import type { Auth } from './auth.factory';

export interface TestAccount {
  name: string;
  email: string;
  password: string;
  role: 'user' | 'admin';
}

/**
 * Idempotently creates (or keeps) a local test account through Better Auth itself, so the
 * password is hashed exactly like a real sign-up.
 */
export async function seedTestAccount(
  auth: Auth,
  db: DbClient,
  account: TestAccount,
): Promise<'created' | 'exists'> {
  const existing = await db.user.findUnique({ where: { email: account.email }, select: { id: true } });
  if (!existing) {
    await auth.api.signUpEmail({
      body: { name: account.name, email: account.email, password: account.password },
    });
  }
  await db.user.update({
    where: { email: account.email },
    data: { role: account.role, emailVerified: true },
  });
  return existing ? 'exists' : 'created';
}
