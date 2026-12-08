import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { solidPng } from '@ellie/ai-providers';
import { ChatLayer, EditDocument, layoutChat, wrapChatText, type ChatLayer as ChatLayerType } from '../contracts';
import { measureChatEm, renderChatScreen, renderEdit } from '../server/renderer';

const W = 1080;
const H = 1920;

const base: ChatLayerType = {
  type: 'chat',
  theme: 'light',
  contactName: 'Sanne',
  avatarInitials: 'S',
  avatarColor: '#E8A33D',
  time: '20:14',
  battery: 64,
  words: { online: 'online', today: 'Vandaag', message: 'Bericht' },
  messages: [
    { from: 'a', text: 'Huh, jouw huid ziet er echt anders uit de laatste tijd. Wat doe je?? 👀' },
    { from: 'b', text: 'Haha je merkt het dus 😄 Nieuw serum, 2 weken nu' },
    { from: 'b', kind: 'attachment', title: 'Glow Serum met vitamine C – 30 ml', value: '€24,99' },
    { from: 'a', text: 'Serieus, maar 25 euro?' },
    { from: 'b', text: 'Ja! Zit gewoon in het winkelmandje 🛒', time: '20:16' },
  ],
};

const longText = 'Dit is een heel lang bericht dat zo veel mogelijk ruimte inneemt, zodat we zeker weten dat zes van deze berichten nog passen!!';
const sixLong: ChatLayerType = {
  ...base,
  messages: Array.from({ length: 6 }, (_, i) => ({ from: i % 2 ? 'b' : 'a', text: longText.slice(0, 110) }) as const),
};

const inside = (b: { x: number; y: number; w: number; h: number }, a: { x: number; y: number; w: number; h: number }) =>
  b.x >= a.x - 0.01 && b.y >= a.y - 0.01 && b.x + b.w <= a.x + a.w + 0.01 && b.y + b.h <= a.y + a.h + 0.01;

describe('ChatLayer contract', () => {
  it('accepts a chat and refuses too few or too many messages', () => {
    expect(ChatLayer.safeParse(base).success).toBe(true);
    expect(ChatLayer.safeParse({ ...base, messages: base.messages.slice(0, 1) }).success).toBe(false);
    expect(ChatLayer.safeParse({ ...base, messages: [...base.messages, ...base.messages] }).success).toBe(false);
    expect(ChatLayer.safeParse({ ...base, messages: [{ from: 'a', text: 'x'.repeat(111) }, base.messages[1]] }).success).toBe(false);
    expect(ChatLayer.safeParse({ ...base, time: '24:00' }).success).toBe(false);
  });

  it('fits in an edit document (one chat at most, as a single field)', () => {
    expect(EditDocument.safeParse({ version: 1, layers: [], chat: base }).success).toBe(true);
  });
});

describe('layoutChat', () => {
  it('keeps every bubble inside the image and the chat area, in order', () => {
    const drawing = layoutChat(base, W, H, measureChatEm);
    expect(drawing.fits).toBe(true);
    expect(drawing.bubbles).toHaveLength(base.messages.length);
    for (const bubble of drawing.bubbles) {
      expect(bubble.x).toBeGreaterThanOrEqual(0);
      expect(bubble.x + bubble.w).toBeLessThanOrEqual(W);
      expect(inside(bubble, drawing.chatArea)).toBe(true);
    }
    for (let i = 1; i < drawing.bubbles.length; i++) expect(drawing.bubbles[i]!.y).toBeGreaterThan(drawing.bubbles[i - 1]!.y);
    // Contact on the left, the owner on the right.
    expect(drawing.bubbles[0]!.x).toBeLessThan(W / 4);
    expect(drawing.bubbles[1]!.x + drawing.bubbles[1]!.w).toBeGreaterThan(W * 0.9);
  });

  it('fits six long messages by shrinking the text', () => {
    const short = layoutChat({ ...base, messages: base.messages.slice(0, 2) }, W, H, measureChatEm);
    const drawing = layoutChat(sixLong, W, H, measureChatEm);
    expect(drawing.fits).toBe(true);
    expect(drawing.scale).toBeLessThan(short.scale);
    for (const bubble of drawing.bubbles) expect(inside(bubble, drawing.chatArea)).toBe(true);
  });

  it('never lets text leave its bubble', () => {
    for (const layer of [base, sixLong, { ...base, theme: 'dark' as const }]) {
      const drawing = layoutChat(layer, W, H, measureChatEm);
      const texts = drawing.shapes.filter((s) => s.kind === 'text');
      for (const bubble of drawing.bubbles) {
        for (const t of texts) {
          if (t.y < bubble.y || t.y > bubble.y + bubble.h) continue;
          const width = measureChatEm(t.text, t.weight) * t.size;
          const left = t.align === 'left' ? t.x : t.align === 'right' ? t.x - width : t.x - width / 2;
          if (left + width < bubble.x || left > bubble.x + bubble.w) continue; // another bubble's row
          expect(left).toBeGreaterThanOrEqual(bubble.x - 0.5);
          expect(left + width).toBeLessThanOrEqual(bubble.x + bubble.w + 0.5);
        }
      }
    }
  });

  it('breaks a word that is wider than the bubble', () => {
    const measure = (s: string) => s.length * 10;
    const lines = wrapChatText('kort ' + 'x'.repeat(50), 120, measure);
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(120);
    expect(lines.join('')).toBe('kort' + 'x'.repeat(50));
  });

  it('scales with the image (same layout at every resolution)', () => {
    const big = layoutChat(base, W, H, measureChatEm);
    const small = layoutChat(base, W / 2, H / 2, measureChatEm);
    expect(small.scale).toBe(big.scale);
    expect(small.bubbles[0]!.w).toBeCloseTo(big.bubbles[0]!.w / 2, 0);
  });
});

describe('renderChatScreen', () => {
  const samples = process.env.CHAT_SAMPLES_DIR;

  it.each(['light', 'dark'] as const)('renders a %s chat screenshot as PNG', async (theme) => {
    const png = await renderChatScreen({ ...base, theme }, W, H);
    const meta = await sharp(png).metadata();
    expect(meta).toMatchObject({ format: 'png', width: W, height: H });
    const stats = await sharp(png).stats();
    // Not a blank wallpaper: bubbles and text add contrast.
    expect(stats.channels[0]!.stdev).toBeGreaterThan(10);
    if (samples) {
      mkdirSync(samples, { recursive: true });
      writeFileSync(join(samples, `chat-${theme}.png`), png);
      writeFileSync(join(samples, `chat-${theme}-six-long.png`), await renderChatScreen({ ...sixLong, theme }, W, H));
    }
  });

  it('draws a chat layer of an edit document over the image', async () => {
    const original = solidPng(540, 960, [255, 0, 0]);
    const { data } = await renderEdit(original, { version: 1, layers: [], chat: base }, 'image/png');
    const { data: pixel } = await sharp(data).extract({ left: 270, top: 500, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect(pixel[1]).toBeGreaterThan(100); // the red photo is covered by the chat
  });

  it('draws a shared photo inside its bubble, the picture cropped to fill it', async () => {
    const red = await sharp({ create: { width: 900, height: 1600, channels: 3, background: '#E02020' } }).png().toBuffer();
    const layer: ChatLayer = { ...base, messages: [{ from: 'a', text: 'Kijk wat ik zag' }, { from: 'a', kind: 'photo' }, { from: 'b', text: 'Haha nee' }] };
    const drawing = layoutChat(layer, W, H, () => 0.5);
    const photo = drawing.shapes.find((s) => s.kind === 'photo');
    expect(photo).toBeDefined();
    const box = photo as Extract<typeof photo, { kind: 'photo' }>;
    expect(box.h / box.w).toBeCloseTo(4 / 3, 2);
    const png = await renderChatScreen(layer, W, H, red);
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => data[(Math.round(y) * info.width + Math.round(x)) * info.channels]!;
    expect(at(box.x + box.w / 2, box.y + box.h / 3)).toBeGreaterThan(200);
    if (samples) writeFileSync(join(samples, 'chat-photo.png'), png);
  });
});
