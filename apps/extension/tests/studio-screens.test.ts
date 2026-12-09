// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashtagSuggestions, suggestionToChoose } from '../src/studio/hashtag-list';
import { nameScreen } from '../src/studio/name-screen';
import { STUDIO } from '../src/studio/selectors';

const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, name), 'utf8');

describe('product-name screen (captured HTML)', () => {
  it('sees a refused name although "Toevoegen" is active, with TikTok’s reason', () => {
    document.body.innerHTML = fixture('studio-name-fixture.html');
    const modal = document.querySelector<HTMLElement>(STUDIO.modal)!;
    expect(modal.querySelector(STUDIO.modalPrimary)?.getAttribute('aria-disabled')).toBe('false');
    const screen = nameScreen(modal);
    expect(screen?.input.value).toBe('Achaté Vlekkenreiniger PRO$®™');
    expect(screen?.input.maxLength).toBe(-1); // no maxlength attribute: the counter says 30
    expect(screen?.refused()).toBe('Remove invalid characters: ®, ™');
  });

  it('a fixed name counts as fine once the field drops its error marks', () => {
    document.body.innerHTML = fixture('studio-name-fixture.html');
    const modal = document.querySelector<HTMLElement>(STUDIO.modal)!;
    modal.querySelector('.TUXInputBox')!.setAttribute('data-has-error', 'false');
    modal.querySelector('input')!.setAttribute('aria-invalid', 'false');
    modal.querySelector('.TUXFormField-error')!.remove();
    expect(nameScreen(modal)?.refused()).toBeNull();
  });

  it('is not the name screen while products are listed (the search field shares the input class)', () => {
    document.body.innerHTML = fixture('studio-fixture.html');
    const modal = document.querySelector<HTMLElement>(STUDIO.modal)!;
    expect(modal.querySelector(STUDIO.productRow)).not.toBeNull();
    expect(nameScreen(modal)).toBeNull();
  });
});

describe('hashtag suggestion list (captured HTML)', () => {
  it('reads the topics only, not the post counts', () => {
    document.body.innerHTML = fixture('studio-hashtag-fixture.html');
    expect(hashtagSuggestions().map((s) => s.topic)).toEqual(['#gym', '#gymhumor', '#gymbro']);
  });

  it('chooses the exact hashtag, not the one TikTok marked (focused / aria-selected)', () => {
    document.body.innerHTML = fixture('studio-hashtag-fixture.html');
    const chosen = suggestionToChoose('#gym');
    expect(chosen?.classList.contains('focused')).toBe(false);
    expect(chosen?.querySelector(STUDIO.hashtagTopic)?.textContent).toBe('#gym');
  });

  it('takes the same word with ≤ 2 more letters, never just any suggestion', () => {
    document.body.innerHTML = fixture('studio-hashtag-fixture.html');
    expect(suggestionToChoose('#gymbr')?.querySelector(STUDIO.hashtagTopic)?.textContent).toBe('#gymbro');
    expect(suggestionToChoose('#fitness')).toBeNull();
    expect(suggestionToChoose('#gymbros')).toBeNull();
  });

  it('no list = nothing to choose', () => {
    document.body.innerHTML = '';
    expect(hashtagSuggestions()).toEqual([]);
    expect(suggestionToChoose('#gym')).toBeNull();
  });
});

describe('photos in the form (captured HTML)', () => {
  it('counts the stored photos and finds every photo’s delete button', async () => {
    const { allPhotosStored, photoState } = await import('../src/studio/steps');
    document.body.innerHTML = fixture('studio-fixture.html');
    expect(photoState()).toEqual({ count: 2, stored: 2, unknown: 0, failed: 0, firstMissing: 0, failedShown: false });
    expect(allPhotosStored(2)).toBe(true);
    // Exactly Ellie's number: one too few or too many is never "complete".
    expect(allPhotosStored(3)).toBe(false);
    expect(allPhotosStored(1)).toBe(false);
    expect(document.querySelectorAll(`${STUDIO.photoItem} ${STUDIO.photoDelete}`)).toHaveLength(2);
  });

  it('a photo without TikTok’s stored marker is missing (a half carousel is never complete)', async () => {
    const { allPhotosStored, photoState } = await import('../src/studio/steps');
    document.body.innerHTML = fixture('studio-fixture.html');
    document.querySelectorAll(STUDIO.photoItem)[1]!.setAttribute('data-id', 'blob:https://www.tiktok.com/abc');
    expect(photoState()).toMatchObject({ count: 2, stored: 1, unknown: 1, firstMissing: 2 });
    expect(allPhotosStored(2)).toBe(false);
  });

  // A FRESH upload (captured 2026-12-09): data-id stays "file_…"; page-bridge.ts copies TikTok's
  // React state onto the item.
  function freshItems(states: Array<[string, string] | null>): void {
    document.body.innerHTML = states
      .map((state, i) => {
        const attrs = state ? ` ${STUDIO.photoStatusAttr}="${state[0]}" ${STUDIO.photoUriAttr}="${state[1]}"` : '';
        return `<div class="photoItem-UG1zR_" data-id="file_1796824734595_${i}"${attrs}></div>`;
      })
      .join('');
  }

  it('a fresh upload counts as stored by TikTok’s own state, not by data-id', async () => {
    const { allPhotosStored, photoState } = await import('../src/studio/steps');
    freshItems([['success', 'tos-no1a-i-photomode-no/1019ec2d'], ['success', 'tos-no1a-i-photomode-no/2a2b']]);
    expect(photoState()).toMatchObject({ count: 2, stored: 2, unknown: 0, failed: 0 });
    expect(allPhotosStored(2)).toBe(true);
  });

  it('still uploading or failed is never stored, not even when unknown photos are accepted', async () => {
    const { allPhotosStored, photoState } = await import('../src/studio/steps');
    freshItems([['success', 'tos-a'], ['uploading', '']]);
    expect(photoState()).toMatchObject({ stored: 1, unknown: 0, failed: 0, firstMissing: 2 });
    expect(allPhotosStored(2, document, true)).toBe(false);
    freshItems([['success', 'tos-a'], ['fail', '']]);
    expect(photoState()).toMatchObject({ stored: 1, failed: 1, failedShown: true });
    expect(allPhotosStored(2, document, true)).toBe(false);
  });

  it('without readable state (no bridge) the photos only count when the caller accepts unknown ones', async () => {
    const { allPhotosStored, photoState } = await import('../src/studio/steps');
    freshItems([null, null, null]);
    expect(photoState()).toMatchObject({ count: 3, stored: 0, unknown: 3 });
    expect(allPhotosStored(3)).toBe(false);
    expect(allPhotosStored(3, document, true)).toBe(true);
    // The number must still be exact.
    expect(allPhotosStored(2, document, true)).toBe(false);
  });
});

describe('ready for an action', () => {
  it('TikTok’s idle buttons (loading-false) are ready; disabled, busy or loading ones are not', async () => {
    const { ready } = await import('../src/studio/dom');
    document.body.innerHTML = `
      <button id="idle"><div class="Button__content Button__content--loading-false">Volgende</div></button>
      <button id="loading"><div class="Button__content Button__content--loading-true">Volgende</div></button>
      <button id="disabled" disabled>Volgende</button>
      <button id="aria" aria-disabled="true">Volgende</button>
      <div aria-busy="true"><button id="busy">Volgende</button></div>
      <button id="spinner"><span class="TUXSpinner"></span></button>`;
    const byId = (id: string) => document.getElementById(id);
    expect(ready(byId('idle'))).toBe(true);
    for (const id of ['loading', 'disabled', 'aria', 'busy', 'spinner']) expect(ready(byId(id)), id).toBe(false);
    expect(ready(null)).toBe(false);
  });
});

describe('settle', () => {
  it('waits until the page stops changing, at most the maximum', async () => {
    const { settle } = await import('../src/studio/dom');
    document.body.innerHTML = '<div id="x"></div>';
    const x = document.getElementById('x')!;
    let changes = 0;
    const timer = setInterval(() => {
      if (++changes <= 3) x.textContent = String(changes);
    }, 100);
    const waited = await settle(200, 2_000);
    clearInterval(timer);
    expect(changes).toBeGreaterThanOrEqual(3);
    expect(waited).toBeGreaterThanOrEqual(450);
    expect(waited).toBeLessThan(1_500);
    // A page that never goes quiet: the maximum.
    const busy = setInterval(() => (x.textContent = String(Math.random())), 50);
    const capped = await settle(200, 600);
    clearInterval(busy);
    expect(capped).toBeGreaterThanOrEqual(590);
    expect(capped).toBeLessThan(1_000);
  });
});
