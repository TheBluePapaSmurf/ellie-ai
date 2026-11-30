import { describe, expect, it } from 'vitest';
import { SignInInput, SignUpInput } from '../contracts';
import { hasRole, normalizeRole } from '../domain/roles';

describe('auth contracts', () => {
  it('normalises email and enforces password length', () => {
    const parsed = SignUpInput.parse({ name: ' Ann ', email: ' Ann@Shop.COM ', password: 'longenough' });
    expect(parsed).toEqual({ name: 'Ann', email: 'ann@shop.com', password: 'longenough' });
    expect(SignUpInput.safeParse({ name: 'Ann', email: 'ann@shop.com', password: 'short' }).success).toBe(false);
    expect(SignInInput.safeParse({ email: 'nope', password: 'x' }).success).toBe(false);
  });

  it('ignores fields the client may not set (role)', () => {
    const parsed = SignUpInput.parse({ name: 'A', email: 'a@b.co', password: 'longenough', role: 'admin' });
    expect(parsed).not.toHaveProperty('role');
  });
});

describe('roles', () => {
  it('ranks admin above user and defaults unknown values to user', () => {
    expect(hasRole('admin', 'user')).toBe(true);
    expect(hasRole('user', 'admin')).toBe(false);
    expect(normalizeRole('superuser')).toBe('user');
    expect(normalizeRole('admin')).toBe('admin');
  });
});
