/** The shared product library's pure rules: what a member's copy takes from the admin's product. */
import { describe, expect, it } from 'vitest';
import {
  freshLibrarySnapshot,
  planCopy,
  readLibrarySnapshot,
  removeWithSource,
  type LibraryCopy,
  type LibrarySource,
} from '../domain/library-sync';

const style = { palette: { primary: '#112233', text: '#000000' }, mood: 'calm', source: 'detected' };
const source = (overrides: Partial<LibrarySource> = {}): LibrarySource => ({
  id: 's1',
  name: 'Glow Serum',
  brand: 'Lumi',
  description: 'Vitamin C serum.',
  priceCents: 2495,
  tiktokProductId: '1729',
  brandStyle: style,
  imageIds: ['a', 'b'],
  ...overrides,
});
/** A fresh copy of `source()`, then `overrides` (the member's edits). */
const copy = (overrides: Partial<LibraryCopy> = {}): LibraryCopy => {
  const s = source();
  return { ...s, id: 'c1', deleted: false, imageIds: ['x', 'y'], snapshot: freshLibrarySnapshot(s, ['x', 'y']), ...overrides };
};

describe('planCopy', () => {
  it('creates a missing copy and never brings back a deleted one', () => {
    expect(planCopy(source(), null)).toEqual({ action: 'create' });
    expect(planCopy(source({ name: 'New' }), copy({ deleted: true }))).toEqual({ action: 'skip' });
  });

  it('changes nothing when the admin changed nothing (whatever the member did)', () => {
    expect(planCopy(source(), copy())).toEqual({ action: 'unchanged' });
    expect(planCopy(source(), copy({ name: 'Mine', imageIds: ['z'] }))).toEqual({ action: 'unchanged' });
  });

  it('follows the admin in fields the member never touched', () => {
    const plan = planCopy(source({ priceCents: 1995, description: 'Now 50 ml.' }), copy());
    expect(plan).toMatchObject({ action: 'update', patch: { priceCents: 1995, description: 'Now 50 ml.' }, replaceImages: false });
  });

  it('keeps what the member changed, and remembers the admin’s new value', () => {
    const plan = planCopy(source({ name: 'Glow Serum 50ml', priceCents: 1995 }), copy({ name: 'My serum' }));
    if (plan.action !== 'update') throw new Error('expected an update');
    expect(plan.patch).toEqual({ priceCents: 1995 });
    expect(plan.snapshot.name).toBe('Glow Serum 50ml');
    // Next time: the member's name still differs from the snapshot, so it stays theirs.
    expect(planCopy(source({ name: 'Glow Serum 50ml', priceCents: 1995 }), copy({ name: 'My serum', priceCents: 1995, snapshot: plan.snapshot }))).toEqual({ action: 'unchanged' });
  });

  it('takes the admin’s photos only when the member kept the copied ones', () => {
    expect(planCopy(source({ imageIds: ['a', 'c'] }), copy())).toMatchObject({ action: 'update', replaceImages: true, snapshot: { sourceImageIds: ['a', 'c'] } });
    expect(planCopy(source({ imageIds: ['a', 'c'] }), copy({ imageIds: ['x'] }))).toMatchObject({ action: 'update', replaceImages: false });
  });

  it('compares brand styles by content and keeps a style the member saved', () => {
    const reordered = { mood: 'calm', source: 'detected', palette: { text: '#000000', primary: '#112233' } };
    expect(planCopy(source({ brandStyle: reordered }), copy())).toEqual({ action: 'unchanged' });
    const mine = { ...style, mood: 'bold', source: 'edited' };
    const plan = planCopy(source({ brandStyle: { ...style, mood: 'warm' } }), copy({ brandStyle: mine }));
    expect(plan).toMatchObject({ action: 'update', patch: {} });
  });
});

describe('removeWithSource', () => {
  it('removes an untouched copy and keeps one the member changed', () => {
    expect(removeWithSource(copy())).toBe(true);
    expect(removeWithSource(copy({ description: 'My words' }))).toBe(false);
    expect(removeWithSource(copy({ imageIds: ['x'] }))).toBe(false);
    expect(removeWithSource(copy({ deleted: true }))).toBe(false);
  });
});

describe('readLibrarySnapshot', () => {
  it('reads what the sync stores and refuses anything else', () => {
    const snapshot = freshLibrarySnapshot(source(), ['x', 'y']);
    expect(readLibrarySnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
    expect(readLibrarySnapshot({ name: 'x' })).toBeNull();
    expect(readLibrarySnapshot(null)).toBeNull();
  });
});
