// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isCommercialTrack, parsePlaylist, parsePlaylists, parseRecommended, shuffled } from '../src/studio/music-source';
import { STUDIO } from '../src/studio/selectors';
import { chooseMusic } from '../src/studio/steps';

const here = import.meta.dirname;
const json = JSON.parse(readFileSync(path.join(here, 'music-fixture.json'), 'utf8')) as Record<'recommend' | 'playlists' | 'playlist', unknown>;
const formHtml = readFileSync(path.join(here, 'studio-fixture.html'), 'utf8');
const pickerHtml = readFileSync(path.join(here, 'studio-music-fixture.html'), 'utf8');
const RECOMMEND_URL = 'https://www.tiktok.com/aweme/v1/music/recommend/by/video/?zip_uri=x&creation_id=y&count=20&cursor=0&content_type=multi_photo&aid=1988';

describe('which sounds may be used (TikTok’s own data)', () => {
  it('takes only royalty-free library tracks, never an original sound or a track with only other commerce flags', () => {
    const recommended = parseRecommended(json.recommend);
    expect(recommended).toEqual({
      ok: true,
      tracks: [
        { id: '6618871733141113604', title: 'Sunrise', author: 'Official Sound Studio' },
        { id: '6488563407314324237', title: "Let's go", author: 'Official Sound Studio' },
      ],
    });
    // "MAFIA" has every strict commerce flag but isn't in the royalty-free library: not taken.
    expect(isCommercialTrack({ is_commerce_music: true, is_commerce_music_strict: true, has_commerce_right_strict: true, is_pgc: true })).toBe(false);
    expect(isCommercialTrack({ is_unlimited_music: true, is_commerce_music: true, is_original_sound: true })).toBe(false);
    expect(isCommercialTrack({ is_unlimited_music: 'true', is_commerce_music: true })).toBe(false);
    expect(isCommercialTrack(null)).toBe(false);
  });

  it('reads the royalty-free top list (Trending playlist, first 50)', () => {
    expect(parsePlaylists(json.playlists)).toBe('7413307540370492177');
    expect(parsePlaylists({ status_code: 0, data: { data: [{ unlimited_playlist_id: '1', unlimited_playlist_name: 'Chill' }, { unlimited_playlist_id: '2', unlimited_playlist_name: 'Trending' }] } })).toBe('2');
    expect(parsePlaylists({ status_code: 8 })).toBeNull();
    const top = parsePlaylist(json.playlist);
    expect(top.ok && top.tracks.map((t) => t.title)).toEqual(['Baby Face', 'Countdown', 'Fire']);
    const many = { status_code: 0, data: { playlist_music_list: Array.from({ length: 80 }, (_, i) => ({ id_str: String(10_000 + i), title: `T${i}`, is_unlimited_music: true, is_commerce_music: true })) } };
    const fifty = parsePlaylist(many);
    expect(fifty.ok && fifty.tracks).toHaveLength(50);
    expect(parseRecommended({ status_code: 2483 })).toEqual({ ok: false, error: expect.any(String) });
  });

  it('shuffles without losing tracks', () => {
    expect(shuffled([1, 2, 3, 4], () => 0).sort()).toEqual([1, 2, 3, 4]);
  });
});

/**
 * The music step against the captured picker: a small stand-in for TikTok's React page opens the
 * picker on "Add sound", shows search results on Enter and, on "Use", closes the picker and shows
 * the chosen track in the Sound field.
 */
describe('choosing a sound in the captured picker', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let searched: string[];
  let page: AbortController;

  beforeEach(() => {
    // jsdom has no PointerEvent and refuses vitest's `window` as an event's view: drop the view.
    const BaseMouseEvent = MouseEvent;
    class TestMouseEvent extends BaseMouseEvent {
      constructor(type: string, init: MouseEventInit = {}) {
        super(type, { ...init, view: null });
      }
    }
    vi.stubGlobal('MouseEvent', TestMouseEvent);
    vi.stubGlobal('PointerEvent', TestMouseEvent);
    document.body.innerHTML = formHtml;
    searched = [];
    page = new AbortController();
    const templates = document.createElement('div');
    templates.innerHTML = pickerHtml;
    const picker = templates.querySelector('.TUXModal')!;
    const results = templates.querySelector<HTMLTemplateElement>('#search-results')!;
    const chosen = templates.querySelector<HTMLTemplateElement>('#sound-chosen')!;
    const field = () => Array.from(document.querySelectorAll(STUDIO.formItem)).find((f) => f.querySelector(STUDIO.formItemLabel)?.textContent === 'Geluid')!;

    document.addEventListener('click', (event) => {
      const target = event.target as Element;
      if (target.closest(STUDIO.soundAddButton) && field().contains(target)) document.body.append(picker.cloneNode(true));
      const use = target.closest(STUDIO.musicUseButton);
      if (use) {
        const title = use.closest(STUDIO.musicRow)!.querySelector(STUDIO.musicRowTitle)!.textContent!;
        use.closest('.TUXModal')!.remove();
        const done = (chosen.content.cloneNode(true) as DocumentFragment).firstElementChild!;
        done.querySelector(STUDIO.soundChosenTitle)!.textContent = title;
        field().replaceWith(done);
      }
      if (target.closest(STUDIO.musicPickerClose)) target.closest('.TUXModal')?.remove();
    }, { signal: page.signal });
    document.addEventListener('keydown', (event) => {
      const input = event.target as HTMLInputElement;
      if (event.key !== 'Enter' || !input.matches(STUDIO.musicSearch)) return;
      searched.push(input.value);
      const content = input.closest(STUDIO.musicPicker)!.querySelector('.MusicPanelContainer__content')!;
      content.replaceChildren(results.content.cloneNode(true));
    }, { signal: page.signal });

    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ name: RECOMMEND_URL } as PerformanceEntry]);
    fetchMock = vi.fn(async (url: string) => {
      const body = url.includes('/recommend/') ? json.recommend : url.includes('/playlist/list/') ? json.playlists : url.includes('/playlist/detail/') ? json.playlist : null;
      return { ok: body !== null, status: body ? 200 : 404, json: async () => body } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    page.abort();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const chosenTitle = () => document.querySelector(STUDIO.soundChosenTitle)?.textContent;

  it('picks a royalty-free track from "For you" (by id, without searching when it is shown there)', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999); // keeps TikTok's order: Sunrise first
    const outcome = await chooseMusic('recommended');
    expect(outcome).toEqual({ track: { id: '6618871733141113604', title: 'Sunrise', author: 'Official Sound Studio' }, problem: null });
    expect(chosenTitle()).toBe('Sunrise');
    expect(searched).toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith(RECOMMEND_URL, expect.objectContaining({ credentials: 'include' }));
    expect(document.querySelector(STUDIO.musicPicker)).toBeNull();
  }, 20_000);

  it('falls back to the royalty-free top 50 (via the search box) when no recommended sound is royalty-free', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const body = url.includes('/recommend/') ? { status_code: 0, music_list: [] } : url.includes('/playlist/list/') ? json.playlists : json.playlist;
      return { ok: true, status: 200, json: async () => body } as Response;
    });
    vi.spyOn(Math, 'random').mockReturnValue(0.999); // Baby Face first
    const outcome = await chooseMusic('recommended');
    expect(outcome.track?.title).toBe('Baby Face');
    expect(searched).toEqual(['Baby Face Official Sound Studio']);
    expect(chosenTitle()).toBe('Baby Face');
    const detail = fetchMock.mock.calls.find(([url]) => String(url).includes('/playlist/detail/'));
    expect(JSON.parse(String(detail?.[1]?.body))).toEqual({ page_num: 1, page_size: 50, unlimited_playlist_id: '7413307540370492177' });
  }, 20_000);

  it('with source "library" never looks at the recommended sounds', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    const outcome = await chooseMusic('library');
    expect(outcome.track?.id).toBe('6877432067781560322');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/recommend/'))).toBe(false);
  }, 20_000);

  it('goes on without sound, closes the picker and says why, when nothing usable can be selected', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const body = url.includes('/recommend/') ? { status_code: 0, music_list: [] } : url.includes('/playlist/list/') ? json.playlists : { status_code: 0, data: { playlist_music_list: [] } };
      return { ok: true, status: 200, json: async () => body } as Response;
    });
    const outcome = await chooseMusic('recommended');
    expect(outcome.track).toBeNull();
    expect(outcome.problem).toMatch(/No sound added: none of TikTok’s recommended sounds is royalty-free.*top list had no usable sounds/);
    expect(document.querySelector(STUDIO.musicPicker)).toBeNull();
    expect(chosenTitle()).toBeUndefined();
  }, 20_000);

  it('says so when the Sound field is missing', async () => {
    document.body.innerHTML = '<main></main>';
    expect(await chooseMusic('recommended')).toEqual({ track: null, problem: 'The “Sound” field wasn’t found' });
  });
});
