import type { RequestUser, SessionResolver } from '@ellie/nest-kit';
import { normalizeRole } from '../domain/roles';
import type { Auth } from './auth.factory';

/** Adapter: Better Auth session → generic RequestUser used by every module's controllers. */
export class BetterAuthSessionResolver implements SessionResolver {
  constructor(private readonly auth: Auth) {}

  async resolve(headers: Headers): Promise<RequestUser | null> {
    const session = await this.auth.api.getSession({ headers });
    if (!session) return null;
    const { user } = session;
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: normalizeRole((user as { role?: unknown }).role),
    };
  }
}
