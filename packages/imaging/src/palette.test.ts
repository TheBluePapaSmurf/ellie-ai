import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { colorDistance, contrastRatio, hexToRgb, readableOn } from '@ellie/core';
import { extractPalette } from './palette';

/** A white "studio" photo with a big orange can and a smaller dark-green label stripe. */
async function productPhoto(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">
    <rect width="400" height="400" fill="#FFFFFF"/>
    <rect x="120" y="60" width="160" height="280" fill="#F07A1A"/>
    <rect x="120" y="180" width="160" height="50" fill="#1E4D2B"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

describe('extractPalette', () => {
  it('finds the product colours and ignores the white background', async () => {
    const palette = await extractPalette(await productPhoto());
    expect(palette.length).toBeGreaterThanOrEqual(2);
    expect(colorDistance(hexToRgb(palette[0]!.hex), hexToRgb('#F07A1A'))).toBeLessThan(25);
    expect(palette.some((c) => colorDistance(hexToRgb(c.hex), hexToRgb('#1E4D2B')) < 25)).toBe(true);
    expect(palette.every((c) => colorDistance(hexToRgb(c.hex), [255, 255, 255]) > 60)).toBe(true);
    expect(palette[0]!.share).toBeGreaterThan(palette[1]!.share);
  });

  it('treats a coloured photo-studio background as background', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#7FA8D6"/><circle cx="150" cy="150" r="70" fill="#C2185B"/></svg>`;
    const palette = await extractPalette(await sharp(Buffer.from(svg)).png().toBuffer());
    expect(colorDistance(hexToRgb(palette[0]!.hex), hexToRgb('#C2185B'))).toBeLessThan(25);
    expect(palette.some((c) => colorDistance(hexToRgb(c.hex), hexToRgb('#7FA8D6')) < 40)).toBe(false);
  });
});

describe('colour helpers', () => {
  it('measures contrast and picks readable text', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(readableOn('#F07A1A')).toBe('#111111');
    expect(readableOn('#1E4D2B')).toBe('#FFFFFF');
  });
});
