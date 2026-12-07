import { postDescription, type PostTaskDto } from '@ellie/mod-post-scheduler/contracts/extension';
import type { StepResult, TaskImage } from '../messages';
import { StepError, byText, click, fileFromBase64, pasteText, pause, pressKey, setInputValue, topModal, visible, waitFor } from './dom';
import { dateLabelMatches, dayCellIndex, localSlot, monthSteps, parseCalendarTitle, type LocalSlot } from './schedule-time';
import { STUDIO } from './selectors';

/**
 * Fills in one photo post in TikTok Studio and schedules it. Every step waits for its element and
 * fails with its own name, so a changed page says exactly where it broke. Never clicks "Post".
 */
export async function schedulePost(task: PostTaskDto, images: TaskImage[], testMode: boolean): Promise<StepResult> {
  try {
    await ensureLoggedIn();
    await upload(images);
    await step(() => writeDescription(postDescription(task.caption, task.hashtags)));
    await step(markAiGenerated);
    const productLinked = task.tiktokProductId ? await step(() => linkProduct(task.tiktokProductId!)) : false;
    await step(() => setSchedule(localSlot(task.scheduledAt)));
    if (testMode) return { outcome: 'tested', productLinked };
    await step(confirmSchedule);
    return { outcome: 'scheduled', productLinked };
  } catch (error) {
    if (error instanceof StepError) return { outcome: error.blocked ? 'blocked' : 'failed', step: error.step, error: error.message };
    return { outcome: 'failed', step: 'unexpected', error: String(error instanceof Error ? error.message : error) };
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
    throw new StepError('login', 'Not logged in to TikTok in this Chrome. Log in once, then click “Check now”.', true);
  }
  await waitFor(
    () => document.querySelector(STUDIO.fileInput) ?? byText(document, STUDIO.photosTab, STUDIO.photosTabTexts),
    'login',
    'TikTok Studio didn’t open (logged out of TikTok?)',
    30_000,
  ).catch(() => {
    throw new StepError('login', 'TikTok Studio didn’t open. Log in to TikTok in this Chrome.', true);
  });
}

async function upload(images: TaskImage[]): Promise<void> {
  if (!document.querySelector(STUDIO.fileInput)) {
    const tab = byText(document, STUDIO.photosTab, STUDIO.photosTabTexts);
    if (tab) click(tab);
    await pause();
  }
  const input = await waitFor(() => document.querySelector<HTMLInputElement>(STUDIO.fileInput), 'upload', 'The photo upload field wasn’t found');
  const files = new DataTransfer();
  for (const image of images) files.items.add(fileFromBase64(image.name, image.type, image.base64));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  // The form appears once TikTok has the photos, one item per photo.
  await waitFor(
    () => document.querySelector(STUDIO.form) && document.querySelectorAll(STUDIO.photoItem).length >= images.length,
    'upload',
    'TikTok didn’t accept the photos',
    90_000,
  );
  // Then wait until every photo is stored at TikTok (no spinner any more). Touching the form while
  // photos are still uploading is asking for trouble. If the marker never shows, carry on after
  // the wait: the Schedule button stays disabled until TikTok is ready anyway.
  await waitFor(
    () => {
      if (studioCrashed()) throw new StepError('studio-crashed', 'TikTok Studio showed “Something went wrong” while uploading');
      const items = Array.from(document.querySelectorAll(STUDIO.photoItem));
      return items.length >= images.length && items.every((item) => (item.getAttribute('data-id') ?? '').includes(STUDIO.uploadedMarker));
    },
    'upload',
    'The photos are still uploading',
    120_000,
  ).catch((error: unknown) => {
    if (error instanceof StepError && error.step === 'studio-crashed') throw error;
  });
  await pause(1500, 2500);
}

async function writeDescription(text: string): Promise<void> {
  const editor = await waitFor(() => document.querySelector<HTMLElement>(STUDIO.description), 'description', 'The description field wasn’t found');
  pasteText(editor, text);
  await pause(800, 1400);
  const typed = (editor.textContent ?? '').replace(/\s+/g, ' ');
  const start = text.slice(0, 30).replace(/\s+/g, ' ');
  if (!typed.includes(start)) throw new StepError('description', 'The caption didn’t end up in the description');
}

/** TikTok's "AI-generated content" label (required for AI images). Best effort. */
async function markAiGenerated(): Promise<void> {
  const input = document.querySelector<HTMLInputElement>(STUDIO.aiContentSwitch);
  if (!input || input.checked) return;
  const toggle = document.querySelector(STUDIO.aiContentSwitchClick) ?? input;
  click(toggle);
  await pause();
  // A first-time explanation may ask to confirm.
  const modal = topModal(STUDIO.modal);
  const confirm = modal?.querySelector(STUDIO.modalPrimary);
  if (confirm) {
    click(confirm);
    await pause();
  }
}

/** Add link → Products → this product. Answers false (and closes the dialog) when it can't. */
async function linkProduct(productId: string): Promise<boolean> {
  try {
    const add = await waitFor(() => document.querySelector(STUDIO.addLinkButton), 'product-link', 'No “Add link” button', 10_000);
    click(add);
    const typeModal = await waitFor(() => topModal(STUDIO.modal), 'product-link', 'The link dialog didn’t open', 10_000);
    await pause();
    const next = await waitFor(() => typeModal.querySelector(STUDIO.modalPrimary), 'product-link', 'No “Next” in the link dialog', 10_000);
    click(next);
    const search = await waitFor(() => topModal(STUDIO.modal)?.querySelector<HTMLInputElement>(STUDIO.productSearch), 'product-link', 'The product list didn’t open', 15_000);
    setInputValue(search, productId);
    pressKey(search, 'Enter');
    const row = await waitFor(
      () => Array.from(topModal(STUDIO.modal)?.querySelectorAll<HTMLElement>(STUDIO.productRow) ?? []).find((r) => (r.textContent ?? '').includes(productId)),
      'product-link',
      'This product isn’t in your TikTok Shop showcase',
      15_000,
    );
    click(row.querySelector(STUDIO.productRadio) ?? row);
    await pause();
    click(await waitFor(() => enabled(topModal(STUDIO.modal)?.querySelector(STUDIO.modalPrimary)), 'product-link', 'No “Next” after choosing the product'));
    await pause(1200, 1800);
    // The last screen (product name) confirms with its primary button ("Add").
    const addButton = await waitFor(() => enabled(topModal(STUDIO.modal)?.querySelector(STUDIO.modalPrimary)), 'product-link', 'No “Add” for the product name', 10_000);
    click(addButton);
    await waitFor(() => !topModal(STUDIO.modal), 'product-link', 'The product dialog didn’t close', 10_000);
    return true;
  } catch {
    await closeModals();
    return false;
  }
}

async function closeModals(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const modal = topModal(STUDIO.modal);
    if (!modal) return;
    const cancel = modal.querySelector(STUDIO.modalSecondary);
    if (cancel) click(cancel);
    else pressKey(document.body, 'Escape');
    await pause();
  }
}

async function setSchedule(slot: LocalSlot): Promise<void> {
  const radio = await waitFor(() => document.querySelector<HTMLInputElement>(STUDIO.scheduleRadio), 'schedule', 'The “Schedule” option wasn’t found');
  if (!radio.checked) click(radio.closest('label') ?? radio);
  await waitFor(() => picker(1), 'schedule', 'The date and time pickers didn’t appear', 10_000);
  await pause();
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
  if (!button || button.getAttribute('aria-disabled') === 'true' || (button as HTMLButtonElement).disabled) return null;
  return button as HTMLElement;
}

async function pickDate(slot: LocalSlot): Promise<void> {
  click(picker(0)!);
  await waitFor(() => document.querySelector(STUDIO.dateCell), 'schedule-date', 'The calendar didn’t open', 10_000);
  for (let guard = 0; guard < 12; guard++) {
    const month = document.querySelector(STUDIO.dateTitleMonth)?.textContent ?? '';
    const shown = parseCalendarTitle(month, document.querySelector(STUDIO.dateTitleYear)?.textContent ?? '');
    if (!shown) throw new StepError('schedule-date', `Can’t read the calendar month “${month}”`);
    const steps = monthSteps(shown, slot);
    if (steps === 0) break;
    const arrow = document.querySelector(steps > 0 ? STUDIO.dateNext : STUDIO.datePrev);
    if (!arrow) throw new StepError('schedule-date', 'The calendar has no month arrows');
    click(arrow);
    await pause(250, 500);
  }
  const cells = Array.from(document.querySelectorAll<HTMLElement>(STUDIO.dateCell));
  const index = dayCellIndex(cells.map((c) => c.textContent ?? ''), slot.day);
  if (index < 0) throw new StepError('schedule-date', `Day ${slot.day} isn’t in the calendar`);
  const cell = cells[index]!;
  click(cell.querySelector(STUDIO.dateDay) ?? cell);
  await pause();
}

async function pickTime(slot: LocalSlot): Promise<void> {
  click(picker(1)!);
  const columns = await waitFor(
    () => {
      const found = Array.from(document.querySelectorAll<HTMLElement>(STUDIO.timeColumn)).filter(visible);
      return found.length >= 2 ? found : null;
    },
    'schedule-time',
    'The time picker didn’t open',
    10_000,
  );
  const hour = byText(columns[0]!, STUDIO.timeItem, slot.hour);
  if (!hour) throw new StepError('schedule-time', `Hour ${slot.hour} isn’t available`);
  click(hour);
  await pause(300, 600);
  const minute = byText(columns[1]!, STUDIO.timeItem, slot.minute);
  if (!minute) throw new StepError('schedule-time', `Minute ${slot.minute} isn’t available (5-minute steps)`);
  click(minute);
  await pause(300, 600);
  pressKey(document.body, 'Escape');
  await pause();
}

async function confirmSchedule(): Promise<void> {
  const button = await waitFor(() => enabled(document.querySelector(STUDIO.footerPrimary)), 'confirm', 'The “Schedule” button isn’t ready', 60_000);
  await pause(800, 1500);
  // Safety: only click when the form is set to "Schedule" and the button isn't a "Post" button.
  const label = (button.textContent ?? '').trim().toLowerCase();
  if (!document.querySelector<HTMLInputElement>(STUDIO.scheduleRadio)?.checked || (STUDIO.postNowTexts as readonly string[]).includes(label)) {
    throw new StepError('confirm', `Refused to click “${button.textContent?.trim()}”: the post isn’t set to Schedule`);
  }
  const before = location.href;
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
