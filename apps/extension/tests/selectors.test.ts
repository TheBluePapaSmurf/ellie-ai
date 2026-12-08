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

  it('finds the empty Sound field by its label, and its "Add sound" button', () => {
    const field = Array.from(document.querySelectorAll(STUDIO.formItem)).find((item) =>
      (STUDIO.soundLabels as readonly string[]).includes(item.querySelector(STUDIO.formItemLabel)?.textContent?.trim() ?? ''),
    );
    expect(field?.querySelector(STUDIO.soundAddButton)?.textContent?.trim()).toBe('Geluid toevoegen');
    expect(field?.querySelector(STUDIO.soundChosenTitle)).toBeNull();
  });
});

/** The captured sound picker (tests/studio-music-fixture.html). */
describe('TikTok Studio sound picker selectors', () => {
  beforeAll(() => {
    document.body.innerHTML = readFileSync(path.join(import.meta.dirname, 'studio-music-fixture.html'), 'utf8');
  });

  it.each(['musicPicker', 'musicPickerClose', 'musicSearch', 'musicForYouTab', 'musicForYouPanel', 'musicRow', 'musicRowTitle', 'musicUseButton'] as const)('%s', (key) => {
    expect(document.querySelector(STUDIO[key])).not.toBeNull();
  });

  it('reads each "For you" row’s music id and title, with its own "Use" button', () => {
    const rows = Array.from(document.querySelectorAll(`${STUDIO.musicForYouPanel} ${STUDIO.musicRow}`));
    expect(rows.map((r) => [r.getAttribute('data-item-id'), r.querySelector(STUDIO.musicRowTitle)?.textContent])).toEqual([
      ['7341063556408936449', 'Out of Body'],
      ['6618871733141113604', 'Sunrise'],
      ['7687709135512537889', 'original sound - f.6zoooz'],
    ]);
    expect(rows.every((r) => r.querySelector(STUDIO.musicUseButton)?.textContent?.trim() === 'Use')).toBe(true);
    expect(document.querySelector(STUDIO.musicSearch)?.getAttribute('placeholder')).toBe('Geluiden zoeken');
  });

  it('finds search results and the chosen state', () => {
    const results = document.querySelector<HTMLTemplateElement>('#search-results')!.content;
    expect(results.querySelector(STUDIO.musicSearchResults)?.querySelector(`${STUDIO.musicRow}[data-item-id="6877432067781560322"] ${STUDIO.musicUseButton}`)).not.toBeNull();
    const chosen = document.querySelector<HTMLTemplateElement>('#sound-chosen')!.content;
    expect(chosen.querySelector(STUDIO.soundChosenTitle)?.textContent).toBe('Baby Face');
    expect(chosen.querySelector(STUDIO.soundAddButton)).toBeNull();
  });
});
