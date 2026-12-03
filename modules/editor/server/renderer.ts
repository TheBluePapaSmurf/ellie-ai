import { GlobalFonts, createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import { FONT_FAMILIES, TEXT_LAYOUT, type EditDocument, type TextLayer } from '../contracts';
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
];

let fontsReady = false;
/** The same font files the browser loads, so server output matches the editor preview. */
function ensureFonts(): void {
  if (fontsReady) return;
  for (const [family, file] of FONT_FILES) GlobalFonts.registerFromPath(require.resolve(file), family);
  fontsReady = true;
}

/**
 * Renders text layers on top of the original image. Layout rules (fractions of the image, em-based
 * padding, line height) are the shared TEXT_LAYOUT constants used by the browser editor too.
 */
export async function renderEdit(
  base: Buffer,
  document: EditDocument,
  output: 'image/png' | 'image/jpeg',
): Promise<{ data: Buffer; mimeType: string }> {
  ensureFonts();
  const image = await loadImage(base);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  for (const layer of document.layers) drawLayer(ctx, layer, image.width, image.height);
  const data = output === 'image/jpeg' ? await canvas.encode('jpeg', 92) : await canvas.encode('png');
  return { data, mimeType: output };
}

function drawLayer(ctx: SKRSContext2D, layer: TextLayer, width: number, height: number): void {
  const fontSize = layer.size * height;
  const lineHeight = fontSize * TEXT_LAYOUT.lineHeight;
  const padX = layer.background ? fontSize * TEXT_LAYOUT.padX : 0;
  const padY = layer.background ? fontSize * TEXT_LAYOUT.padY : 0;
  ctx.font = `${layer.weight} ${fontSize}px "${FONT_FAMILIES[layer.font]}"`;
  ctx.textBaseline = 'middle';

  const maxText = layer.width * width - padX * 2;
  const lines = wrapText(layer.text, maxText, (s) => ctx.measureText(s).width);
  const textWidth = Math.max(...lines.map((l) => ctx.measureText(l).width));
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
  } else {
    // Readability on busy photos without a box: a soft shadow.
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = fontSize * 0.25;
    ctx.shadowOffsetY = fontSize * 0.04;
  }

  ctx.fillStyle = layer.color;
  ctx.textAlign = layer.align;
  const x = layer.align === 'left' ? left + padX : layer.align === 'right' ? left + boxW - padX : cx;
  lines.forEach((line, i) => {
    const y = top + padY + lineHeight * (i + 0.5);
    ctx.fillText(line, x, y);
    if (layer.strike) {
      // Same thickness as the browser editor's text-decoration (STRIKE_EM).
      const w = ctx.measureText(line).width;
      const start = layer.align === 'left' ? x : layer.align === 'right' ? x - w : x - w / 2;
      ctx.fillRect(start, y - (fontSize * TEXT_LAYOUT.strike) / 2, w, fontSize * TEXT_LAYOUT.strike);
    }
  });
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}
