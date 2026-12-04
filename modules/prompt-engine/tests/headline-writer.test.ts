import { describe, expect, it } from 'vitest';
import { ValidationError } from '@ellie/core';
import { TEXT_LIMITS } from '../contracts';
import { HeadlineWriterV1, sampleHeadlines } from '../domain/headline-writer';

const writer = new HeadlineWriterV1();
const product = { name: 'Teeth Whitening Strips', brand: 'Brite', description: 'Whiter teeth in 20 minutes, enamel-safe.' };

describe('HeadlineWriterV1', () => {
  it('asks for problem questions in the chosen language, grounded in the description', () => {
    const request = writer.request({ product, language: 'nl' });
    expect(request.system).toContain('in Dutch');
    expect(request.system).toContain('question');
    expect(request.system).toContain(`${TEXT_LIMITS.headline} characters`);
    expect(request.prompt).toContain('Whiter teeth in 20 minutes');
    expect(request.responseSchema).toHaveProperty('properties.headlines');
  });

  it('cleans, dedupes and caps the answer', () => {
    const parsed = writer.parse({ headlines: ['"Wil jij ook wittere tanden?"', 'Wil jij ook wittere tanden?', 'x'.repeat(200), 'Klaar met gele tanden?', 'Nog een?', 'Vierde?'] });
    expect(parsed).toEqual(['Wil jij ook wittere tanden?', 'Klaar met gele tanden?', 'Nog een?']);
  });

  it('refuses an unusable answer', () => {
    expect(() => writer.parse({ headlines: [] })).toThrow(ValidationError);
    expect(() => writer.parse('nope')).toThrow(ValidationError);
  });

  it('has offline samples that pass its own parser', () => {
    expect(writer.parse({ headlines: sampleHeadlines('nl') })).toHaveLength(3);
  });
});
