import { describe, expect, it } from 'vitest';
import type { DropOverviewDto } from '@ellie/mod-post-scheduler/contracts/extension';
import { dayText, dropStatusText, postNumber, progressText, summaryHtml, whoHtml } from '../src/popup-view';
import { durationText, plainReason } from '../src/reasons';

const escape = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const today = new Date(2026, 11, 9, 10, 0); // Wed 9 Dec 2026, local

const overview: DropOverviewDto = {
  runId: 'r', runDate: '2026-12-09', planDate: '2026-12-10', timezone: 'Europe/Amsterdam',
  total: 25, toPlan: 25, inProgress: 0, scheduled: 0, drafts: 0, failed: 0, unconfirmed: 0, unusable: 0,
  firstAt: '2026-12-10T04:10:00Z', lastAt: '2026-12-10T22:40:00Z',
};

describe('popup texts (plain Dutch)', () => {
  it('shows progress per post, with the upload attempt when TikTok needed another', () => {
    expect(progressText({ taskId: 't', productName: 'X', index: 3, total: 25, phase: 'upload', uploadAttempt: 1 })).toBe('Post 3 van 25 – foto’s uploaden…');
    expect(progressText({ taskId: 't', productName: 'X', index: 3, total: 25, phase: 'upload', uploadAttempt: 2 })).toBe('Post 3 van 25 – foto’s uploaden… (poging 2 van 3)');
    expect(progressText({ taskId: 't', productName: 'X', index: 4, total: null, phase: 'saving', uploadAttempt: 0 })).toBe('Post 4 – opslaan in TikTok…');
  });

  it('names the day the posts go to', () => {
    expect(dayText('2026-12-10', today)).toBe('morgen (donderdag 10 december)');
    expect(dayText('2026-12-09', today)).toBe('vandaag (woensdag 9 december)');
    expect(dayText('2026-12-12', today)).toBe('zaterdag 12 december');
  });

  it('sums up the drop in one line', () => {
    expect(dropStatusText(overview, today)).toBe('Drop van vandaag: 25 posts klaar · worden ingepland voor morgen · 0 van 25 ingepland');
    expect(dropStatusText({ ...overview, inProgress: 13, scheduled: 2, drafts: 1 }, today)).toBe('Drop van vandaag: 12 van 25 posts klaar (de rest wordt nog gemaakt) · worden ingepland voor morgen · 3 van 25 ingepland');
    expect(dropStatusText({ ...overview, runId: null, runDate: null }, today)).toBe('Er is nog geen drop om in te plannen.');
  });

  it('summarises a round with each failure in plain words, and offers a retry', () => {
    const html = summaryHtml({ at: '', mode: 'schedule', scheduled: 23, drafts: 0, failed: [{ productName: 'Serum', reason: plainReason('upload') }], unconfirmed: [], stoppedBecause: null }, escape);
    expect(html).toContain('23 posts ingepland');
    expect(html).toContain('1 mislukt');
    expect(html).toContain('TikTok sloeg een van de foto’s niet op');
    expect(html).toContain('id="retry-failed"');
    expect(summaryHtml({ at: '', mode: 'schedule', scheduled: 2, drafts: 0, failed: [], unconfirmed: [], stoppedBecause: null }, escape)).not.toContain('retry-failed');
  });

  it('always shows both accounts, and warns when they don’t belong together', () => {
    const account = { ellie: { name: 'Tester', email: 't@example.com' }, tiktok: { handle: 'glow', displayName: null, confirmedAt: '' } };
    expect(whoHtml({ account, tiktokSeen: { handle: 'glow', displayName: null, at: '' } }, escape)).toContain('@glow <span class="ok">✓</span>');
    expect(whoHtml({ account, tiktokSeen: { handle: 'collega', displayName: null, at: '' } }, escape)).toContain('class="bad">@collega – dit Ellie-account plant in voor @glow');
    expect(whoHtml({ account: { ...account, tiktok: null }, tiktokSeen: { handle: 'glow', displayName: null, at: '' } }, escape)).toContain('nog niet bevestigd');
  });

  it('never shows technical step names', () => {
    for (const step of ['upload', 'photos', 'description', 'studio-crashed', 'timeout', 'tab', 'unconfirmed', 'schedule-time', 'something-new', null]) {
      const text = plainReason(step);
      if (step) expect(text.split(/[^\p{L}-]+/u)).not.toContain(step);
      expect(text).not.toMatch(/\bstep\b|timeout|crashed|failed/i);
    }
    expect(plainReason('tiktok-account', 'Je bent op TikTok ingelogd als @x')).toBe('Je bent op TikTok ingelogd als @x');
  });

  it('estimates how long planning takes', () => {
    expect(durationText(25, false)).toBe('ongeveer 1 uur en 5 minuten');
    expect(durationText(4, false)).toBe('ongeveer 10 minuten');
    expect(durationText(4, true)).toBe('ongeveer 16 minuten');
  });
});

describe('postNumber', () => {
  const round = { mode: 'schedule' as const, startedAt: 0, lastActiveAt: 0, retry: false, planned: 9, handled: 2, handledIds: ['a', 'b'] };
  it('numbers a new post after the handled ones', () => {
    expect(postNumber(round, 'c')).toEqual({ index: 3, total: 9 });
  });
  it('keeps the number of a post that is tried again (after a crash)', () => {
    expect(postNumber(round, 'b')).toEqual({ index: 2, total: 9 });
  });
  it('never shows a total below the post number ("Post 11 van 9")', () => {
    const many = { ...round, handledIds: Array.from({ length: 10 }, (_, i) => `p${i}`) };
    expect(postNumber(many, 'new')).toEqual({ index: 11, total: 11 });
  });
  it('has no total without a planned count', () => {
    expect(postNumber(null, 'x')).toEqual({ index: 1, total: null });
  });
});
