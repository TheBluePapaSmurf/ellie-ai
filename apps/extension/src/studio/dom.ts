/** Small DOM helpers for driving a React page from a content script. */

export class StepError extends Error {
  constructor(
    readonly step: string,
    message: string,
    readonly blocked = false,
  ) {
    super(message);
  }
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A short, slightly random pause (human pace); never used to wait for TikTok, see settle(). */
export const pause = (min = 250, max = 600) => sleep(min + Math.random() * (max - min));

/** The page counts as settled once nothing changed for this long. */
export const SETTLE_QUIET_MS = 400;
/** settle() never waits longer than this (a page with a running animation never goes quiet). */
export const SETTLE_MAX_MS = 4_000;

/**
 * Waits until TikTok has processed the last action: the page (DOM, attributes, text) didn't change
 * for `quietMs`, at most `maxMs`. A fixed pause is the same length on a fast and a slow computer; this
 * follows the page itself. Returns how long it waited (ms). Afterwards, CHECK that the action worked.
 */
export function settle(quietMs = SETTLE_QUIET_MS, maxMs = SETTLE_MAX_MS, root: Node = document.body ?? document.documentElement): Promise<number> {
  const started = Date.now();
  return new Promise((resolve) => {
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      observer.disconnect();
      clearTimeout(quietTimer);
      clearTimeout(maxTimer);
      resolve(Date.now() - started);
    };
    const restart = () => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(done, quietMs);
    };
    const observer = new MutationObserver(restart);
    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    const maxTimer = setTimeout(done, maxMs);
    restart();
  });
}

/**
 * Shown by CSS (not display:none / visibility:hidden / content-visibility, also through a parent).
 * Layout-free, so it also holds in a background tab; without checkVisibility (tests) = shown.
 */
function shown(el: Element): boolean {
  const check = (el as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility;
  return typeof check === 'function' ? check.call(el, { visibilityProperty: true }) : true;
}

/**
 * Ready for an action: in the page, visible, not disabled (also aria-disabled / a disabled fieldset),
 * not busy (aria-busy, or a loading spinner inside).
 */
export function ready(el: Element | null | undefined): boolean {
  if (!el || !el.isConnected || !shown(el)) return false;
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('fieldset[disabled]')) return false;
  if (el.closest('[aria-busy="true"]')) return false;
  // A shown spinner or loading state. TikTok's buttons ALWAYS carry `Button__content--loading-false`
  // (captured fixtures): only a loading class that isn't "-false" counts.
  const busy = (node: Element) => typeof node.className === 'string' && /loading(?!-false)|spinner/i.test(node.className) && shown(node);
  if (busy(el) || Array.from(el.querySelectorAll('[class*="loading" i], [class*="spinner" i]')).some(busy)) return false;
  return true;
}

/** Waits for the element `find` returns to be ready (see ready()), not for a fixed time. */
export function waitReady<T extends Element>(find: () => T | null | undefined, step: string, message: string, timeoutMs = 20_000): Promise<T> {
  return waitFor(() => {
    const el = find();
    return el && ready(el) ? el : null;
  }, step, message, timeoutMs);
}

/** How long each kind of wait took in this post (for the log). */
export class WaitLog {
  private readonly waits: Array<{ name: string; ms: number }> = [];

  add(name: string, ms: number): void {
    this.waits.push({ name, ms });
  }

  /** Total per name, in order of first appearance: "upload 4.2 s · description 1.1 s". */
  summary(): string {
    const totals = new Map<string, number>();
    for (const { name, ms } of this.waits) totals.set(name, (totals.get(name) ?? 0) + ms);
    return Array.from(totals, ([name, ms]) => `${name} ${(ms / 1000).toFixed(1)} s`).join(' · ');
  }

  /** The longest single waits (for a failed post's report). */
  longest(count = 3): string {
    return [...this.waits]
      .sort((a, b) => b.ms - a.ms)
      .slice(0, count)
      .map(({ name, ms }) => `${name} ${(ms / 1000).toFixed(1)} s`)
      .join(', ');
  }
}

/** The current post's wait log (one post at a time per tab). */
export let waits = new WaitLog();
export function resetWaits(): WaitLog {
  waits = new WaitLog();
  return waits;
}

/** Waits for the page to settle after an action and records how long that took under `name`. */
export async function settled(name: string, quietMs = SETTLE_QUIET_MS, maxMs = SETTLE_MAX_MS): Promise<number> {
  const ms = await settle(quietMs, maxMs);
  waits.add(name, ms);
  return ms;
}

/**
 * Polls until `find` answers (every 100 ms). The time spent is recorded under `step` in the post's
 * wait log, also when it gives up.
 */
export async function waitFor<T>(find: () => T | null | undefined | false, step: string, message: string, timeoutMs = 20_000): Promise<T> {
  const started = Date.now();
  const until = started + timeoutMs;
  try {
    for (;;) {
      const found = find();
      if (found) return found;
      if (Date.now() > until) throw new StepError(step, message);
      await sleep(100);
    }
  } finally {
    waits.add(step, Date.now() - started);
  }
}

export function visible(el: Element): boolean {
  const rect = (el as HTMLElement).getBoundingClientRect?.();
  return !rect || rect.width > 0 || rect.height > 0 || (el as HTMLElement).offsetParent !== null;
}

/** The element among `selector` whose own text is exactly one of `texts` (trimmed). */
export function byText<T extends Element = HTMLElement>(root: ParentNode, selector: string, texts: string | readonly string[]): T | null {
  const wanted = typeof texts === 'string' ? [texts] : texts;
  return (Array.from(root.querySelectorAll<T>(selector)).find((el) => wanted.includes((el.textContent ?? '').trim())) ?? null) as T | null;
}

/** A full pointer + mouse click sequence (React listens for different ones). */
export function click(el: Element): void {
  const target = el as HTMLElement;
  target.scrollIntoView?.({ block: 'center' });
  const options = { bubbles: true, cancelable: true, composed: true, view: window };
  target.dispatchEvent(new PointerEvent('pointerdown', options));
  target.dispatchEvent(new MouseEvent('mousedown', options));
  target.dispatchEvent(new PointerEvent('pointerup', options));
  target.dispatchEvent(new MouseEvent('mouseup', options));
  target.click();
}

/** Sets a React-controlled input's value so React sees the change. */
export function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * Puts text into a rich-text editor (TikTok's Draft.js) as a paste: the editor builds its own
 * blocks from it. Never use execCommand insertText/insertParagraph there: Draft.js loses track of
 * its DOM and the whole page crashes ("Something went wrong").
 */
export async function pasteText(editor: HTMLElement, text: string): Promise<void> {
  editor.focus();
  const nodes = textNodes(editor);
  const range = document.createRange();
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  // Text-node offsets: Draft.js maps those to its own blocks. A range on the editor element itself
  // is not mapped and the paste lands next to the old text instead of replacing it.
  if (first && last) {
    range.setStart(first, 0);
    range.setEnd(last, last.length);
  } else range.selectNodeContents(editor);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  await sleep(150);
  const data = new DataTransfer();
  data.setData('text/plain', text);
  editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  await sleep(150);
}

function textNodes(root: HTMLElement): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

/**
 * The editor's text with its blocks (paragraphs) on their own lines. textContent glues Draft.js
 * blocks together ("…winkelmandje#sieraden"), so a hashtag on a new line wouldn't count as one.
 */
export function editorText(editor: Element): string {
  const blocks = Array.from(editor.querySelectorAll('[data-block="true"]'));
  if (blocks.length) return blocks.map((b) => b.textContent ?? '').join(String.fromCharCode(10));
  return editor.textContent ?? '';
}

/**
 * Pastes text at the END of a Draft.js editor, with the cursor right behind it. The cursor is moved
 * first and Draft.js gets a moment to take in the new selection (it reads it on selectionchange);
 * a paste right away would land where Draft.js still thinks the cursor is. No execCommand (dom.ts
 * pasteText says why).
 */
export async function pasteAtEnd(editor: HTMLElement, text: string): Promise<void> {
  editor.focus();
  const nodes = textNodes(editor);
  const last = nodes[nodes.length - 1];
  const range = document.createRange();
  if (last) range.setStart(last, last.length);
  else {
    range.selectNodeContents(editor);
    range.collapse(false);
  }
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  editor.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', bubbles: true }));
  await sleep(150);
  const data = new DataTransfer();
  data.setData('text/plain', text);
  editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  await sleep(150);
}

export function pressKey(el: Element, key: string): void {
  for (const type of ['keydown', 'keyup'] as const) el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
}

/** The top-most open modal. */
export function topModal(selector: string): HTMLElement | null {
  const open = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(visible);
  return open[open.length - 1] ?? null;
}

export function fileFromBase64(name: string, type: string, base64: string): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type });
}
