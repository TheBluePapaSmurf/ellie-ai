import { describe, expect, it } from 'vitest';
import type { DirectoryUserDto } from '@ellie/mod-auth/contracts';
import { mayUseDailyDrops } from '../domain/access';
import { DailyAccess } from '../server/daily-access';

const user = (id: string, role: 'user' | 'admin'): DirectoryUserDto => ({ id, role, name: id, email: `${id}@example.test`, createdAt: '2026-12-01T00:00:00Z' });

describe('Daily Drops access', () => {
  it('is for admins and custom-plan customers only', () => {
    expect(mayUseDailyDrops({ role: 'admin', onCustomPlan: false })).toBe(true);
    expect(mayUseDailyDrops({ role: 'user', onCustomPlan: true })).toBe(true);
    expect(mayUseDailyDrops({ role: 'user', onCustomPlan: false })).toBe(false);
  });

  it('checks many users with one lookup each for roles and plans', async () => {
    let planCalls = 0;
    const access = new DailyAccess({
      users: { findMany: async (ids) => [user('admin', 'admin'), user('planned', 'user'), user('plain', 'user')].filter((u) => ids.includes(u.id)) },
      plans: {
        withPlan: async (ids) => {
          planCalls++;
          return new Set(ids.filter((id) => id === 'planned'));
        },
      },
    });
    expect(await access.allowedUsers(['admin', 'planned', 'plain', 'deleted'])).toEqual(new Set(['admin', 'planned']));
    expect(planCalls).toBe(1);
    expect(await access.allows({ id: 'admin', role: 'admin' })).toBe(true);
    expect(planCalls).toBe(1);
    expect(await access.allows({ id: 'plain', role: 'user' })).toBe(false);
    expect(await access.allows({ id: 'planned', role: 'user' })).toBe(true);
  });
});
