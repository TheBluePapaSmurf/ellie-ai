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

let pace = 1;

/** Stretches every pause (slow uploading: "Rustig uploaden" for slower computers). */
export function setPace(factor: number): void {
  pace = factor > 0 ? factor : 1;
}

/** A fixed wait, stretched like every pause when uploading slowly. */
export const pacedSleep = (ms: number) => sleep(ms * pace);

/** A short, slightly random pause between actions (human pace). */
export const pause = (min = 250, max = 600) => sleep((min + Math.random() * (max - min)) * pace);

export async function waitFor<T>(find: () => T | null | undefined | false, step: string, message: string, timeoutMs = 20_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() > until) throw new StepError(step, message);
    await sleep(250);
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
