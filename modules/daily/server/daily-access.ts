import type { UserDirectory } from '@ellie/mod-auth/contracts';
import type { CustomPlanMembers } from '@ellie/mod-custom-plans/contracts';
import { mayUseDailyDrops } from '../domain/access';

/** Applies the Daily Drops access rule with the user's role and custom plan (two queries for any number of users). */
export class DailyAccess {
  constructor(private readonly deps: { users: Pick<UserDirectory, 'findMany'>; plans: Pick<CustomPlanMembers, 'withPlan'> }) {}

  /** For a signed-in user whose role is already known (API requests). */
  async allows(user: { id: string; role: 'user' | 'admin' }): Promise<boolean> {
    if (user.role === 'admin') return true;
    return mayUseDailyDrops({ role: user.role, onCustomPlan: (await this.deps.plans.withPlan([user.id])).has(user.id) });
  }

  /** The ids among `userIds` that may use Daily Drops (worker). */
  async allowedUsers(userIds: readonly string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const [users, onPlan] = await Promise.all([this.deps.users.findMany(userIds), this.deps.plans.withPlan(userIds)]);
    return new Set(users.filter((u) => mayUseDailyDrops({ role: u.role, onCustomPlan: onPlan.has(u.id) })).map((u) => u.id));
  }
}
