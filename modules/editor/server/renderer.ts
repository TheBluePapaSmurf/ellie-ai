import { GlobalFonts, Path2D, createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import {
  FONT_FAMILIES,
  ICON_PATHS,
  TEXT_LAYOUT,
  layoutChat,
  roundedRectPath,
  type ChatLayer,
  type ChatWeight,
  type EditDocument,
  type IconName,
  type StickerLayer,
  type TextLayer,
} from '../contracts';
import { wrapText } from '../domain/default-layers';

const FONT_FILES: [family: string, file: string][] = [
  [FONT_FAMILIES.display, '@expo-google-fonts/bricolage-grotesque/400Regular/BricolageGrotesque_400Regular.ttf'],
  [FONT_FAMILIES.display, '@expo-google-fonts/bricolage-grotesque/600SemiBold/BricolageGrotesque_600SemiBold.ttf'],
  [FONT_FAMILIES.display, '@expo-google-fonts/bricolage-grotesque/700Bold/BricolageGrotesque_700Bold.ttf'],
  [FONT_FAMILIES.display, '@expo-google-fonts/bricolage-grotesque/800ExtraBold/BricolageGrotesque_800ExtraBold.ttf'],
  [FONT_FAMILIES.sans, '@expo-google-fonts/instrument-sans/400Regular/InstrumentSans_400Regular.ttf'],
  [FONT_FAMILIES.sans, '@expo-google-fonts/instrument-sans/500Medium/InstrumentSans_500Medium.ttf'],
  [FONT_FAMILIES.sans, '@expo-google-fonts/instrument-sans/600SemiBold/InstrumentSans_600SemiBold.ttf'],
  [FONT_FAMILIES.sans, '@expo-google-fonts/instrument-sans/700Bold/InstrumentSans_700Bold.ttf'],
  [FONT_FAMILIES.tiktok, '@expo-google-fonts/tiktok-sans/500Medium/TikTokSans_500Medium.ttf'],
  [FONT_FAMILIES.tiktok, '@expo-google-fonts/tiktok-sans/600SemiBold/TikTokSans_600SemiBold.ttf'],
  [FONT_FAMILIES.tiktok, '@expo-google-fonts/tiktok-sans/700Bold/TikTokSans_700Bold.ttf'],
  [FONT_FAMILIES.tiktok, '@expo-google-fonts/tiktok-sans/800ExtraBold/TikTokSans_800ExtraBold.ttf'],
];

/**
 * Emoji come from the system colour-emoji font (fonts-noto-color-emoji in docker/Dockerfile).
 * Skia only falls back to it when it is named; on Windows/macOS the system fallback still applies.
 */
const EMOJI_FALLBACK = ', "Noto Color Emoji"';

let fontsReady = false;
/** The same font files the browser loads, so server output matches the editor preview. */
function ensureFonts(): void {
  if (fontsReady) return;
  for (const [family, file] of FONT_FILES) GlobalFonts.registerFromPath(require.resolve(file), family);
  fontsReady = true;
}

let measurer: SKRSContext2D | null = null;
/** Text width in em (at font size 1) with the renderer's own fonts, so layouts wrap exactly like the render. */
export function measureEm(text: string, font: TextLayer['font'], weight: TextLayer['weight']): number {
  ensureFonts();
  measurer ??= createCanvas(8, 8).getContext('2d');
  measurer.font = `${weight} 100px "${FONT_FAMILIES[font]}"${EMOJI_FALLBACK}`;
  return measurer.measureText(text).width / 100;
}

/**
 * Renders stickers and text layers on top of the original image. Layout rules (fractions of the image, em-based
 * padding, line height) are the shared TEXT_LAYOUT constants used by the browser editor too.
 */
export async function renderEdit(
  base: Buffer,
  document: EditDocument,
  output: 'image/png' | 'image/jpeg',
): Promise<{ data: Buffer; mimeType: string }> {
  ensureFonts();
  const image = await loadImage(base);
  const { width, height } = image;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  if (document.chat) drawChat(ctx, document.chat, width, height, null);
  // Stickers first, so text always stays on top and readable.
  for (const sticker of document.stickers ?? []) drawSticker(ctx, sticker, width, height);
  for (const layer of document.layers) drawLayer(ctx, layer, width, height);
  const data = output === 'image/jpeg' ? await canvas.encode('jpeg', 92) : await canvas.encode('png');
  return { data, mimeType: output };
}

/** Chat text is measured in the chat font (Instrument Sans), exactly as drawn. */
export const measureChatEm = (text: string, weight: ChatWeight): number => measureEm(text, 'sans', weight);

/**
 * A complete chat screenshot from a blank canvas (no image model, no credits): the layout from
 * contracts/chat.ts drawn at width × height, as PNG.
 */
export async function renderChatScreen(layer: ChatLayer, width: number, height: number, photo?: Buffer): Promise<Buffer> {
  ensureFonts();
  const canvas = createCanvas(Math.round(width), Math.round(height));
  drawChat(canvas.getContext('2d'), layer, canvas.width, canvas.height, photo ? await loadImage(photo) : null);
  return canvas.toBuffer('image/png');
}

/** Draws the shared chat layout: the browser editor draws the same shapes as SVG. */
function drawChat(ctx: SKRSContext2D, layer: ChatLayer, width: number, height: number, photo: Awaited<ReturnType<typeof loadImage>> | null): void {
  const drawing = layoutChat(layer, width, height, measureChatEm);
  ctx.save();
  for (const shape of drawing.shapes) {
    if (shape.kind === 'path') {
      const path = new Path2D(shape.d);
      if (shape.fill) {
        ctx.fillStyle = shape.fill;
        ctx.fill(path);
      }
      if (shape.stroke) {
        ctx.strokeStyle = shape.stroke;
        ctx.lineWidth = shape.lineWidth ?? 1;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(path);
      }
    } else if (shape.kind === 'text') {
      ctx.font = `${shape.weight} ${shape.size}px "${FONT_FAMILIES.sans}"${EMOJI_FALLBACK}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = shape.align;
      ctx.fillStyle = shape.color;
      ctx.fillText(shape.text, shape.x, shape.y);
    } else if (shape.kind === 'photo') {
      ctx.save();
      ctx.clip(new Path2D(roundedRectPath(shape.x, shape.y, shape.w, shape.h, shape.radius)));
      if (photo) {
        // Cover: fill the box, crop the overflow around the centre.
        const scale = Math.max(shape.w / photo.width, shape.h / photo.height);
        const w = photo.width * scale;
        const h = photo.height * scale;
        ctx.drawImage(photo, shape.x + (shape.w - w) / 2, shape.y + (shape.h - h) / 2, w, h);
      } else {
        ctx.fillStyle = '#C9CED3';
        ctx.fillRect(shape.x, shape.y, shape.w, shape.h);
      }
      ctx.restore();
    } else {
      drawIcon(ctx, shape.name, { x: shape.x, y: shape.y, size: shape.size, rotation: 0 }, shape.color, false, null, 0);
    }
  }
  ctx.restore();
}

const SHADOW = 'rgba(0,0,0,0.35)';

/** Stands in for the icon while wrapping: glued to the first (before) or last (after) word, as in the browser. */
const ICON_MARK = '';

function drawLayer(ctx: SKRSContext2D, layer: TextLayer, width: number, height: number): void {
  const fontSize = layer.size * height;
  const lineHeight = fontSize * TEXT_LAYOUT.lineHeight;
  const padX = layer.background ? fontSize * TEXT_LAYOUT.padX : 0;
  const padY = layer.background ? fontSize * TEXT_LAYOUT.padY : 0;
  const iconSize = layer.icon ? fontSize * TEXT_LAYOUT.icon : 0;
  const iconSpace = layer.icon ? iconSize + fontSize * TEXT_LAYOUT.iconGap : 0;
  const outline = layer.outline ? fontSize * (layer.outlineWidth ?? TEXT_LAYOUT.outline) : 0;
  ctx.font = `${layer.weight} ${fontSize}px "${FONT_FAMILIES[layer.font]}"${EMOJI_FALLBACK}`;
  ctx.textBaseline = 'middle';

  const text = layer.icon?.position === 'before' ? ICON_MARK + layer.text : layer.icon?.position === 'after' ? layer.text + ICON_MARK : layer.text;
  const measure = (s: string) => ctx.measureText(s.replace(ICON_MARK, '')).width + (s.includes(ICON_MARK) ? iconSpace : 0);
  const lines = wrapText(text, layer.width * width - padX * 2, measure);
  const widths = lines.map(measure);
  const textWidth = Math.max(...widths);
  const boxW = textWidth + padX * 2;
  const boxH = lines.length * lineHeight + padY * 2;
  const cx = layer.x * width;
  const cy = layer.y * height;
  const left = cx - boxW / 2;
  const top = cy - boxH / 2;

  if (layer.background) {
    ctx.fillStyle = layer.background;
    ctx.beginPath();
    ctx.roundRect(left, top, boxW, boxH, Math.min(fontSize * TEXT_LAYOUT.radius, boxH / 2));
    ctx.fill();
  }
  // Readability on busy photos: a soft shadow (by default only when there is no box).
  if (layer.shadow ?? !layer.background) setShadow(ctx, fontSize * 0.25, fontSize * 0.04);

  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  lines.forEach((raw, i) => {
    const y = top + padY + lineHeight * (i + 0.5);
    const lineWidth = widths[i]!;
    const start = layer.align === 'left' ? left + padX : layer.align === 'right' ? left + padX + textWidth - lineWidth : cx - lineWidth / 2;
    const hasIcon = raw.includes(ICON_MARK);
    const line = raw.replace(ICON_MARK, '');
    const textX = hasIcon && layer.icon?.position === 'before' ? start + iconSpace : start;
    if (outline) {
      // Stroke first and fill on top: the visible outline is half the stroke (as CSS paint-order: stroke).
      ctx.strokeStyle = layer.outline!;
      ctx.lineWidth = outline;
      ctx.strokeText(line, textX, y);
    }
    ctx.fillStyle = layer.color;
    ctx.fillText(line, textX, y);
    const w = ctx.measureText(line).width;
    if (layer.strike) {
      // Same thickness as the browser editor's text-decoration (STRIKE_EM).
      ctx.fillRect(textX, y - (fontSize * TEXT_LAYOUT.strike) / 2, w, fontSize * TEXT_LAYOUT.strike);
    }
    if (hasIcon && layer.icon) {
      const iconLeft = layer.icon.position === 'before' ? start : textX + w + fontSize * TEXT_LAYOUT.iconGap;
      drawIcon(ctx, layer.icon.name, { x: iconLeft + iconSize / 2, y, size: iconSize, rotation: 0 }, layer.color, false, layer.outline ?? null, outline);
    }
  });
  clearShadow(ctx);
}

function drawSticker(ctx: SKRSContext2D, sticker: StickerLayer, width: number, height: number): void {
  const size = sticker.size * height;
  if (sticker.shadow) setShadow(ctx, size * 0.08, size * 0.015);
  drawIcon(ctx, sticker.shape, { x: sticker.x * width, y: sticker.y * height, size, rotation: sticker.rotation }, sticker.color, Boolean(sticker.filled), null, 0);
  clearShadow(ctx);
}

/** A Lucide shape (24-unit box) centred on (x, y): the same path the browser draws as SVG. */
function drawIcon(
  ctx: SKRSContext2D,
  name: IconName,
  at: { x: number; y: number; size: number; rotation: number },
  color: string,
  filled: boolean,
  outlineColor: string | null,
  outlinePx: number,
): void {
  const unit = at.size / 24;
  const path = new Path2D(ICON_PATHS[name]);
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate((at.rotation * Math.PI) / 180);
  ctx.scale(unit, unit);
  ctx.translate(-12, -12);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (outlineColor && outlinePx > 0) {
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = TEXT_LAYOUT.iconStroke + outlinePx / unit;
    ctx.stroke(path);
  }
  if (filled) {
    ctx.fillStyle = color;
    ctx.fill(path);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = TEXT_LAYOUT.iconStroke;
  ctx.stroke(path);
  ctx.restore();
}

function setShadow(ctx: SKRSContext2D, blur: number, offsetY: number): void {
  ctx.shadowColor = SHADOW;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = offsetY;
}

function clearShadow(ctx: SKRSContext2D): void {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}
