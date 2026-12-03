import { describe, expect, it } from 'vitest';
import { UpdateProductInput, parsePriceInput, priceInputValue } from '../contracts';

describe('price input', () => {
  it('reads the ways people type a price', () => {
    expect(parsePriceInput('20')).toBe(2000);
    expect(parsePriceInput('19,95')).toBe(1995);
    expect(parsePriceInput('€ 19.95')).toBe(1995);
    expect(parsePriceInput('1,5')).toBe(150);
    expect(parsePriceInput('1.299,00')).toBe(129900);
    expect(parsePriceInput('')).toBeNull();
    expect(parsePriceInput('twenty')).toBeNaN();
  });

  it('round-trips through the form and rejects nonsense', () => {
    expect(priceInputValue(1995)).toBe('19,95');
    expect(priceInputValue(2000)).toBe('20');
    expect(priceInputValue(null)).toBe('');
    expect(UpdateProductInput.safeParse({ priceCents: Number.NaN }).success).toBe(false);
    expect(UpdateProductInput.safeParse({ priceCents: null }).success).toBe(true);
  });
});
