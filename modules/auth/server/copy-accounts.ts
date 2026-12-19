import type { DbClient } from '@ellie/db';

/**
 * Copies named sign-in accounts from one database (production, read-only) into another (the local
 * test database), so you can sign in locally with the same email and password. Only the user row
 * and its email/password login (`provider_id = 'credential'`, the scrypt hash) are copied: no
 * sessions, no OAuth tokens, no extension tokens and none of the user's other data.
 */

/** Hosts a local test database may live on. Anything else is refused as a target. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres', 'host.docker.internal']);

/** True when the connection string points at a database on this computer (or its Docker network). */
export function isLocalDatabase(connectionString: string): boolean {
  try {
    const url = new URL(connectionString);
    if (!url.protocol.startsWith('postgres')) return false;
    // A Cloud SQL unix socket (?host=/cloudsql/...) is never local, whatever the URL host says.
    const socketHost = url.searchParams.get('host');
    if (socketHost && socketHost.includes('/cloudsql/')) return false;
    return LOCAL_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** The source connection, forced read-only by Postgres itself (every transaction refuses writes). */
export function readOnlyConnection(connectionString: string): string {
  const url = new URL(connectionString);
  const options = url.searchParams.get('options');
  url.searchParams.set('options', [options, '-c default_transaction_read_only=on'].filter(Boolean).join(' '));
  return url.toString();
}

/** Lower-cased, de-duplicated, valid-looking addresses; nothing else. */
export function parseEmails(list: string): string[] {
  const emails = list
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const bad = emails.filter((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad.length > 0) throw new Error(`Not an email address: ${bad.join(', ')}`);
  return [...new Set(emails)];
}

export type CopyOutcome =
  | { email: string; result: 'copied' | 'updated' | 'replaced' }
  | { email: string; result: 'not-found' | 'no-password' }
  | { email: string; result: 'local-conflict'; localUserId: string };

const USER_SELECT = { id: true, name: true, email: true, emailVerified: true, image: true, role: true, createdAt: true } as const;
const LOGIN_SELECT = { id: true, accountId: true, providerId: true, userId: true, password: true, createdAt: true } as const;

/**
 * For each email: the user from `source` with its password login, written into `target` under the
 * SAME id. Same id already local = refreshed (name, role, password). The email used locally by a
 * different user = `local-conflict`, unless `replace` (that local user and its local data go).
 */
export async function copyAccounts(
  source: DbClient,
  target: DbClient,
  emails: readonly string[],
  { replace = false }: { replace?: boolean } = {},
): Promise<CopyOutcome[]> {
  const users = await source.user.findMany({ where: { email: { in: [...emails] } }, select: USER_SELECT });
  const logins = await source.account.findMany({
    where: { userId: { in: users.map((u) => u.id) }, providerId: 'credential' },
    select: LOGIN_SELECT,
  });
  const outcomes: CopyOutcome[] = [];
  for (const email of emails) {
    const user = users.find((u) => u.email.toLowerCase() === email);
    if (!user) {
      outcomes.push({ email, result: 'not-found' });
      continue;
    }
    const login = logins.find((l) => l.userId === user.id && l.password);
    if (!login) {
      outcomes.push({ email, result: 'no-password' });
      continue;
    }
    const local = await target.user.findFirst({ where: { email: { equals: user.email, mode: 'insensitive' } }, select: { id: true } });
    if (local && local.id !== user.id && !replace) {
      outcomes.push({ email, result: 'local-conflict', localUserId: local.id });
      continue;
    }
    const result = await target.$transaction(async (tx) => {
      // Cascades remove the local user's sessions, logins and own data.
      if (local && local.id !== user.id) await tx.user.delete({ where: { id: local.id } });
      const existed = local?.id === user.id;
      await tx.user.upsert({
        where: { id: user.id },
        create: user,
        update: { name: user.name, email: user.email, emailVerified: user.emailVerified, image: user.image, role: user.role },
      });
      // One email/password login per user, exactly the production one.
      await tx.account.deleteMany({ where: { userId: user.id, providerId: 'credential' } });
      await tx.account.create({ data: login });
      return local && local.id !== user.id ? 'replaced' : existed ? 'updated' : 'copied';
    });
    outcomes.push({ email, result });
  }
  return outcomes;
}
