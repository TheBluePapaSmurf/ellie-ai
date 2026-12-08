import { z } from 'zod';
import type { ICON_PATHS } from './icons';

type IconName = keyof typeof ICON_PATHS;

/**
 * A chat screenshot drawn entirely by code (no image model): a generic messaging app at phone
 * size, light or dark. The layout below is shared by the server renderer (@napi-rs/canvas) and
 * the browser editor (SVG), so both draw the exact same picture; only text measurement is
 * injected (each side measures with the same font files).
 */

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #FFFFFF');

/** Who sends a message: `a` = the contact (left bubbles), `b` = the phone's owner (right bubbles). */
export const ChatSide = z.enum(['a', 'b']);
export type ChatSide = z.infer<typeof ChatSide>;

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:41');

export const ChatTextMessage = z.object({
  from: ChatSide,
  kind: z.literal('text').optional(),
  text: z.string().trim().min(1, 'Text can’t be empty').max(110),
  /** Shown in the bubble; absent = the screen's clock time. */
  time: clock.optional(),
});
export type ChatTextMessage = z.infer<typeof ChatTextMessage>;

/** A shared item (product card): an icon tile, a bold title and a value such as a price. */
export const ChatAttachment = z.object({
  from: ChatSide,
  kind: z.literal('attachment'),
  title: z.string().trim().min(1, 'Fill this in').max(40),
  value: z.string().trim().min(1, 'Fill this in').max(24),
  time: clock.optional(),
});
export type ChatAttachment = z.infer<typeof ChatAttachment>;

/**
 * A shared photo, as the app shows it: the picture in a bubble with the time on it. The picture
 * itself is passed to the renderer apart from the layer (the browser draws a placeholder).
 */
export const ChatPhoto = z.object({
  from: ChatSide,
  kind: z.literal('photo'),
  time: clock.optional(),
});
export type ChatPhoto = z.infer<typeof ChatPhoto>;

export const ChatItem = z.union([ChatAttachment, ChatPhoto, ChatTextMessage]);
export type ChatItem = z.infer<typeof ChatItem>;

export const CHAT_MESSAGES = { min: 2, max: 6 } as const;

export const ChatLayer = z.object({
  type: z.literal('chat'),
  theme: z.enum(['light', 'dark']),
  contactName: z.string().trim().min(1, 'Fill this in').max(20, 'Keep it under 20 characters'),
  /** Shown in the round avatar (no photos). */
  avatarInitials: z.string().trim().min(1).max(2),
  avatarColor: hex,
  /** Status-bar clock. */
  time: clock,
  battery: z.number().int().min(0).max(100),
  /**
   * Words the app itself shows, in the chat's language (the caller passes prompt-engine
   * `CHAT_UI_WORDS[language]`; the editor has no dependency on the prompt engine).
   */
  words: z.object({
    online: z.string().trim().min(1).max(20),
    today: z.string().trim().min(1).max(20),
    message: z.string().trim().min(1).max(20),
  }),
  messages: z.array(ChatItem).min(CHAT_MESSAGES.min).max(CHAT_MESSAGES.max),
});
export type ChatLayer = z.infer<typeof ChatLayer>;

// ---- Layout (pure; shared by server and browser) ----

export type ChatWeight = 400 | 500 | 600 | 700;
/** Width of `text` in em (at font size 1) in the chat font (`FONT_FAMILIES.sans`). */
export type ChatMeasure = (text: string, weight: ChatWeight) => number;

/** Everything is drawn as SVG-style paths, icons and single-line texts in pixels. */
export type ChatShape =
  | { kind: 'path'; d: string; fill?: string; stroke?: string; lineWidth?: number }
  /** `y` is the vertical centre of the line (canvas textBaseline "middle" / SVG "central"). */
  | { kind: 'text'; text: string; x: number; y: number; size: number; weight: ChatWeight; color: string; align: 'left' | 'center' | 'right' }
  /** A shared Lucide icon (contracts/icons.ts) centred on (x, y), stroke width TEXT_LAYOUT.iconStroke. */
  | { kind: 'icon'; name: IconName; x: number; y: number; size: number; color: string }
  /** The shared photo, cover-cropped into a rounded box (no photo given = a plain grey box). */
  | { kind: 'photo'; x: number; y: number; w: number; h: number; radius: number };

export interface ChatBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ChatDrawing {
  width: number;
  height: number;
  /** Paint order = array order. */
  shapes: ChatShape[];
  /** One box per message (for checks and tests). */
  bubbles: ChatBox[];
  /** The visible chat area between header and input bar. */
  chatArea: ChatBox;
  /** Text size factor chosen so the conversation fits (largest that fits, ≥ CHAT_SCALE.min). */
  scale: number;
  /** False only when even the smallest scale overflows (the top then hides under the header). */
  fits: boolean;
}

export const CHAT_SCALE = { min: 0.55, max: 1.3, step: 0.025 } as const;

export const CHAT_THEMES = {
  light: {
    wallpaper: '#EFE7DE',
    bar: '#F6F5F3',
    text: '#111B21',
    muted: '#667781',
    friend: '#FFFFFF',
    me: '#D9FDD3',
    bubbleText: '#111B21',
    time: '#667781',
    chip: '#FFFFFF',
    chipText: '#54656F',
    field: '#FFFFFF',
    accent: '#1DAA61',
    ticks: '#53BDEB',
    cardFriend: '#F0F2F5',
    cardMe: '#C8EFC1',
    value: '#0F7A43',
    tile: '#DDF3E6',
  },
  dark: {
    wallpaper: '#0B141A',
    bar: '#1F2C34',
    text: '#E9EDEF',
    muted: '#8696A0',
    friend: '#202C33',
    me: '#005C4B',
    bubbleText: '#E9EDEF',
    time: '#8FA3AC',
    chip: '#182229',
    chipText: '#8696A0',
    field: '#2A3942',
    accent: '#21C063',
    ticks: '#53BDEB',
    cardFriend: '#18232A',
    cardMe: '#02493C',
    value: '#5DDB95',
    tile: '#0E3B2A',
  },
} as const;

/** Base sizes in phone points: one point = image width / 390. */
const P = {
  statusH: 44,
  headerH: 60,
  inputH: 62,
  homeH: 22,
  side: 16,
  tail: 8,
  maxBubble: 0.78,
  cardW: 250,
  chatPad: 12,
  // Scaled with the text:
  font: 16.5,
  line: 1.3,
  padX: 10,
  padY: 6.5,
  radius: 9,
  timeFont: 11,
  tickW: 17,
  metaGap: 8,
  gapSame: 3,
  gapOther: 10,
  chipFont: 13,
  chipGap: 14,
  cardPad: 4,
  tile: 46,
  titleFont: 15,
  valueFont: 15.5,
  photoW: 230,
  photoPad: 3,
} as const;

const r1 = (n: number) => Math.round(n * 100) / 100;

/** Rounded rectangle as an SVG path. */
export function roundedRectPath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  return [
    `M${r1(x + r)} ${r1(y)}`,
    `L${r1(x + w - r)} ${r1(y)}`,
    `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x + w)} ${r1(y + r)}`,
    `L${r1(x + w)} ${r1(y + h - r)}`,
    `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x + w - r)} ${r1(y + h)}`,
    `L${r1(x + r)} ${r1(y + h)}`,
    `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x)} ${r1(y + h - r)}`,
    `L${r1(x)} ${r1(y + r)}`,
    `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x + r)} ${r1(y)}`,
    'Z',
  ].join(' ');
}

export function circlePath(cx: number, cy: number, r: number): string {
  return `M${r1(cx - r)} ${r1(cy)} A${r1(r)} ${r1(r)} 0 1 0 ${r1(cx + r)} ${r1(cy)} A${r1(r)} ${r1(r)} 0 1 0 ${r1(cx - r)} ${r1(cy)} Z`;
}

/** A bubble whose outer top corner becomes a small tail (first bubble of a run). */
function bubblePath(b: ChatBox, radius: number, tail: number, side: ChatSide | null): string {
  if (!side) return roundedRectPath(b.x, b.y, b.w, b.h, radius);
  const { x, y, w, h } = b;
  const r = Math.min(radius, w / 2, h / 2);
  const drop = Math.min(tail * 1.3, h - r);
  if (side === 'a') {
    return [
      `M${r1(x - tail)} ${r1(y)}`,
      `L${r1(x + w - r)} ${r1(y)}`,
      `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x + w)} ${r1(y + r)}`,
      `L${r1(x + w)} ${r1(y + h - r)}`,
      `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x + w - r)} ${r1(y + h)}`,
      `L${r1(x + r)} ${r1(y + h)}`,
      `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x)} ${r1(y + h - r)}`,
      `L${r1(x)} ${r1(y + drop)}`,
      'Z',
    ].join(' ');
  }
  return [
    `M${r1(x + w + tail)} ${r1(y)}`,
    `L${r1(x + w)} ${r1(y + drop)}`,
    `L${r1(x + w)} ${r1(y + h - r)}`,
    `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x + w - r)} ${r1(y + h)}`,
    `L${r1(x + r)} ${r1(y + h)}`,
    `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x)} ${r1(y + h - r)}`,
    `L${r1(x)} ${r1(y + r)}`,
    `A${r1(r)} ${r1(r)} 0 0 1 ${r1(x + r)} ${r1(y)}`,
    'Z',
  ].join(' ');
}

/**
 * Word wrap that never overflows: a word wider than the line is broken by characters.
 * `measure` returns pixels.
 */
export function wrapChatText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      // Break an over-long word into pieces that fit.
      let rest = word;
      while (measure(rest) > maxWidth && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && measure(rest.slice(0, cut)) > maxWidth) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

/** Double tick ("read") as a stroked path in a box of width w, centred on (x, y). */
function ticksPath(x: number, y: number, w: number): string {
  const u = w / 17;
  const p = (dx: number, dy: number) => `${r1(x - w / 2 + dx * u)} ${r1(y + dy * u)}`;
  return `M${p(1, 0.5)} L${p(4.2, 3.6)} L${p(10.2, -3.6)} M${p(7.4, 2.6)} L${p(8.4, 3.6)} L${p(14.4, -3.6)}`;
}

interface Measured {
  item: ChatItem;
  w: number;
  h: number;
  draw: (x: number, y: number, out: ChatShape[]) => void;
}

/**
 * Lays out the whole screen at `width × height` pixels. The conversation sits at the bottom
 * (above the input bar, like a real chat) at the largest text scale that fits.
 */
export function layoutChat(layer: ChatLayer, width: number, height: number, measureEm: ChatMeasure): ChatDrawing {
  const t = CHAT_THEMES[layer.theme];
  const u = width / 390;
  const textW = (s: string, size: number, weight: ChatWeight) => measureEm(s, weight) * size;

  const statusH = P.statusH * u;
  const headerBottom = statusH + P.headerH * u;
  const inputTop = height - (P.inputH + P.homeH) * u;
  const chatArea: ChatBox = { x: 0, y: headerBottom, w: width, h: Math.max(0, inputTop - headerBottom) };
  const available = chatArea.h - 2 * P.chatPad * u;

  // Largest scale at which everything fits.
  let scale: number = CHAT_SCALE.max;
  let plan = planMessages(layer, width, u * scale, u, textW);
  while (plan.total > available && scale - CHAT_SCALE.step >= CHAT_SCALE.min - 1e-9) {
    scale = Math.round((scale - CHAT_SCALE.step) * 1000) / 1000;
    plan = planMessages(layer, width, u * scale, u, textW);
  }
  const fits = plan.total <= available;

  const shapes: ChatShape[] = [{ kind: 'path', d: `M0 0 H${r1(width)} V${r1(height)} H0 Z`, fill: t.wallpaper }];

  // Conversation, bottom-anchored. Drawn before the bars so an overflow hides under the header.
  const bubbles: ChatBox[] = [];
  let y = inputTop - P.chatPad * u - plan.total;
  plan.chip.draw(width / 2, y, shapes);
  y += plan.chip.h + plan.chipGap;
  plan.items.forEach((m, i) => {
    if (i > 0) y += plan.gaps[i - 1]!;
    const x = m.item.from === 'a' ? P.side * u : width - P.side * u - m.w;
    m.draw(x, y, shapes);
    bubbles.push({ x, y, w: m.w, h: m.h });
    y += m.h;
  });

  drawStatusBar(layer, width, u, shapes);
  drawHeader(layer, width, statusH, u, shapes, textW);
  drawInputBar(layer, width, height, inputTop, u, shapes);

  return { width, height, shapes, bubbles, chatArea, scale, fits };
}

function planMessages(
  layer: ChatLayer,
  width: number,
  s: number,
  u: number,
  textW: (s: string, size: number, weight: ChatWeight) => number,
): { items: Measured[]; gaps: number[]; chip: { h: number; draw: (cx: number, y: number, out: ChatShape[]) => void }; chipGap: number; total: number } {
  const t = CHAT_THEMES[layer.theme];
  const font = P.font * s;
  const lineH = font * P.line;
  const padX = P.padX * s;
  const padY = P.padY * s;
  const radius = P.radius * s;
  const tail = P.tail * s;
  const timeFont = P.timeFont * s;
  const maxBubble = Math.min(width * P.maxBubble, width - 2 * P.side * u);
  const maxText = maxBubble - 2 * padX;

  // Date chip ("Today").
  const chipFont = P.chipFont * s;
  const chipW = textW(layer.words.today, chipFont, 500) + 2 * 12 * s;
  const chipH = chipFont + 2 * 6 * s;
  const chip = {
    h: chipH,
    draw: (cx: number, y: number, out: ChatShape[]) => {
      out.push({ kind: 'path', d: roundedRectPath(cx - chipW / 2, y, chipW, chipH, 7 * s), fill: t.chip });
      out.push({ kind: 'text', text: layer.words.today, x: cx, y: y + chipH / 2, size: chipFont, weight: 500, color: t.chipText, align: 'center' });
    },
  };

  const items: Measured[] = layer.messages.map((item, i) => {
    const mine = item.from === 'b';
    const prev = layer.messages[i - 1];
    const tailSide = !prev || prev.from !== item.from ? item.from : null;
    const time = item.time ?? layer.time;
    const metaW = textW(time, timeFont, 400) + (mine ? P.tickW * s + 3 * s : 0);
    const fill = mine ? t.me : t.friend;

    const meta = (right: number, cy: number, out: ChatShape[]) => {
      if (mine) {
        out.push({ kind: 'path', d: ticksPath(right - (P.tickW * s) / 2, cy, P.tickW * s), stroke: t.ticks, lineWidth: 1.5 * s });
        right -= P.tickW * s + 3 * s;
      }
      out.push({ kind: 'text', text: time, x: right, y: cy, size: timeFont, weight: 400, color: mine && layer.theme === 'dark' ? '#A9C9C1' : t.time, align: 'right' });
    };

    if (item.kind === 'photo') {
      const pad = P.photoPad * s;
      const photoW = Math.min(P.photoW * s, maxBubble - 2 * pad);
      const photoH = (photoW * 4) / 3;
      const w = photoW + 2 * pad;
      const h = photoH + 2 * pad;
      return {
        item,
        w,
        h,
        draw: (x, y, out) => {
          out.push({ kind: 'path', d: bubblePath({ x, y, w, h }, radius, tail, tailSide), fill });
          out.push({ kind: 'photo', x: r1(x + pad), y: r1(y + pad), w: r1(photoW), h: r1(photoH), radius: r1(radius * 0.8) });
          // The time sits on the photo in white, on a soft dark chip (as messaging apps do).
          const chipW = metaW + 12 * s;
          const chipH = timeFont * 1.7;
          const right = x + pad + photoW - 6 * s;
          const bottom = y + pad + photoH - 6 * s;
          out.push({ kind: 'path', d: roundedRectPath(right - chipW, bottom - chipH, chipW, chipH, chipH / 2), fill: 'rgba(0,0,0,0.38)' });
          const cy = bottom - chipH / 2;
          let tx = right - 6 * s;
          if (mine) {
            out.push({ kind: 'path', d: ticksPath(tx - (P.tickW * s) / 2, cy, P.tickW * s), stroke: '#FFFFFF', lineWidth: 1.5 * s });
            tx -= P.tickW * s + 3 * s;
          }
          out.push({ kind: 'text', text: time, x: tx, y: cy, size: timeFont, weight: 400, color: '#FFFFFF', align: 'right' });
        },
      };
    }

    if (item.kind === 'attachment') {
      const cardPad = P.cardPad * s;
      const cardW = Math.min(P.cardW * s, maxBubble - 2 * cardPad);
      const tile = P.tile * s;
      const titleFont = P.titleFont * s;
      const valueFont = P.valueFont * s;
      const textLeft = 10 * s + tile + 10 * s;
      const titleMax = cardW - textLeft - 10 * s;
      const titleLines = wrapChatText(item.title, titleMax, (x) => textW(x, titleFont, 600)).slice(0, 2);
      const textBlock = titleLines.length * titleFont * 1.25 + valueFont * 1.35;
      const cardH = Math.max(tile, textBlock) + 2 * 10 * s;
      const w = cardW + 2 * cardPad;
      const metaH = timeFont * 1.6;
      const h = cardPad + cardH + metaH + padY * 0.4;
      return {
        item,
        w,
        h,
        draw: (x, y, out) => {
          out.push({ kind: 'path', d: bubblePath({ x, y, w, h }, radius, tail, tailSide), fill });
          const cx = x + cardPad;
          const cy = y + cardPad;
          out.push({ kind: 'path', d: roundedRectPath(cx, cy, cardW, cardH, radius * 0.75), fill: mine ? t.cardMe : t.cardFriend });
          const tileY = cy + (cardH - tile) / 2;
          out.push({ kind: 'path', d: roundedRectPath(cx + 10 * s, tileY, tile, tile, 8 * s), fill: t.tile });
          out.push({ kind: 'icon', name: 'shopping-bag', x: cx + 10 * s + tile / 2, y: tileY + tile / 2, size: tile * 0.5, color: t.value });
          let ty = cy + (cardH - textBlock) / 2;
          for (const line of titleLines) {
            out.push({ kind: 'text', text: line, x: cx + textLeft, y: ty + (titleFont * 1.25) / 2, size: titleFont, weight: 600, color: t.bubbleText, align: 'left' });
            ty += titleFont * 1.25;
          }
          out.push({ kind: 'text', text: item.value, x: cx + textLeft, y: ty + (valueFont * 1.35) / 2, size: valueFont, weight: 700, color: t.value, align: 'left' });
          meta(x + w - padX, cy + cardH + metaH / 2, out);
        },
      };
    }

    const lines = wrapChatText(item.text, maxText, (x) => textW(x, font, 400));
    const widths = lines.map((l) => textW(l, font, 400));
    const widest = Math.max(...widths);
    const last = widths[widths.length - 1]!;
    const inline = last + P.metaGap * s + metaW <= maxText;
    const innerW = inline ? Math.max(widest, last + P.metaGap * s + metaW) : Math.max(widest, metaW);
    const metaRow = inline ? 0 : timeFont * 1.5;
    const w = innerW + 2 * padX;
    const h = lines.length * lineH + metaRow + 2 * padY;
    return {
      item,
      w,
      h,
      draw: (x, y, out) => {
        out.push({ kind: 'path', d: bubblePath({ x, y, w, h }, radius, tail, tailSide), fill });
        lines.forEach((line, li) => {
          out.push({ kind: 'text', text: line, x: x + padX, y: y + padY + lineH * (li + 0.5), size: font, weight: 400, color: t.bubbleText, align: 'left' });
        });
        // Time sits at the bottom right, on the last line or on its own row.
        meta(x + w - padX, y + h - padY - (inline ? lineH * 0.5 - timeFont * 0.25 : timeFont * 0.6), out);
      },
    };
  });

  const gaps = items.slice(1).map((m, i) => (m.item.from === items[i]!.item.from ? P.gapSame : P.gapOther) * s);
  const chipGap = P.chipGap * s;
  const total = chipH + chipGap + items.reduce((sum, m) => sum + m.h, 0) + gaps.reduce((a, b) => a + b, 0);
  return { items, gaps, chip, chipGap, total };
}

function drawStatusBar(layer: ChatLayer, width: number, u: number, out: ChatShape[]): void {
  const t = CHAT_THEMES[layer.theme];
  const cy = (P.statusH * u) / 2 + 2 * u;
  out.push({ kind: 'path', d: `M0 0 H${r1(width)} V${r1(P.statusH * u)} H0 Z`, fill: t.bar });
  out.push({ kind: 'text', text: layer.time, x: 54 * u, y: cy, size: 16 * u, weight: 600, color: t.text, align: 'center' });

  // Battery (right edge), signal bars left of it.
  const bw = 25 * u;
  const bh = 12 * u;
  const bx = width - 22 * u - bw;
  const by = cy - bh / 2;
  out.push({ kind: 'path', d: roundedRectPath(bx, by, bw, bh, 3.5 * u), stroke: t.muted, lineWidth: 1.2 * u });
  out.push({ kind: 'path', d: roundedRectPath(bx + bw + 1.5 * u, cy - 2 * u, 1.8 * u, 4 * u, 0.9 * u), fill: t.muted });
  const level = Math.max(0, Math.min(100, layer.battery)) / 100;
  if (level > 0) {
    const inner = (bw - 4 * u) * Math.max(level, 0.06);
    out.push({ kind: 'path', d: roundedRectPath(bx + 2 * u, by + 2 * u, inner, bh - 4 * u, 1.8 * u), fill: layer.battery <= 20 ? '#E5484D' : t.text });
  }
  const barW = 3 * u;
  for (let i = 0; i < 4; i++) {
    const h = (4 + i * 2.6) * u;
    const x = bx - 30 * u + i * (barW + 1.6 * u);
    out.push({ kind: 'path', d: roundedRectPath(x, cy + 5.5 * u - h, barW, h, 0.8 * u), fill: t.text });
  }
}

function drawHeader(
  layer: ChatLayer,
  width: number,
  top: number,
  u: number,
  out: ChatShape[],
  textW: (s: string, size: number, weight: ChatWeight) => number,
): void {
  const t = CHAT_THEMES[layer.theme];
  const h = P.headerH * u;
  const cy = top + h / 2;
  out.push({ kind: 'path', d: `M0 ${r1(top)} H${r1(width)} V${r1(top + h)} H0 Z`, fill: t.bar });
  out.push({ kind: 'path', d: `M0 ${r1(top + h - 0.6 * u)} H${r1(width)} V${r1(top + h)} H0 Z`, fill: layer.theme === 'light' ? '#E2E0DD' : '#2A363E' });
  out.push({ kind: 'icon', name: 'arrow-left', x: 22 * u, y: cy, size: 24 * u, color: t.text });

  const avatarR = 19 * u;
  const ax = 44 * u + avatarR;
  out.push({ kind: 'path', d: circlePath(ax, cy, avatarR), fill: layer.avatarColor });
  out.push({ kind: 'text', text: layer.avatarInitials.toUpperCase(), x: ax, y: cy, size: 15 * u, weight: 600, color: readableInk(layer.avatarColor), align: 'center' });

  // Name shrinks (never overflows) before the menu dots.
  const nameX = ax + avatarR + 12 * u;
  const nameMax = width - nameX - 40 * u;
  const nameSize = Math.min(17 * u, (17 * u * nameMax) / Math.max(1, textW(layer.contactName, 17 * u, 600)));
  out.push({ kind: 'text', text: layer.contactName, x: nameX, y: cy - 9 * u, size: nameSize, weight: 600, color: t.text, align: 'left' });
  out.push({ kind: 'text', text: layer.words.online, x: nameX, y: cy + 11 * u, size: 13 * u, weight: 400, color: t.muted, align: 'left' });

  for (let i = -1; i <= 1; i++) out.push({ kind: 'path', d: circlePath(width - 20 * u, cy + i * 6 * u, 2 * u), fill: t.text });
}

function drawInputBar(layer: ChatLayer, width: number, height: number, top: number, u: number, out: ChatShape[]): void {
  const t = CHAT_THEMES[layer.theme];
  out.push({ kind: 'path', d: `M0 ${r1(top)} H${r1(width)} V${r1(height)} H0 Z`, fill: t.bar });
  const fieldH = 42 * u;
  const fy = top + (P.inputH * u - fieldH) / 2;
  const btnR = fieldH / 2;
  const fx = 10 * u;
  const fw = width - fx - 2 * btnR - 18 * u;
  out.push({ kind: 'path', d: roundedRectPath(fx, fy, fw, fieldH, fieldH / 2), fill: t.field });
  out.push({ kind: 'text', text: layer.words.message, x: fx + 18 * u, y: fy + fieldH / 2, size: 16 * u, weight: 400, color: t.muted, align: 'left' });
  const bx = width - 10 * u - btnR;
  const by = fy + fieldH / 2;
  out.push({ kind: 'path', d: circlePath(bx, by, btnR), fill: t.accent });
  // Send arrow (paper plane).
  const a = 9 * u;
  out.push({ kind: 'path', d: `M${r1(bx - a + 1 * u)} ${r1(by - a)} L${r1(bx + a)} ${r1(by)} L${r1(bx - a + 1 * u)} ${r1(by + a)} L${r1(bx - a * 0.45)} ${r1(by)} Z`, fill: '#FFFFFF' });
  // Home indicator.
  const hw = 134 * u;
  out.push({ kind: 'path', d: roundedRectPath((width - hw) / 2, height - 9 * u - 5 * u, hw, 5 * u, 2.5 * u), fill: t.text });
}

/** Black or white initials, whichever reads better on the avatar colour. */
function readableInk(bg: string): string {
  const n = parseInt(bg.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  return lum > 0.4 ? '#111B21' : '#FFFFFF';
}
