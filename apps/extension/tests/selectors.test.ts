// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { STUDIO } from '../src/studio/selectors';

/** The selectors still match the captured TikTok Studio form (re-capture it when TikTok changes the page). */
describe('TikTok Studio selectors', () => {
  beforeAll(() => {
    document.body.innerHTML = readFileSync(path.join(import.meta.dirname, 'studio-fixture.html'), 'utf8');
  });

  it.each([
    'form',
    'description',
    'photoItem',
    'aiContentSwitch',
    'aiContentSwitchClick',
    'addLinkButton',
    'scheduleRadio',
    'pickers',
    'datePrev',
    'dateNext',
    'dateTitleMonth',
    'modal',
    'modalPrimary',
    'modalSecondary',
    'productSearch',
    'productRow',
  ] as const)('%s', (key) => {
    expect(document.querySelector(STUDIO[key])).not.toBeNull();
  });

  it('finds the final Schedule button, the pickers and the uploaded photos without relying on words', () => {
    expect(document.querySelector(STUDIO.footerPrimary)?.textContent?.trim()).toBe('Schedule');
    const pickers = document.querySelectorAll(STUDIO.pickers);
    expect(pickers).toHaveLength(2);
    expect(pickers[1]?.querySelector(STUDIO.pickerValue)?.textContent).toBe('01:05');
    const photos = Array.from(document.querySelectorAll(STUDIO.photoItem));
    expect(photos).toHaveLength(2);
    expect(photos.every((p) => p.getAttribute('data-id')?.includes(STUDIO.uploadedMarker))).toBe(true);
  });

  it('finds "Save draft" among the footer buttons, and never "Discard"', () => {
    const labels = Array.from(document.querySelectorAll(STUDIO.footerNeutral)).map((b) => (b.textContent ?? '').trim());
    expect(labels).toEqual(['Save draft', 'Discard']);
    const isDraft = (label: string) => STUDIO.draftWords.some((word) => label.toLowerCase().includes(word));
    expect(labels.filter(isDraft)).toEqual(['Save draft']);
    expect(['Opslaan als concept', 'Concept opslaan'].every(isDraft)).toBe(true);
  });
});
