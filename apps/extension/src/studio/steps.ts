import { postCaption, postHashtags, type PostTaskDto } from '@ellie/mod-post-scheduler/contracts/extension';
import type { FinalClick, ProgressPhase, ScheduleRequest, StepResult, TaskImage } from '../messages';
import { descriptionComplete, missingFromDescription } from './description';
import { hashtagList, suggestionToChoose } from './hashtag-list';
import { cleanLinkName } from './link-name';
import { nameScreen } from './name-screen';
import { StepError, byText, click, editorText, fileFromBase64, pasteAtEnd, pasteText, pressKey, ready, resetWaits, setInputValue, settled, topModal, waitFor, waitReady } from './dom';
import { dateLabelMatches, dayCellIndex, localSlot, monthSteps, parseCalendarTitle, type LocalSlot } from './schedule-time';
import { LIBRARY_PLAYLISTS_URL, LIBRARY_PLAYLIST_URL, RECOMMEND_PATH, parsePlaylist, parsePlaylists, parseRecommended, playlistRequest, searchQuery, shuffled, trackLabel, type Track, type TrackList } from './music-source';
import { isFailedStatus } from './photo-asset';
import { STUDIO } from './selectors';

/** How long to wait for TikTok's suggestion list after a typed hashtag. */
export const HASHTAG_LIST_WAIT_MS = 4_000;

/** Fixed time TikTok gets per photo to store it, before the form is filled in. */
export const UPLOAD_WAIT_PER_IMAGE_MS = 30_000;
/** After that, at most this long for TikTok's "photo stored" marker (a background tab may never show it). */
export const UPLOAD_MARKER_MAX_MS = 60_000;
/**
 * Only when TikTok's photo state can't be read at all (page-bridge.ts found no React data, e.g. after a
 * TikTok update): the photos count as stored once the number is right and this long per photo passed
 * (how 0.4.0 worked). A photo TikTok reports as failed or still uploading never counts.
 */
export const UNKNOWN_SETTLE_PER_IMAGE_MS = 10_000;
/** Upload attempts in all: the first, then at most 2 fresh uploads (one photo at a time). */
export const UPLOAD_ATTEMPTS = 3;
/** The last check before the final click waits this long for photos TikTok is still storing. */
const FINAL_PHOTO_CHECK_MS = 30_000;
/** Times the description is written again when TikTok lost (part of) it. */
const DESCRIPTION_ATTEMPTS = 3;

/** Called right before the final Schedule / Save draft click (the service worker keeps it). */
export type AnnounceFinalClick = (click: FinalClick) => Promise<void>;

/**
 * Fills in one photo post in TikTok Studio and schedules it. Every step waits for its element and
 * fails with its own name, so a changed page says exactly where it broke. Never clicks "Post".
 */
export interface PostOptions {
  testMode: boolean;
  asDraft: boolean;
  music?: MusicChoice;
  announce?: AnnounceFinalClick;
  /** Where the post is (for the popup); never fails the post. */
  onProgress?: (phase: ProgressPhase, uploadAttempt?: number) => void;
}

export async function schedulePost(task: PostTaskDto, images: TaskImage[], options: PostOptions): Promise<StepResult> {
  const { testMode, asDraft, music = 'off', announce = async () => undefined } = options;
  const progress = (phase: ProgressPhase, uploadAttempt?: number) => {
    try {
      options.onProgress?.(phase, uploadAttempt);
    } catch {
      // Progress is only shown; it never stops a post.
    }
  };
  const caption = postCaption(task.caption);
  const hashtags = postHashtags(task.hashtags);
  const waitLog = resetWaits();
  let uploadAttempts = 0;
  try {
    await ensureLoggedIn();
    await upload(images, {
      onAttempt: (attempt) => {
        uploadAttempts = attempt;
        progress('upload', attempt);
      },
    });
    progress('description');
    await step(() => ensureDescription(caption, hashtags));
    await step(markAiGenerated);
    if (music !== 'off') progress('music');
    const sound: MusicOutcome = music === 'off' ? { track: null, problem: null } : await step(() => chooseMusic(music));
    progress('product');
    const link: LinkOutcome = task.tiktokProductId
      ? await step(() => linkProduct(task.tiktokProductId!, task.productName))
      : { linked: false, problem: 'This product has no TikTok product id in Ellie (product page → TikTok Shop link)' };
    progress('time');
    await step(() => setSchedule(localSlot(task.scheduledAt)));
    // Draft mode saves every post as a draft (planned time already set) for the seller to check.
    // Without its product link a post is always a draft (the seller adds the link and schedules it).
    const savedAs = asDraft || !link.linked ? 'draft' : 'scheduled';
    const musicResult = { music: sound.track ? trackLabel(sound.track) : null, musicProblem: sound.problem };
    // Right before the click: the photos (exactly Ellie's number, all stored by TikTok) and the
    // description are checked once more (TikTok may have redrawn the form and lost something),
    // then the service worker hears that the post is about to be saved.
    let description: string | undefined;
    const prepare = async () => {
      progress('saving');
      await ensurePhotos(images.length);
      await ensureDescription(caption, hashtags);
      // What the field holds now goes to Ellie with the result: proof of what was saved.
      description = shownDescription();
    };
    if (testMode) {
      await step(prepare);
      return { outcome: 'tested', productLinked: link.linked, linkProblem: link.problem, savedAs, ...musicResult, uploadAttempts, waits: waitLog.summary() };
    }
    const finalClick = (): FinalClick => ({ productLinked: link.linked, linkProblem: link.problem, savedAs, ...musicResult, uploadAttempts, waits: waitLog.summary(), description });
    const final: FinalStep = { prepare, announce: () => announce(finalClick()) };
    await step(() => (savedAs === 'scheduled' ? confirmSchedule(final) : saveDraft(final)));
    return { outcome: 'scheduled', productLinked: link.linked, linkProblem: link.problem, savedAs, ...musicResult, uploadAttempts, waits: waitLog.summary(), description };
  } catch (error) {
    // The longest waits go along with the error: where the post got stuck, and for how long.
    const waited = waitLog.longest();
    const withWaits = (message: string) => (waited ? `${message} [longest waits: ${waited}]` : message);
    if (error instanceof StepError) return { outcome: error.blocked ? 'blocked' : 'failed', step: error.step, error: withWaits(error.message), uploadAttempts, waits: waitLog.summary() };
    return { outcome: 'failed', step: 'unexpected', error: withWaits(String(error instanceof Error ? error.message : error)), uploadAttempts, waits: waitLog.summary() };
  }
}

/** TikTok replaced the form with its error page ("Something went wrong" / "Er is iets misgegaan"). */
function studioCrashed(): boolean {
  return !document.querySelector(STUDIO.form) && !document.querySelector(STUDIO.fileInput);
}

/** Runs a form step and turns a crashed page into its own error (the service worker retries once). */
async function step<T>(run: () => Promise<T>): Promise<T> {
  if (studioCrashed()) throw new StepError('studio-crashed', 'TikTok Studio showed “Something went wrong”');
  try {
    return await run();
  } catch (error) {
    if (studioCrashed()) throw new StepError('studio-crashed', 'TikTok Studio showed “Something went wrong”');
    throw error;
  }
}

async function ensureLoggedIn(): Promise<void> {
  if (STUDIO.loginHints.some((hint) => location.href.includes(hint))) {
    throw new StepError('login', 'Not logged in to TikTok in this browser. Log in once, then click “Check now”.', true);
  }
  await waitFor(
    () => document.querySelector(STUDIO.fileInput) ?? byText(document, STUDIO.photosTab, STUDIO.photosTabTexts),
    'login',
    'TikTok Studio didn’t open (logged out of TikTok?)',
    30_000,
  ).catch(() => {
    throw new StepError('login', 'TikTok Studio didn’t open. Log in to TikTok in this browser.', true);
  });
}

export interface UploadOptions {
  /** Called when an attempt starts (1-based), for the popup's progress line. */
  onAttempt?: (attempt: number) => void;
}

/**
 * Puts the post's photos in the form and makes sure TikTok STORED every one of them; a post is
 * never saved with fewer photos than Ellie has (a half carousel). The first attempt sends all
 * photos at once; when a photo isn't stored in time, every photo is removed and
 * uploaded again one at a time, at most UPLOAD_ATTEMPTS attempts in all. Returns the attempts used;
 * after the last one the post fails with the reason. A crashed Studio stays its own error.
 */
async function upload(images: TaskImage[], options: UploadOptions): Promise<number> {
  let problem = '';
  missingSince = null;
  formAddsPhotos = null;
  for (let attempt = 1; attempt <= UPLOAD_ATTEMPTS; attempt++) {
    options.onAttempt?.(attempt);
    if (attempt > 1) await removePhotos();
    let outcome = attempt > 1 && formAddsPhotos !== false ? await uploadOneByOne(images) : await uploadAll(images);
    if (outcome === NO_ADD_FIELD) {
      // TikTok's form has no upload field of its own (its "+" opens a file dialog, which the
      // extension never does): all photos go in again at once, from the upload page.
      formAddsPhotos = false;
      await removePhotos();
      outcome = await uploadAll(images);
    }
    if (!outcome) {
      await settled('upload');
      return attempt;
    }
    problem = outcome;
  }
  throw new StepError('upload', `${problem} (after ${UPLOAD_ATTEMPTS} upload attempts)`);
}

export interface PhotoState {
  count: number;
  /** TikTok reports these stored (`success` + a `tos-` uri, or a restored draft's `tos-` id). */
  stored: number;
  /** No state readable at all (page-bridge.ts saw no React data for them). */
  unknown: number;
  /** TikTok reports these as failed. */
  failed: number;
  /** The first photo that isn't stored (1-based, 0 = none). */
  firstMissing: number;
  failedShown: boolean;
}

/** One photo item: stored, failed, still busy (TikTok reports a state) or unknown (no state). */
function itemState(item: Element): 'stored' | 'failed' | 'busy' | 'unknown' {
  if ((item.getAttribute('data-id') ?? '').includes(STUDIO.uploadedMarker)) return 'stored';
  const status = item.getAttribute(STUDIO.photoStatusAttr);
  if (status === null) return 'unknown';
  if (status === STUDIO.photoStoredStatus && (item.getAttribute(STUDIO.photoUriAttr) ?? '').includes(STUDIO.uploadedMarker)) return 'stored';
  return isFailedStatus(status) ? 'failed' : 'busy';
}

/** The photos in the form and what TikTok reports for them. */
export function photoState(root: ParentNode = document): PhotoState {
  const items = Array.from(root.querySelectorAll(STUDIO.photoItem));
  const states = items.map(itemState);
  const count = (state: string) => states.filter((s) => s === state).length;
  return {
    count: items.length,
    stored: count('stored'),
    unknown: count('unknown'),
    failed: count('failed'),
    firstMissing: states.findIndex((s) => s !== 'stored') + 1,
    failedShown: count('failed') > 0 || items.some((item, i) => states[i] !== 'stored' && item.querySelector(STUDIO.photoFailed) !== null),
  };
}

/**
 * Exactly `expected` photos, all stored by TikTok. `acceptUnknown`: photos whose state can't be read
 * count as stored too (only after UNKNOWN_SETTLE_PER_IMAGE_MS per photo; never failed or busy ones).
 */
export function allPhotosStored(expected: number, root: ParentNode = document, acceptUnknown = false): boolean {
  const state = photoState(root);
  return state.count === expected && state.stored + (acceptUnknown ? state.unknown : 0) === expected;
}

/** Why the photos aren't complete, in one line (for the log and Ellie). */
function photoProblem(expected: number): string {
  const state = photoState();
  if (state.count < expected) return `TikTok shows ${state.count} of the ${expected} photos`;
  if (state.count > expected) return `TikTok shows ${state.count} photos, Ellie has ${expected}`;
  const which = state.firstMissing > 0 ? `photo ${state.firstMissing} of ${expected}` : 'a photo';
  return `TikTok didn’t store ${which}${state.failedShown ? ' (TikTok shows an upload error)' : ''}`;
}

/**
 * While photos go in, TikTok shows a loading screen with neither the upload field nor the form for a
 * few seconds (the upload page is replaced by the form). That is not a crash: only a page that stays
 * without both for CRASH_GRACE_MS counts as TikTok's error page.
 */
export const CRASH_GRACE_MS = 15_000;
let missingSince: number | null = null;
/** Whether the form has an upload field that ADDS a photo (null = not seen yet on this page). */
let formAddsPhotos: boolean | null = null;
/** uploadOneByOne's answer when the form has no upload field to add the next photo with. */
const NO_ADD_FIELD = 'no-add-field';

function crashCheck(): void {
  if (!studioCrashed()) {
    missingSince = null;
    return;
  }
  const now = Date.now();
  missingSince ??= now;
  if (now - missingSince >= CRASH_GRACE_MS) {
    missingSince = null;
    throw new StepError('studio-crashed', 'TikTok Studio showed “Something went wrong” while uploading');
  }
}

/**
 * The upload page's field (also after every photo was removed: TikTok then shows the upload page
 * again, or its Photos tab brings it back). Never clicks a file dialog open.
 */
async function photoInput(): Promise<HTMLInputElement | null> {
  if (!document.querySelector(STUDIO.fileInput)) {
    const tab = byText(document, STUDIO.photosTab, STUDIO.photosTabTexts);
    if (tab) {
      click(tab);
      await settled('upload');
    }
  }
  return waitFor(() => document.querySelector<HTMLInputElement>(STUDIO.addPhotosInput), 'upload', '', 20_000).catch(() => null);
}

/** The form's own upload field (adds a photo), if TikTok has one in the page. */
async function formPhotoInput(): Promise<HTMLInputElement | null> {
  return waitFor(() => document.querySelector<HTMLInputElement>(STUDIO.addPhotosInput), 'upload', '', 5_000).catch(() => null);
}

/** How long TikTok gets to react to files in its upload field before they are offered again. */
export const FILES_TAKEN_MS = 5_000;
/** Times the same files are offered when TikTok doesn't react (its handler wasn't attached yet). */
const FILE_OFFERS = 3;

/**
 * Puts files into TikTok's upload field and makes sure TikTok TOOK them: the field must be settled
 * first (TikTok attaches its handler a moment after the field appears; files put in before that are
 * silently lost), and afterwards the page must react (the field is replaced by the loading screen /
 * form, or the form shows more photos). No reaction = offered again, at most FILE_OFFERS times.
 */
async function offerFiles(find: () => Promise<HTMLInputElement | null>, images: readonly TaskImage[]): Promise<boolean> {
  const before = photoState().count;
  for (let offer = 0; offer < FILE_OFFERS; offer++) {
    const input = await find();
    if (!input) return false;
    await settled('upload');
    if (!input.isConnected) continue;
    putFiles(input, images);
    await settled('upload');
    const taken = await waitFor(() => !input.isConnected || photoState().count > before, 'upload', '', FILES_TAKEN_MS).catch(() => false);
    if (taken) return true;
  }
  return false;
}

function putFiles(input: HTMLInputElement, images: readonly TaskImage[]): void {
  const files = new DataTransfer();
  for (const image of images) files.items.add(fileFromBase64(image.name, image.type, image.base64));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** All photos at once (the normal, fast way). Null = done; otherwise why not. */
async function uploadAll(images: TaskImage[]): Promise<string | null> {
  if (!(await photoInput())) return 'The photo upload field wasn’t found';
  if (!(await offerFiles(photoInput, images))) return 'TikTok didn’t take the photos from its upload field';
  // The form appears once TikTok has the photos, one item per photo.
  const shown = await waitFor(
    () => {
      crashCheck();
      return document.querySelector(STUDIO.form) && photoState().count >= images.length;
    },
    'upload',
    '',
    90_000,
  ).catch((error: unknown) => {
    if (error instanceof StepError && error.step === 'studio-crashed') throw error;
    return false;
  });
  if (!shown) return `TikTok didn’t accept the photos (${photoProblem(images.length)})`;
  // TikTok stores the photos after the form appears; filling in too early loses work (TikTok redraws
  // the form). A fixed wait per photo, then a while longer for the "stored" marker.
  // "Rustig uploaden" without one-at-a-time (no upload field in the form): TikTok gets longer per photo.
  // TikTok reports each photo's state (page-bridge.ts): usually stored within seconds. A photo TikTok
  // reports as failed ends the wait at once; a photo still uploading gets the full time.
  const stored = await storedWithin(images.length, UPLOAD_WAIT_PER_IMAGE_MS * images.length + UPLOAD_MARKER_MAX_MS, UNKNOWN_SETTLE_PER_IMAGE_MS * images.length);
  return stored ? null : photoProblem(images.length);
}

/**
 * One photo at a time (the retries): each one stored, and the page settled, before the next goes in.
 * Null = done; otherwise why not.
 */
async function uploadOneByOne(images: TaskImage[]): Promise<string | null> {
  for (const [i, image] of images.entries()) {
    const find = i === 0 ? photoInput : formPhotoInput;
    if (!(await find())) return i === 0 ? 'The photo upload field wasn’t found' : NO_ADD_FIELD;
    if (i > 0) formAddsPhotos = true;
    if (!(await offerFiles(find, [image]))) return `TikTok didn’t take photo ${i + 1} of ${images.length} from its upload field`;
    const added = await waitFor(
      () => {
        crashCheck();
        return document.querySelector(STUDIO.form) && photoState().count >= i + 1;
      },
      'upload',
      '',
      90_000,
    ).catch((error: unknown) => {
      if (error instanceof StepError && error.step === 'studio-crashed') throw error;
      return false;
    });
    if (!added) return `TikTok didn’t accept photo ${i + 1} of ${images.length}`;
    // The field must ADD a photo: one that replaced the previous ones would leave a half carousel.
    if (photoState().count !== i + 1) return `TikTok shows ${photoState().count} photos after adding photo ${i + 1} of ${images.length}`;
    if (!(await storedWithin(i + 1, UPLOAD_MARKER_MAX_MS + UPLOAD_WAIT_PER_IMAGE_MS, UNKNOWN_SETTLE_PER_IMAGE_MS))) {
      return `TikTok didn’t store photo ${i + 1} of ${images.length}${photoState().failedShown ? ' (TikTok shows an upload error)' : ''}`;
    }
    await settled('upload');
  }
  return allPhotosStored(images.length, document, true) ? null : photoProblem(images.length);
}

/**
 * Waits until exactly `count` photos are in the form and all stored. False at once when TikTok reports
 * a failed photo. Photos without readable state count as stored after `unknownSettleMs`.
 */
async function storedWithin(count: number, timeoutMs: number, unknownSettleMs = 0): Promise<boolean> {
  const acceptUnknownAt = Date.now() + unknownSettleMs;
  return waitFor(
    () => {
      crashCheck();
      if (photoState().failed > 0) throw new StepError('upload', 'TikTok reports a failed photo');
      return allPhotosStored(count, document, Date.now() >= acceptUnknownAt);
    },
    'upload',
    '',
    timeoutMs,
  ).then(
    () => true,
    (error: unknown) => {
      if (error instanceof StepError && error.step === 'studio-crashed') throw error;
      return false;
    },
  );
}

/** Removes every photo from the form (last first), so the next attempt starts clean and in order. */
async function removePhotos(): Promise<void> {
  for (let guard = 0; guard < 20; guard++) {
    crashCheck();
    const items = Array.from(document.querySelectorAll(STUDIO.photoItem));
    const last = items.at(-1);
    if (!last) return;
    const remove = last.querySelector(STUDIO.photoDelete);
    if (!remove) throw new StepError('upload', 'A photo that TikTok didn’t store couldn’t be removed (no delete button)');
    // A plain click only: pointer/mouse-down would reach TikTok's draggable photo row and may start a
    // drag that moves photos instead of removing one.
    (remove as HTMLElement).click();
    await settled('remove-photo');
    // TikTok may ask to confirm removing a photo; its primary button removes it (never posts).
    const confirm = topModal(STUDIO.modal)?.querySelector(STUDIO.modalPrimary);
    if (confirm) {
      click(confirm);
      await settled('remove-photo');
    }
    const gone = await waitFor(() => photoState().count < items.length, 'upload', '', 10_000).catch(() => false);
    if (!gone) throw new StepError('upload', 'A photo that TikTok didn’t store couldn’t be removed');
  }
  throw new StepError('upload', 'The photos couldn’t be removed for a new upload');
}

/**
 * Right before the final click: exactly Ellie's number of photos, all stored. Waits a little for a
 * late marker; otherwise the post fails here (before the click is announced, so it may be tried again).
 */
async function ensurePhotos(expected: number): Promise<void> {
  if (await storedWithin(expected, FINAL_PHOTO_CHECK_MS)) return;
  throw new StepError('photos', `Not saved: ${photoProblem(expected)}`);
}

/** The description field’s text as TikTok shows it now (≤ 4000 characters, TikTok’s own limit). */
function shownDescription(): string {
  const field = document.querySelector(STUDIO.description);
  return (field ? editorText(field) : '').slice(0, 4000);
}

function descriptionEditor(): Promise<HTMLElement> {
  return waitFor(() => document.querySelector<HTMLElement>(STUDIO.description), 'description', 'The description field wasn’t found');
}

/**
 * Makes sure the whole caption and every hashtag are in the description: writes it when it isn't
 * (also when TikTok redrew the form and wiped it), at most DESCRIPTION_ATTEMPTS times. A post is
 * never saved without its description: after that the post fails.
 */
async function ensureDescription(caption: string, hashtags: readonly string[]): Promise<void> {
  for (let attempt = 0; attempt < DESCRIPTION_ATTEMPTS; attempt++) {
    const editor = await descriptionEditor();
    if (descriptionComplete(editorText(editor), caption, hashtags)) return;
    await writeDescription(editor, caption, hashtags);
    await settled('description');
    if (descriptionComplete(editorText(await descriptionEditor()), caption, hashtags)) return;
  }
  const shown = document.querySelector(STUDIO.description);
  const field = shown ? editorText(shown) : '';
  const missing = missingFromDescription(field, caption, hashtags);
  throw new StepError('description', `The description stayed incomplete after ${DESCRIPTION_ATTEMPTS} tries (missing: ${missing.join(', ').slice(0, 120)}; field: “${field.replace(/\s+/g, ' ').slice(0, 160)}”)`);
}

/**
 * The caption first (replacing whatever is there), then each hashtag on its own with the cursor
 * right behind it: TikTok only looks up a hashtag while the cursor stands after it.
 */
async function writeDescription(editor: HTMLElement, caption: string, hashtags: readonly string[]): Promise<void> {
  await pasteText(editor, caption);
  await settled('description');
  for (const [i, tag] of hashtags.entries()) {
    const editor = await descriptionEditor();
    // A chosen suggestion already ends with a space.
    const separator = i === 0 ? '\n\n' : /\s$/.test(editorText(editor)) ? '' : ' ';
    await pasteAtEnd(editor, `${separator}${tag}`);
    await settled('hashtag');
    await chooseHashtagSuggestion(tag);
  }
}

/**
 * Picks TikTok's suggestion for the hashtag just typed (so it becomes a real hashtag), only when it
 * is that hashtag or the same word with ≤ 2 more letters (pickHashtag). No fitting suggestion =
 * the text stays as it is.
 */
async function chooseHashtagSuggestion(tag: string): Promise<void> {
  // The list (under <body>) may first still show the previous word: wait for a fitting row.
  const item = await waitFor(() => suggestionToChoose(tag), 'description', '', HASHTAG_LIST_WAIT_MS).catch(() => null);
  if (item) click(item);
  else if (hashtagList()) pressKey(await descriptionEditor(), 'Escape');
  await settled('hashtag');
  // The list lies over other fields: carry on only once it is closed.
  if (await waitFor(() => !hashtagList(), 'description', '', 2_000).catch(() => false)) return;
  // Still open (no fitting suggestion, Escape ignored): a space after the hashtag ends the lookup.
  await pasteAtEnd(await descriptionEditor(), ' ');
  await settled('hashtag');
  await waitFor(() => !hashtagList(), 'description', '', 2_000).catch(() => false);
}

/** TikTok's "AI-generated content" label (required for AI images). Best effort. */
async function markAiGenerated(): Promise<void> {
  const input = document.querySelector<HTMLInputElement>(STUDIO.aiContentSwitch);
  if (!input || input.checked) return;
  const toggle = document.querySelector(STUDIO.aiContentSwitchClick) ?? input;
  click(toggle);
  await settled('ai-label');
  // A first-time explanation may ask to confirm.
  const confirm = await waitReady(() => topModal(STUDIO.modal)?.querySelector(STUDIO.modalPrimary), 'ai-label', '', 1_000).catch(() => null);
  if (confirm) {
    click(confirm);
    await settled('ai-label');
  }
}

export type MusicChoice = ScheduleRequest['music'];

export interface MusicOutcome {
  track: Track | null;
  /** Why no sound was added (null when the music setting is off). */
  problem: string | null;
}

/**
 * Picks a sound in TikTok Studio's own sound picker: a random commercially usable track from the
 * "For you" list, otherwise (or with `library`) from the royalty-free library's top 50. A track is
 * only taken when TikTok's own data marks it as royalty-free for commercial use (music-source.ts).
 * Never fails the post: closes the picker and says why.
 */
export async function chooseMusic(choice: Exclude<MusicChoice, 'off'>): Promise<MusicOutcome> {
  const recommendUrls = watchRequests(RECOMMEND_PATH);
  const tried: string[] = [];
  try {
    const field = soundField();
    if (!field) throw new StepError('music', 'The “Sound” field wasn’t found');
    const add = field.querySelector(STUDIO.soundAddButton);
    if (!add) throw new StepError('music', 'The “Add sound” button wasn’t found (a sound is already set?)');
    click(add);
    await waitFor(() => document.querySelector(STUDIO.musicPicker), 'music', 'The sound picker didn’t open', 10_000);
    await settled('music');

    if (choice === 'recommended') {
      const recommended = await recommendedTracks(recommendUrls);
      if (!recommended.ok) tried.push(recommended.error);
      else if (recommended.tracks.length === 0) tried.push('none of TikTok’s recommended sounds is royalty-free for commercial use');
      else {
        const picked = await pickFirst(recommended.tracks);
        if (picked) return { track: picked, problem: null };
        tried.push('the recommended royalty-free sounds couldn’t be selected');
      }
    }
    const top = await libraryTracks();
    if (!top.ok) tried.push(top.error);
    else if (top.tracks.length === 0) tried.push('the royalty-free top list had no usable sounds');
    else {
      const picked = await pickFirst(top.tracks);
      if (picked) return { track: picked, problem: null };
      tried.push('no track of the royalty-free top list could be selected');
    }
    throw new StepError('music', `No sound added: ${tried.join('; ')}`);
  } catch (error) {
    await closeMusicPicker();
    await closeModals();
    return { track: null, problem: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
  } finally {
    recommendUrls.stop();
  }
}

/** The form item labelled "Sound" / "Geluid". */
function soundField(): HTMLElement | null {
  const labels = STUDIO.soundLabels as readonly string[];
  return (
    Array.from(document.querySelectorAll<HTMLElement>(STUDIO.formItem)).find((item) => {
      const label = item.querySelector(STUDIO.formItemLabel);
      return !!label && labels.includes((label.textContent ?? '').trim()) && !item.querySelector(STUDIO.formItem);
    }) ?? null
  );
}

/** The track's title as the Sound field shows it once chosen. */
function chosenSound(): string | null {
  return soundField()?.querySelector(STUDIO.soundChosenTitle)?.textContent?.trim() || null;
}

/**
 * Remembers the URLs the page loads that contain `path` (TikTok's own requests: their query holds
 * the upload's ids, so we can ask the same question). PerformanceObserver sees new requests even
 * when the page's resource-timing buffer is full.
 */
function watchRequests(path: string): { latest: () => string | null; stop: () => void } {
  let latest: string | null = null;
  const take = (name: string) => {
    if (name.includes(path)) latest = name;
  };
  for (const entry of performance.getEntriesByType?.('resource') ?? []) take(entry.name);
  let observer: PerformanceObserver | null = null;
  try {
    observer = new PerformanceObserver((list) => list.getEntries().forEach((entry) => take(entry.name)));
    observer.observe({ type: 'resource' });
  } catch {
    observer = null;
  }
  return { latest: () => latest, stop: () => observer?.disconnect() };
}

async function fetchJson(url: string, init: RequestInit = { credentials: 'include', headers: { accept: 'application/json' } }): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`TikTok answered ${response.status}`);
  return response.json();
}

/** The "For you" list, asked again with the URL the picker itself just used. */
async function recommendedTracks(urls: { latest: () => string | null }): Promise<TrackList> {
  const url = await waitFor(urls.latest, 'music', '', 10_000).catch(() => null);
  if (!url) return { ok: false, error: 'the recommended sounds didn’t load' };
  try {
    const list = parseRecommended(await fetchJson(url));
    return list.ok ? { ok: true, tracks: shuffled(list.tracks) } : list;
  } catch (error) {
    return { ok: false, error: `the recommended sounds didn’t load (${error instanceof Error ? error.message : String(error)})` };
  }
}

/** The royalty-free library's top 50 (its "Trending" playlist), in random order. */
async function libraryTracks(): Promise<TrackList> {
  try {
    const playlistId = parsePlaylists(await fetchJson(LIBRARY_PLAYLISTS_URL));
    if (!playlistId) return { ok: false, error: 'the royalty-free library’s playlists didn’t load' };
    const list = parsePlaylist(await fetchJson(LIBRARY_PLAYLIST_URL, playlistRequest(playlistId)));
    return list.ok ? { ok: true, tracks: shuffled(list.tracks) } : list;
  } catch (error) {
    return { ok: false, error: `the royalty-free library didn’t load (${error instanceof Error ? error.message : String(error)})` };
  }
}

/** Tries a few tracks in turn; the first one that ends up in the Sound field wins. */
async function pickFirst(tracks: Track[]): Promise<Track | null> {
  for (const track of tracks.slice(0, 3)) {
    if (await pickTrack(track)) return track;
    if (!document.querySelector(STUDIO.musicPicker)) return null;
  }
  return null;
}

/**
 * Selects exactly this track (by TikTok's music id, never by title alone): from the "For you" list
 * when it is shown there, otherwise via the picker's search box.
 */
async function pickTrack(track: Track): Promise<boolean> {
  const picker = document.querySelector<HTMLElement>(STUDIO.musicPicker);
  if (!picker) return false;
  const rowIn = (root: Element | null) => root?.querySelector<HTMLElement>(`${STUDIO.musicRow}[data-item-id="${track.id}"]`) ?? null;
  let row = rowIn(picker.querySelector(STUDIO.musicForYouPanel));
  if (!row) {
    const search = picker.querySelector<HTMLInputElement>(STUDIO.musicSearch);
    if (!search) return false;
    search.focus();
    setInputValue(search, searchQuery(track));
    pressKey(search, 'Enter');
    await settled('music');
    row = await waitFor(() => rowIn(picker.querySelector(STUDIO.musicSearchResults)), 'music', '', 8_000).catch(() => null);
  }
  const use = row ? await waitReady(() => row!.querySelector(STUDIO.musicUseButton), 'music', '', 5_000).catch(() => null) : null;
  if (!use) return false;
  click(use);
  await settled('music');
  // "Use" closes the picker and shows the track in the Sound field.
  // The row was found by id, so whatever title the field shows is this track.
  const chosen = await waitFor(() => !document.querySelector(STUDIO.musicPicker) && chosenSound(), 'music', '', 10_000).catch(() => null);
  return Boolean(chosen);
}

async function closeMusicPicker(): Promise<void> {
  const close = document.querySelector(STUDIO.musicPickerClose);
  if (!close) return;
  click(close);
  await settled('music');
}

export interface LinkOutcome {
  linked: boolean;
  /** Why the link wasn't added (shown in the log and stored with the post). */
  problem: string | null;
}

/** Add link → Products → this product. Never fails the post: closes the dialog and says why. */
async function linkProduct(productId: string, productName: string): Promise<LinkOutcome> {
  try {
    const add = await waitReady(() => document.querySelector(STUDIO.addLinkButton), 'product-link', 'No “Add link” button', 10_000);
    click(add);
    const typeModal = await waitFor(() => topModal(STUDIO.modal), 'product-link', 'The link dialog didn’t open', 10_000);
    await settled('product-link');
    const next = await waitReady(() => typeModal.querySelector(STUDIO.modalPrimary), 'product-link', 'No “Next” in the link dialog', 10_000);
    click(next);
    const search = await waitReady(() => topModal(STUDIO.modal)?.querySelector<HTMLInputElement>(STUDIO.productSearch), 'product-link', 'The product list didn’t open', 15_000);
    await settled('product-link');
    const row = await findProductRow(search, productId, productName);
    click(row.querySelector(STUDIO.productRadio) ?? row);
    await settled('product-link');
    click(await waitReady(() => topModal(STUDIO.modal)?.querySelector(STUDIO.modalPrimary), 'product-link', 'No “Next” after choosing the product'));
    await settled('product-link');
    // The last screen (product name) confirms with its primary button ("Add"). TikTok refuses names
    // with emoji or odd symbols, so the name is cleaned first (and once more strictly if refused).
    await nameAndAdd(productName);
    return { linked: true, problem: null };
  } catch (error) {
    await closeModals();
    return { linked: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Fills the product name on the link dialog's last screen and clicks "Add". Both tries start from
 * the ORIGINAL title (TikTok's prefilled name, else Ellie's): first cleanLinkName, then the strict
 * version. Refused twice = a StepError, so the post becomes a draft without product link.
 */
async function nameAndAdd(productName: string): Promise<void> {
  const modal = () => topModal(STUDIO.modal);
  const screen = await waitFor(() => nameScreen(modal()), 'product-link', '', 5_000).catch(() => null);
  if (!screen) {
    // No name field (TikTok fills it itself): just confirm, but never on the product list itself.
    if (modal()?.querySelector(STUDIO.productRow)) throw new StepError('product-link', 'The product-name screen didn’t open');
    click(await waitReady(() => modal()?.querySelector(STUDIO.modalPrimary), 'product-link', 'No “Add” for the product name', 10_000));
    await waitFor(() => !modal(), 'product-link', 'The product dialog didn’t close', 10_000);
    return;
  }
  // The shop title (TikTok's prefilled value may be cut off mid-word at 30 characters).
  const original = productName.trim() || screen.input.value.trim();
  const maxLength = screen.input.maxLength > 0 ? screen.input.maxLength : undefined;
  const tried: string[] = [];
  for (const strict of [false, true]) {
    const name = cleanLinkName(original, { strict, maxLength });
    if (tried.some((t) => t.startsWith(`“${name}”`))) continue;
    const current = nameScreen(modal()) ?? screen;
    current.input.focus();
    setInputValue(current.input, name);
    // TikTok checks the name while it is typed (debounced, maybe a request). "Add" stays ACTIVE for a
    // refused name, so only the field's error marks tell (name-screen.ts): wait for the page to go
    // quiet a little longer than usual before reading them.
    await settled('product-name', 800);
    const before = current.refused();
    if (before) {
      tried.push(`“${name}”: ${before}`);
      continue;
    }
    const add = await waitReady(() => modal()?.querySelector(STUDIO.modalPrimary), 'product-name', '', 2_000).catch(() => null);
    if (!add) {
      tried.push(`“${name}”: “Add” is disabled`);
      continue;
    }
    click(add);
    const outcome = await waitFor(() => (!modal() ? 'closed' : nameScreen(modal())?.refused()), 'product-link', '', 10_000).catch(() => null);
    if (outcome === 'closed') return;
    tried.push(`“${name}”: ${outcome ?? 'the dialog stayed open'}`);
  }
  throw new StepError('product-link', `TikTok refused the product name (${tried.join('; ')})`);
}

/**
 * The product's row in TikTok's product list. TikTok's search box may search names only, so: the
 * list as it opens, then a search by id, then by name. A row is only taken when it shows the
 * product id, or (when TikTok shows no ids) when exactly one row has the product's exact name.
 */
async function findProductRow(search: HTMLInputElement, productId: string, productName: string): Promise<HTMLElement> {
  const rows = () => Array.from(topModal(STUDIO.modal)?.querySelectorAll<HTMLElement>(STUDIO.productRow) ?? []);
  const name = productName.trim().toLowerCase();
  const match = () => {
    const all = rows();
    const byId = all.find((r) => (r.textContent ?? '').includes(productId));
    if (byId) return byId;
    const byName = all.filter((r) => Array.from(r.querySelectorAll('td, span, p, div')).some((cell) => (cell.textContent ?? '').trim().toLowerCase() === name));
    return byName.length === 1 ? byName[0]! : null;
  };
  const attempt = (timeoutMs: number) => waitFor(match, 'product-link', '', timeoutMs).catch(() => null);

  const listed = await attempt(3_000);
  if (listed) return listed;
  for (const query of [productId, productName.slice(0, 60)]) {
    setInputValue(search, query);
    pressKey(search, 'Enter');
    await settled('product-search');
    const found = await attempt(8_000);
    if (found) return found;
  }
  const shown = rows().length;
  throw new StepError(
    'product-link',
    shown === 0
      ? `TikTok found no products for “${productName}” (id ${productId}). Is it in your TikTok Shop / showcase?`
      : `“${productName}” (id ${productId}) isn’t among the ${shown} products TikTok shows`,
  );
}

async function closeModals(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const modal = topModal(STUDIO.modal);
    if (!modal) return;
    const cancel = modal.querySelector(STUDIO.modalSecondary);
    if (cancel) click(cancel);
    else pressKey(document.body, 'Escape');
    await settled('close-dialog');
  }
}

async function setSchedule(slot: LocalSlot): Promise<void> {
  const radio = await waitFor(() => document.querySelector<HTMLInputElement>(STUDIO.scheduleRadio), 'schedule', 'The “Schedule” option wasn’t found');
  if (!radio.checked) {
    click(radio.closest('label') ?? radio);
    await settled('schedule');
  }
  await waitReady(() => picker(1), 'schedule', 'The date and time pickers didn’t appear', 10_000);
  await pickDate(slot);
  await pickTime(slot);

  const dateLabel = picker(0)?.querySelector(STUDIO.pickerValue)?.textContent ?? '';
  const timeLabel = picker(1)?.querySelector(STUDIO.pickerValue)?.textContent ?? '';
  if (!dateLabelMatches(dateLabel, slot)) throw new StepError('schedule-date', `The date shows “${dateLabel}”`);
  if (timeLabel.trim() !== `${slot.hour}:${slot.minute}`) throw new StepError('schedule-time', `The time shows “${timeLabel}”, expected ${slot.hour}:${slot.minute}`);
}

/** The schedule pickers by position: 0 = date, 1 = time. */
function picker(index: 0 | 1): HTMLElement | null {
  return document.querySelectorAll<HTMLElement>(STUDIO.pickers)[index] ?? null;
}

function enabled(button: Element | null | undefined): HTMLElement | null {
  return ready(button) ? (button as HTMLElement) : null;
}

async function pickDate(slot: LocalSlot): Promise<void> {
  click(picker(0)!);
  await waitReady(() => document.querySelector(STUDIO.dateCell), 'schedule-date', 'The calendar didn’t open', 10_000);
  await settled('schedule-date');
  for (let guard = 0; guard < 12; guard++) {
    const month = document.querySelector(STUDIO.dateTitleMonth)?.textContent ?? '';
    const shown = parseCalendarTitle(month, document.querySelector(STUDIO.dateTitleYear)?.textContent ?? '');
    if (!shown) throw new StepError('schedule-date', `Can’t read the calendar month “${month}”`);
    const steps = monthSteps(shown, slot);
    if (steps === 0) break;
    const arrow = document.querySelector(steps > 0 ? STUDIO.dateNext : STUDIO.datePrev);
    if (!arrow) throw new StepError('schedule-date', 'The calendar has no month arrows');
    click(arrow);
    await settled('schedule-date');
  }
  const cells = Array.from(document.querySelectorAll<HTMLElement>(STUDIO.dateCell));
  const index = dayCellIndex(cells.map((c) => c.textContent ?? ''), slot.day);
  if (index < 0) throw new StepError('schedule-date', `Day ${slot.day} isn’t in the calendar`);
  const cell = cells[index]!;
  click(cell.querySelector(STUDIO.dateDay) ?? cell);
  await settled('schedule-date');
}

async function pickTime(slot: LocalSlot): Promise<void> {
  click(picker(1)!);
  const columns = await waitFor(
    () => {
      const found = Array.from(document.querySelectorAll<HTMLElement>(STUDIO.timeColumn)).filter((column) => ready(column));
      return found.length >= 2 ? found : null;
    },
    'schedule-time',
    'The time picker didn’t open',
    10_000,
  );
  const hour = byText(columns[0]!, STUDIO.timeItem, slot.hour);
  if (!hour) throw new StepError('schedule-time', `Hour ${slot.hour} isn’t available`);
  await settled('schedule-time');
  click(hour);
  await settled('schedule-time');
  const minute = byText(columns[1]!, STUDIO.timeItem, slot.minute);
  if (!minute) throw new StepError('schedule-time', `Minute ${slot.minute} isn’t available (5-minute steps)`);
  click(minute);
  await settled('schedule-time');
  pressKey(document.body, 'Escape');
  await settled('schedule-time');
}

/** The footer's "Save draft" button (never "Discard"), once TikTok enables it. */
function draftButton(): HTMLElement | null {
  const button = Array.from(document.querySelectorAll<HTMLElement>(STUDIO.footerNeutral)).find((b) => {
    const label = (b.textContent ?? '').trim().toLowerCase();
    return STUDIO.draftWords.some((word) => label.includes(word));
  });
  return enabled(button);
}

/** Saves the filled-in post as a draft in TikTok Studio. Never posts or schedules it. */
/**
 * The last moment before saving: `prepare` checks the form once more (description), `announce`
 * tells the service worker the click comes now. Between announce and click nothing may fail: after
 * an announced click the post is never tried again.
 */
interface FinalStep {
  prepare: () => Promise<void>;
  announce: () => Promise<void>;
}

async function saveDraft(final: FinalStep): Promise<void> {
  // Like Schedule, the button waits until TikTok has the photos.
  await waitFor(draftButton, 'draft', 'The “Save draft” button isn’t ready (photos still uploading?)', 180_000);
  await settled('draft');
  await final.prepare();
  const button = await waitFor(draftButton, 'draft', 'The “Save draft” button isn’t ready', 10_000);
  const before = location.href;
  await final.announce();
  click(button);
  let confirmed = false;
  await waitFor(
    () => {
      // A dialog may ask to confirm saving; its primary button saves (Post is never in such a dialog).
      const again = topModal(STUDIO.modal)?.querySelector(STUDIO.modalPrimary);
      if (again && !confirmed) {
        confirmed = true;
        click(again);
      }
      // Saved = TikTok leaves the form, or clears it for a new upload.
      return location.href !== before || (!document.querySelector(STUDIO.form) && !!document.querySelector(STUDIO.fileInput));
    },
    'draft',
    'TikTok didn’t confirm the draft (check your drafts in TikTok Studio)',
    60_000,
  );
}

async function confirmSchedule(final: FinalStep): Promise<void> {
  // This is also where a still-running photo upload is waited out (the button is disabled until then).
  await waitFor(() => enabled(document.querySelector(STUDIO.footerPrimary)), 'confirm', 'The “Schedule” button isn’t ready (photos still uploading?)', 180_000);
  await settled('confirm');
  await final.prepare();
  const button = await waitFor(() => enabled(document.querySelector(STUDIO.footerPrimary)), 'confirm', 'The “Schedule” button isn’t ready', 10_000);
  // Safety: only click when the form is set to "Schedule" and the button isn't a "Post" button.
  const label = (button.textContent ?? '').trim().toLowerCase();
  if (!document.querySelector<HTMLInputElement>(STUDIO.scheduleRadio)?.checked || (STUDIO.postNowTexts as readonly string[]).includes(label)) {
    throw new StepError('confirm', `Refused to click “${button.textContent?.trim()}”: the post isn’t set to Schedule`);
  }
  const before = location.href;
  await final.announce();
  click(button);
  let confirmed = false;
  await waitFor(
    () => {
      // A confirmation dialog may ask once more ("Schedule" / "Confirm"); never "Post".
      const modal = topModal(STUDIO.modal);
      const again = modal?.querySelector(STUDIO.modalPrimary);
      if (again && !confirmed) {
        confirmed = true;
        click(again);
      }
      return location.href !== before && STUDIO.doneUrlHints.some((hint) => location.href.includes(hint));
    },
    'confirm',
    'TikTok didn’t confirm the scheduled post (check TikTok Studio)',
    90_000,
  );
}
