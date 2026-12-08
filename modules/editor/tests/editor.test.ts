import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { solidPng } from '@ellie/ai-providers';
import { loadSeedPresets } from '@ellie/mod-prompt-library/server';
import { SafeAreaData, TypographyData } from '@ellie/mod-prompt-library/contracts';
import { EditDocument } from '../contracts';
import { defaultLayers, wrapText, type TypographyStyle } from '../domain/default-layers';
import { renderEdit } from '../server/renderer';

const presets = loadSeedPresets();
const styles: TypographyStyle[] = presets
  .filter((p) => p.category === 'typography')
  .map((p) => ({ key: p.key, data: TypographyData.parse(p.data) }));
const tiktok = SafeAreaData.parse(presets.find((p) => p.key === 'tiktok-9-16')!.data);

describe('defaultLayers', () => {
  it('creates one styled layer per text, inside the safe area', () => {
    const layers = defaultLayers({ headline: 'Glow in 7 days', price: '€19,99' }, styles, tiktok);
    expect(layers.map((l) => l.role)).toEqual(['headline', 'price']);
    for (const layer of layers) {
      expect(layer.x).toBeGreaterThanOrEqual(tiktok.safeArea.x);
      expect(layer.y).toBeGreaterThanOrEqual(tiktok.safeArea.y);
      expect(layer.y).toBeLessThanOrEqual(tiktok.safeArea.y + tiktok.safeArea.h);
    }
    expect(layers[0]!.font).toBe('display');
    expect(layers[1]!.background).toBe('#F5B841');
    expect(EditDocument.safeParse({ version: 1, layers }).success).toBe(true);
  });

  it('uses the house-style colours when the product has them, always readable', () => {
    const palette = { primary: '#2F5D3A', secondary: '#C9B27C', accent: '#F2C14E', text: '#1B1B1B', background: '#F3EEE3' };
    const [headline, price, cta] = defaultLayers({ headline: 'Perfect schuim', price: '€24,99', cta: 'Shop nu' }, styles, tiktok, palette);
    expect(headline).toMatchObject({ color: '#1B1B1B', background: '#F3EEE3' });
    expect(price).toMatchObject({ background: '#F2C14E', color: '#111111' });
    expect(cta).toMatchObject({ background: '#2F5D3A', color: '#FFFFFF' });
  });

  it('stacks a deal badge and the crossed-out old price above the price, inside the safe area', () => {
    const layers = defaultLayers({ deal: '-25%', wasPrice: '€20', price: '€15' }, styles, tiktok);
    const [price, was, deal] = layers;
    expect(layers.map((l) => l.role)).toEqual(['price', 'was-price', 'deal']);
    expect(was).toMatchObject({ text: '€20', strike: true, background: null });
    expect(was!.size).toBeLessThan(price!.size);
    expect(deal).toMatchObject({ text: '-25%', background: '#E11D48', color: '#FFFFFF' });
    expect(was!.y).toBeLessThan(price!.y);
    expect(deal!.y).toBeLessThan(was!.y);
    for (const layer of layers) expect(layer.y).toBeGreaterThanOrEqual(tiktok.safeArea.y);
    expect(EditDocument.safeParse({ version: 1, layers }).success).toBe(true);
  });

  it('renders a crossed-out price', async () => {
    const base = solidPng(200, 200, [255, 255, 255]);
    const layer = { id: 'was', text: 'EEEE', role: 'was-price' as const, x: 0.5, y: 0.5, width: 0.9, font: 'sans' as const, weight: 700 as const, size: 0.1, color: '#000000', background: null, align: 'center' as const };
    const plain = await renderEdit(base, { version: 1, layers: [layer] }, 'image/png');
    const struck = await renderEdit(base, { version: 1, layers: [{ ...layer, strike: true }] }, 'image/png');
    const dark = async (png: Buffer) => {
      const { data } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
      return data.filter((v) => v < 128).length;
    };
    expect(await dark(struck.data)).toBeGreaterThan(await dark(plain.data));
  });

  it('skips empty texts', () => {
    expect(defaultLayers({ headline: '  ' }, styles, tiktok)).toEqual([]);
  });
});

describe('wrapText', () => {
  const measure = (s: string) => s.length * 10;
  it('wraps on word boundaries and keeps explicit line breaks', () => {
    expect(wrapText('one two three four', 100, measure)).toEqual(['one two', 'three four']);
    expect(wrapText('one two three four', 90, measure)).toEqual(['one two', 'three', 'four']);
    expect(wrapText('a\nb', 1000, measure)).toEqual(['a', 'b']);
    expect(wrapText('supercalifragilistic', 50, measure)).toEqual(['supercalifragilistic']);
  });

  it('never puts an emoji on a line of its own', () => {
    expect(wrapText('Klik op het winkelmandje 🛒', 240, measure)).toEqual(['Klik op het', 'winkelmandje 🛒']);
  });
});

describe('renderEdit', () => {
  it('draws text layers on the original at full resolution', async () => {
    const base = solidPng(576, 1024, [40, 120, 110]);
    const layers = defaultLayers({ headline: 'Whisk like a pro', price: '€24,95' }, styles, tiktok);
    const out = await renderEdit(base, { version: 1, layers }, 'image/png');
    const meta = await sharp(out.data).metadata();
    expect([meta.width, meta.height, out.mimeType]).toEqual([576, 1024, 'image/png']);

    // The badge background must appear in its top padding (above the glyphs, below the box edge).
    const price = layers.find((l) => l.role === 'price')!;
    const fontPx = price.size * 1024;
    const { data } = await sharp(out.data)
      .extract({ left: Math.round(price.x * 576) - 2, top: Math.round(price.y * 1024 - fontPx * 0.7), width: 4, height: 4 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]]).toEqual([0xf5, 0xb8, 0x41]);
  });
});

describe('outline, icons and stickers', () => {
  const base = solidPng(200, 200, [255, 255, 255]);
  const layer = { id: 't', text: 'EE', role: 'custom' as const, x: 0.5, y: 0.5, width: 0.9, font: 'sans' as const, weight: 700 as const, size: 0.1, color: '#FFFFFF', background: null, align: 'center' as const, shadow: false };
  const count = async (png: Buffer, test: (r: number, g: number, b: number) => boolean) => {
    const { data } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let n = 0;
    for (let i = 0; i < data.length; i += 3) if (test(data[i]!, data[i + 1]!, data[i + 2]!)) n++;
    return n;
  };
  const red = (r: number, g: number, b: number) => r > 200 && g < 60 && b < 60;

  it('draws an outline in its own colour, and none without it', async () => {
    const none = await renderEdit(base, { version: 1, layers: [layer] }, 'image/png');
    const outlined = await renderEdit(base, { version: 1, layers: [{ ...layer, outline: '#FF0000', outlineWidth: 0.2 }] }, 'image/png');
    expect(await count(none.data, red)).toBe(0);
    expect(await count(outlined.data, red)).toBeGreaterThan(50);
  });

  it('adds an icon beside the text', async () => {
    const plain = await renderEdit(base, { version: 1, layers: [{ ...layer, color: '#FF0000' }] }, 'image/png');
    const withIcon = await renderEdit(base, { version: 1, layers: [{ ...layer, color: '#FF0000', icon: { name: 'check', position: 'before' } }] }, 'image/png');
    expect(await count(withIcon.data, red)).toBeGreaterThan(await count(plain.data, red));
  });

  it('draws stickers, filled or as outline, and validates them', async () => {
    const sticker = { id: 's', shape: 'star' as const, x: 0.5, y: 0.5, size: 0.5, rotation: 15, color: '#FF0000' };
    const line = await renderEdit(base, { version: 1, layers: [], stickers: [sticker] }, 'image/png');
    const filled = await renderEdit(base, { version: 1, layers: [], stickers: [{ ...sticker, filled: true }] }, 'image/png');
    expect(await count(line.data, red)).toBeGreaterThan(100);
    expect(await count(filled.data, red)).toBeGreaterThan(await count(line.data, red));
    expect(EditDocument.safeParse({ version: 1, layers: [], stickers: [{ ...sticker, shape: 'unicorn' }] }).success).toBe(false);
  });
});
