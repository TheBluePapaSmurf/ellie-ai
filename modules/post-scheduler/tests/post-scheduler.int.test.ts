/**
 * Integration tests (PostgreSQL, `pnpm test:int`): tasks are made once per complete drop, claims
 * are leases, results move the status, and an expired drop is shown as expired.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, type Clock } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import type { CompleteDailyDrop, DailyPosts } from '@ellie/mod-daily/contracts';
import { PostSchedulerService } from '../api/post-scheduler.service';
import { TikTokAccountService } from '../api/tiktok-account.service';
import { LinkTikTokAccountInput } from '../contracts';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('post scheduler (PostgreSQL)', () => {
  let db: DbClient;
  const users: string[] = [];
  let now = new Date('2026-12-07T05:30:00Z'); // 06:30 in Amsterdam
  const clock: Clock = { now: () => new Date(now) };

  function dropFor(posts: number, expiresAt = new Date('2026-12-08T05:00:00Z')): CompleteDailyDrop {
    return {
      runId: newId(),
      runDate: '2026-12-07',
      timezone: 'Europe/Amsterdam',
      expiresAt,
      posts: Array.from({ length: posts }, (_, i) => ({
        entryId: newId(),
        productId: newId(),
        productName: `Product ${i}`,
        tiktokProductId: i === 0 ? '1729971075215759363' : null,
        templateId: 'product-only',
        caption: `Caption ${i}`,
        hashtags: ['#glow'],
        images: [{ url: `https://storage.example/${i}.png`, contentType: 'image/png', width: 1080, height: 1440 }],
      })),
      unusable: [{ entryId: newId(), productName: 'Broken', reason: 'images missing' }],
      inProgress: 0,
    };
  }

  function serviceFor(drop: CompleteDailyDrop | null) {
    const user = `test-${newId()}`;
    users.push(user);
    const daily: DailyPosts = { completeDrop: async () => drop };
    return { user, scheduler: new PostSchedulerService(db, daily, clock) };
  }

  beforeAll(() => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
  });

  afterAll(async () => {
    await db.scheduledPost.deleteMany({ where: { userId: { in: users } } });
    await db.tikTokAccountLink.deleteMany({ where: { userId: { in: users } } });
    await db.$disconnect();
  });

  it('waits while there is no complete drop', async () => {
    const { user, scheduler } = serviceFor(null);
    expect(await scheduler.claim(user)).toEqual({ state: 'idle', task: null });
    expect(await scheduler.status(user)).toEqual({ runId: null, posts: [] });
  });

  it('creates the tasks once, even for simultaneous claims, and hands each post out once', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const drop = dropFor(3);
    const { user, scheduler } = serviceFor(drop);

    const claims = await Promise.all([scheduler.claim(user), scheduler.claim(user)]);
    const rows = await db.scheduledPost.findMany({ where: { userId: user } });
    expect(rows).toHaveLength(4); // 3 posts + 1 unusable entry
    expect(rows.filter((r) => r.status === 'skipped')).toHaveLength(1);
    const ids = claims.map((c) => (c.state === 'task' ? c.task.id : null));
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(2);

    const third = await scheduler.claim(user);
    expect(third.state).toBe('task');
    // Still being made (leases running): not "fully planned" yet.
    expect(await scheduler.claim(user)).toEqual({ state: 'idle', task: null });
    for (const claim of [...claims, third]) {
      if (claim.state === 'task') await scheduler.report(user, claim.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'scheduled' });
    }
    expect(await scheduler.claim(user)).toEqual({ state: 'done', task: null, needsCheck: 0 });
  });

  it('records results: scheduled, blocked (claim given back) and failed attempts', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const { user, scheduler } = serviceFor(dropFor(2));
    const first = await scheduler.claim(user);
    if (first.state !== 'task') throw new Error('expected a task');
    expect(first.task.images).toHaveLength(1);
    const scheduled = await scheduler.report(user, first.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'scheduled', description: 'Creatine in poedervorm #creatine', extensionVersion: '0.6.1' });
    expect(scheduled).toMatchObject({ status: 'scheduled', productLinked: true });
    // Diagnostics: what the extension saw in the description field, and its version (absent on older ones).
    expect(await db.scheduledPost.findUnique({ where: { id: first.task.id }, select: { extensionVersion: true, descriptionSeen: true } })).toEqual({ extensionVersion: '0.6.1', descriptionSeen: 'Creatine in poedervorm #creatine' });

    const second = await scheduler.claim(user);
    if (second.state !== 'task') throw new Error('expected a task');
    const blocked = await scheduler.report(user, second.task.id, { outcome: 'blocked', step: 'login', error: 'Not logged in' });
    expect(blocked).toMatchObject({ status: 'waiting', attempts: 0 });

    for (let attempt = 1; attempt <= 3; attempt++) {
      const again = await scheduler.claim(user);
      if (again.state !== 'task') throw new Error('expected a task');
      expect(again.task.attempt).toBe(attempt);
      await scheduler.report(user, again.task.id, { outcome: 'failed', step: 'upload', error: 'TikTok didn’t accept the photos' });
    }
    const status = await scheduler.status(user);
    expect(status.posts.find((p) => p.id === second.task.id)).toMatchObject({ status: 'failed', step: 'upload' });
    expect(await scheduler.claim(user)).toEqual({ state: 'done', task: null, needsCheck: 1 });

    // A manual round's later claims (`now` alone) leave it failed: no endless retries.
    expect(await scheduler.claim(user, { now: true })).toEqual({ state: 'done', task: null, needsCheck: 1 });
    // "Drop nu inplannen" pressed: the failed post gets a fresh round of attempts.
    const retried = await scheduler.claim(user, { now: true, retry: true });
    if (retried.state !== 'task') throw new Error('expected a task');
    expect(retried.task).toMatchObject({ id: second.task.id, attempt: 1 });
    await scheduler.report(user, retried.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'scheduled' });
    expect(await scheduler.claim(user)).toEqual({ state: 'done', task: null, needsCheck: 0 });
  });

  it('never hands out an unconfirmed post again (the last click may have saved it)', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const { user, scheduler } = serviceFor(dropFor(1));
    const task = await scheduler.claim(user);
    if (task.state !== 'task') throw new Error('expected a task');
    const result = await scheduler.report(user, task.task.id, { outcome: 'failed', step: 'unconfirmed', error: 'Contact lost after the last click' });
    expect(result).toMatchObject({ status: 'unconfirmed', step: 'unconfirmed' });
    now = new Date('2026-12-07T07:30:00Z'); // also after the lease would have run out
    expect(await scheduler.claim(user)).toEqual({ state: 'done', task: null, needsCheck: 1 });
    expect(await scheduler.claim(user, { now: true, retry: true })).toEqual({ state: 'done', task: null, needsCheck: 1 }); // not even on a retry
  });

  it('keeps why a post was scheduled without its product link', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const { user, scheduler } = serviceFor(dropFor(1));
    const task = await scheduler.claim(user);
    if (task.state !== 'task') throw new Error('expected a task');
    const result = await scheduler.report(user, task.task.id, { outcome: 'scheduled', productLinked: false, linkProblem: 'Not among the 3 products TikTok shows', savedAs: 'scheduled' });
    expect(result).toMatchObject({ status: 'scheduled', productLinked: false, step: 'product-link', error: 'Not among the 3 products TikTok shows' });
  });

  it('records a post saved as a TikTok draft (no product link), with the reason', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const { user, scheduler } = serviceFor(dropFor(1));
    const task = await scheduler.claim(user);
    if (task.state !== 'task') throw new Error('expected a task');
    const result = await scheduler.report(user, task.task.id, { outcome: 'scheduled', productLinked: false, linkProblem: 'Not found', savedAs: 'draft' });
    expect(result).toMatchObject({ status: 'draft', productLinked: false, error: 'Not found' });
    expect(await scheduler.claim(user)).toEqual({ state: 'done', task: null, needsCheck: 0 });
  });

  it('keeps the sound the extension added, or why it has none', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const { user, scheduler } = serviceFor(dropFor(2));
    const first = await scheduler.claim(user);
    if (first.state !== 'task') throw new Error('expected a task');
    const withSound = await scheduler.report(user, first.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'scheduled', music: 'Baby Face – Official Sound Studio', musicProblem: 'ignored' });
    expect(withSound).toMatchObject({ status: 'scheduled', music: 'Baby Face – Official Sound Studio', musicProblem: null, error: null });
    const second = await scheduler.claim(user);
    if (second.state !== 'task') throw new Error('expected a task');
    const silent = await scheduler.report(user, second.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'draft', music: null, musicProblem: 'No sound added: none royalty-free' });
    expect(silent).toMatchObject({ status: 'draft', music: null, musicProblem: 'No sound added: none royalty-free', error: null });
  });

  it('plans the whole drop on the next local day', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const { user, scheduler } = serviceFor(dropFor(3));
    await scheduler.claim(user);
    const rows = await db.scheduledPost.findMany({ where: { userId: user, status: { not: 'skipped' } } });
    const dates = rows.map((r) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(r.scheduledAt));
    expect(new Set(dates)).toEqual(new Set(['2026-12-08']));
  });

  it('gives a lapsed claim to the next tab and moves a time that has come too close', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    // A drop still claimable when its (next-day) time comes close: only then can a time slip.
    const { user, scheduler } = serviceFor(dropFor(1, new Date('2026-12-10T05:00:00Z')));
    const first = await scheduler.claim(user);
    if (first.state !== 'task') throw new Error('expected a task');

    now = new Date(new Date(first.task.scheduledAt).getTime() - 5 * 60_000);
    const retried = await scheduler.claim(user);
    if (retried.state !== 'task') throw new Error('expected the lapsed task again');
    expect(retried.task.id).toBe(first.task.id);
    expect(new Date(retried.task.scheduledAt).getTime()).toBeGreaterThanOrEqual(now.getTime() + 20 * 60_000);
  });

  it('finishes an earlier drop first, also while the next day’s drop is still being made', async () => {
    now = new Date('2026-12-07T22:15:00Z'); // 23:15 in Amsterdam
    const yesterday = dropFor(2, new Date('2026-12-08T22:15:00Z'));
    const drops = new Map([[yesterday.runId, yesterday]]);
    let newest: CompleteDailyDrop | null = yesterday;
    const user = `test-${newId()}`;
    users.push(user);
    const daily: DailyPosts = { completeDrop: async (_user, runId) => (runId ? drops.get(runId) ?? null : newest) };
    const scheduler = new PostSchedulerService(db, daily, clock);

    const first = await scheduler.claim(user);
    if (first.state !== 'task') throw new Error('expected a task');
    await scheduler.report(user, first.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'draft' });

    // Just after midnight the extension started today's drop: it is still being made.
    now = new Date('2026-12-07T23:05:00Z');
    newest = null;
    const second = await scheduler.claim(user);
    if (second.state !== 'task') throw new Error('expected yesterday’s remaining post');
    expect(second.task.id).not.toBe(first.task.id);
    expect((await db.scheduledPost.findUniqueOrThrow({ where: { id: second.task.id } })).runId).toBe(yesterday.runId);
    await scheduler.report(user, second.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'draft' });
    expect(await scheduler.claim(user)).toEqual({ state: 'idle', task: null });

    // Today's drop is ready: its posts follow, never yesterday's again.
    const today = { ...dropFor(1, new Date('2026-12-08T23:05:00Z')), runDate: '2026-12-08' };
    drops.set(today.runId, today);
    newest = today;
    const third = await scheduler.claim(user);
    if (third.state !== 'task') throw new Error('expected today’s post');
    expect((await db.scheduledPost.findUniqueOrThrow({ where: { id: third.task.id } })).runId).toBe(today.runId);
  });

  it('"now" plans the finished posts of a drop still being made; the rest join later beside them', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const full = dropFor(4);
    const partial: CompleteDailyDrop = { ...full, posts: full.posts.slice(0, 2), unusable: [], inProgress: 3 };
    let complete = false;
    const user = `test-${newId()}`;
    users.push(user);
    const calls: { runId?: string; partial?: boolean }[] = [];
    const daily: DailyPosts = {
      completeDrop: async (_user, runId, options) => {
        calls.push({ runId, partial: options?.partial });
        if (complete) return full;
        return options?.partial ? partial : null;
      },
    };
    const scheduler = new PostSchedulerService(db, daily, clock);

    // A normal check waits for the whole drop.
    expect(await scheduler.claim(user)).toEqual({ state: 'idle', task: null });

    // "Drop nu inplannen": the two finished posts get tasks and are handed out.
    const first = await scheduler.claim(user, { now: true });
    if (first.state !== 'task') throw new Error('expected a task');
    expect(await db.scheduledPost.count({ where: { userId: user } })).toBe(2);
    await scheduler.report(user, first.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'scheduled' });

    // The next automatic tick continues with the drop's other task (read partially).
    const second = await scheduler.claim(user);
    if (second.state !== 'task') throw new Error('expected the second finished post');
    expect(calls.at(-1)).toEqual({ runId: full.runId, partial: true });
    await scheduler.report(user, second.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'scheduled' });
    // Still generating: not "done".
    expect(await scheduler.claim(user, { now: true })).toEqual({ state: 'idle', task: null });

    // The drop is finished: the other posts get tasks once, at times apart from the planned ones.
    complete = true;
    const third = await scheduler.claim(user);
    if (third.state !== 'task') throw new Error('expected a later post');
    const rows = await db.scheduledPost.findMany({ where: { userId: user }, orderBy: { scheduledAt: 'asc' } });
    expect(rows).toHaveLength(5); // 4 posts + 1 unusable
    const times = rows.filter((r) => r.status !== 'skipped').map((r) => r.scheduledAt.getTime());
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(20 * 60_000);
    const dates = rows.filter((r) => r.status !== 'skipped').map((r) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(r.scheduledAt));
    expect(new Set(dates)).toEqual(new Set(['2026-12-08']));
    // The later posts filled the gaps the plan left for them (the first two were spread over the
    // day), so the drop starts early in the morning instead of piling up after the first posts.
    const hour = (t: number) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', hourCycle: 'h23' }).format(t));
    expect(hour(times[0]!)).toBeLessThan(9);
    expect(hour(times.at(-1)!)).toBeGreaterThanOrEqual(17);
  });

  it('spreads a whole drop of 25 evenly over the next day', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const { user, scheduler } = serviceFor({ ...dropFor(25), unusable: [] });
    await scheduler.claim(user);
    const rows = await db.scheduledPost.findMany({ where: { userId: user }, orderBy: { scheduledAt: 'asc' } });
    const gaps = rows.slice(1).map((r, i) => (r.scheduledAt.getTime() - rows[i]!.scheduledAt.getTime()) / 60_000);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(20);
    expect(gaps.reduce((a, b) => a + b, 0) / gaps.length).toBeGreaterThan(40);
  });

  it('shows unscheduled posts as expired once the drop’s images are gone', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const { user, scheduler } = serviceFor(dropFor(1));
    await scheduler.claim(user);
    now = new Date('2026-12-08T06:00:00Z');
    const status = await scheduler.status(user);
    expect(status.posts.find((p) => p.status !== 'skipped')?.status).toBe('expired');
  });

  it('remembers the TikTok account an Ellie account schedules for, and lets it change', async () => {
    const { user } = serviceFor(null);
    const accounts = new TikTokAccountService(db, clock);
    const me = { id: user, email: 'tester@example.com', name: 'Tester', role: 'user' as const };
    expect(await accounts.get(me)).toEqual({ ellie: { name: 'Tester', email: 'tester@example.com' }, tiktok: null });
    const linked = await accounts.link(me, LinkTikTokAccountInput.parse({ handle: '@Glow.Shop', displayName: 'Glow' }));
    expect(linked.tiktok).toMatchObject({ handle: 'glow.shop', displayName: 'Glow' });
    // A deliberate change replaces it (one link per Ellie account).
    expect((await accounts.link(me, LinkTikTokAccountInput.parse({ handle: 'other_shop' }))).tiktok?.handle).toBe('other_shop');
    expect(await db.tikTokAccountLink.count({ where: { userId: user } })).toBe(1);
    expect((await accounts.unlink(me)).tiktok).toBeNull();
    expect(() => LinkTikTokAccountInput.parse({ handle: 'not a handle!' })).toThrow();
  });

  it('gives the confirmation screen the drop’s numbers before and while it is planned', async () => {
    now = new Date('2026-12-07T05:30:00Z');
    const drop = { ...dropFor(4), inProgress: 2 };
    const { user, scheduler } = serviceFor(drop);
    const before = await scheduler.overview(user);
    expect(before).toMatchObject({ runId: drop.runId, runDate: '2026-12-07', planDate: '2026-12-08', total: 6, toPlan: 4, inProgress: 2, scheduled: 0, unusable: 1 });
    expect(new Date(before.firstAt!).getTime()).toBeLessThan(new Date(before.lastAt!).getTime());
    // Planning (a "now" claim) keeps the times the overview promised.
    const claim = await scheduler.claim(user, { now: true });
    if (claim.state !== 'task') throw new Error('expected a task');
    await scheduler.report(user, claim.task.id, { outcome: 'scheduled', productLinked: true, savedAs: 'scheduled' });
    const after = await scheduler.overview(user);
    expect(after).toMatchObject({ total: 6, toPlan: 3, scheduled: 1, inProgress: 2 });
    const rows = await db.scheduledPost.findMany({ where: { userId: user, status: { not: 'skipped' } }, orderBy: { scheduledAt: 'asc' } });
    expect(rows[0]!.scheduledAt.toISOString()).toBe(before.firstAt);
  });
});
