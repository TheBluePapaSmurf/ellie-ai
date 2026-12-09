import { describe, expect, it } from 'vitest';
import { leftForm, outcomeAfterLostContact } from '../src/delivery';
import type { FinalClick } from '../src/messages';

const click: FinalClick = { productLinked: true, linkProblem: null, savedAs: 'scheduled', music: null, musicProblem: null };

describe('outcome when the Studio tab stops answering', () => {
  it('before the final click: nothing was saved, so it is given back (blocked)', () => {
    expect(outcomeAfterLostContact(null, true, 'page reloaded')).toEqual({ outcome: 'blocked', step: 'tab', error: 'page reloaded' });
  });

  it('after the final click and the tab left the form: done', () => {
    expect(outcomeAfterLostContact(click, true, 'x')).toEqual({ outcome: 'scheduled', ...click });
    expect(outcomeAfterLostContact({ ...click, savedAs: 'draft', productLinked: false, linkProblem: 'no id' }, true, 'x')).toMatchObject({ outcome: 'scheduled', savedAs: 'draft', productLinked: false });
  });

  it('after the final click without leaving the form: unconfirmed (never retried)', () => {
    expect(outcomeAfterLostContact(click, false, 'x')).toMatchObject({ outcome: 'failed', step: 'unconfirmed' });
  });

  it('knows when the tab left the form', () => {
    expect(leftForm('https://www.tiktok.com/tiktokstudio/content', null)).toBe(true);
    expect(leftForm('https://www.tiktok.com/tiktokstudio/upload?tab=photo', 'empty-upload')).toBe(true);
    expect(leftForm('https://www.tiktok.com/tiktokstudio/upload?tab=photo', 'form')).toBe(false);
    expect(leftForm('https://www.tiktok.com/tiktokstudio/upload?tab=photo', null)).toBe(false);
  });
});
