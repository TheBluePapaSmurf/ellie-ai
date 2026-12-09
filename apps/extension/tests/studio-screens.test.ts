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
