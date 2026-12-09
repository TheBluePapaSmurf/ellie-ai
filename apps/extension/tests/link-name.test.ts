import { describe, expect, it } from 'vitest';
import { cleanLinkName } from '../src/studio/link-name';

describe('cleanLinkName', () => {
  it.each([
    ['🔥 Sportlegging® ™ (zwart)!', 'Sportlegging zwart'],
    ['“Luxe” \'Badjas\' "XL"', 'Luxe Badjas XL'],
    ['Crème brûlée geurkaars', 'Crème brûlée geurkaars'],
    ['Achaté Vlekkenreiniger PRO$®™', 'Achaté Vlekkenreiniger PRO'],
    ['𝐒𝐮𝐩𝐞𝐫 Ｓｏｆｔ deken', 'Super Soft deken'],
    ['Thermosfles – RVS/Bamboe & Glas', 'Thermosfles RVS Bamboe Glas'],
    ['Kussen\nmet\tvulling​', 'Kussen met vulling'],
    ['Haarband. Zacht , elastisch', 'Haarband Zacht elastisch'],
    ['Яблоко Appel 苹果', 'Appel'],
    ['Straße Großpack', 'Straße Großpack'],
    ['#1 Best $$$ deal ~ ^ | < > { } [ ] @ * ? %', '1 Best deal'],
    ['HEREN SHIRT XL', 'Heren shirt XL'],
    ['DAMES T-SHIRT 2XL KATOEN', 'Dames t shirt 2XL katoen'],
    ['Nike Air MAX', 'Nike Air MAX'],
    ['🔥🔥🔥', 'Product'],
    ['', 'Product'],
  ])('%j → %j', (title, expected) => {
    expect(cleanLinkName(title)).toBe(expected);
  });

  it('keeps at most 30 characters, cut at a whole word', () => {
    const name = cleanLinkName('Ergonomisch bureaukussen voor lange werkdagen thuis');
    expect(name).toBe('Ergonomisch bureaukussen voor');
    expect(name.length).toBeLessThanOrEqual(30);
    expect(cleanLinkName('Superlangwoordzonderspatiesdatnietpast')).toHaveLength(30);
  });

  it('follows a smaller limit of the field', () => {
    expect(cleanLinkName('Ergonomisch bureaukussen', { maxLength: 15 })).toBe('Ergonomisch');
  });

  it('keeps a decimal number on the first try and drops it on the strict one', () => {
    expect(cleanLinkName('Oorbellen 1,5 cm goud')).toBe('Oorbellen 1,5 cm goud');
    expect(cleanLinkName('Kabel 2.5m')).toBe('Kabel 2.5m');
    expect(cleanLinkName('OORBELLEN GOUD 1,5 CM')).toBe('Oorbellen goud 1,5 cm');
    expect(cleanLinkName('OORBELLEN Goud 1,5 cm Luxe')).toBe('Oorbellen Goud 1,5 cm Luxe');
    expect(cleanLinkName('Lamp LED HDMI kabel XXL')).toBe('Lamp LED HDMI kabel XXL');
    expect(cleanLinkName('Oorbellen 1,5 cm goud', { strict: true })).toBe('Oorbellen cm goud');
    expect(cleanLinkName('Set van 3, 50 ml', { strict: true })).toBe('Set van 3 50 ml');
  });

  it('keeps accents on the first try (TikTok only refused ® and ™) and drops them on the strict one', () => {
    expect(cleanLinkName('Achaté Vlekkenreiniger PRO$®™', { strict: true })).toBe('Achate Vlekkenreiniger PRO');
    expect(cleanLinkName('Crème brûlée geurkaars', { strict: true })).toBe('Creme brulee geurkaars');
    expect(cleanLinkName('Straße Großpack', { strict: true })).toBe('Strasse Grosspack');
    expect(cleanLinkName('ÉCLAT SÉRUM VISAGE')).toBe('Éclat sérum visage');
  });

  it('strict leaves only letters, digits and single spaces', () => {
    expect(cleanLinkName('Glow & Go — serum 30ml!', { strict: true })).toMatch(/^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/);
  });
});
