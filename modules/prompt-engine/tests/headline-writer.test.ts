import { describe, expect, it } from 'vitest';
import { ValidationError } from '@ellie/core';
import { TEXT_LIMITS } from '../contracts';
import { COPY_PRINCIPLES } from '../domain/copy-principles';
import { HeadlineWriterV1, HeadlineWriterV2, sampleHeadlines } from '../domain/headline-writer';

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

describe('HeadlineWriterV2', () => {
  const v2 = new HeadlineWriterV2();

  it('writes from the copy principles instead of fixed example headlines', () => {
    const request = v2.request({ product, language: 'nl' });
    expect(request.system).toContain(COPY_PRINCIPLES[0]);
    expect(request.system).toContain('in Dutch');
    expect(request.system).toContain(`${TEXT_LIMITS.headline} characters`);
    expect(request.system).not.toContain('Examples of the style');
    expect(request.prompt).toContain('Whiter teeth in 20 minutes');
  });

  it('adds review notes for a rewrite and reviews the answer', () => {
    expect(v2.request({ product, language: 'en' }, ['"x" is not a question.']).prompt).toContain('- "x" is not a question.');
    expect(v2.review(['Whiter teeth in 5 minutes?'], { product, language: 'en' })).toHaveLength(1);
    expect(v2.review(['Coffee stains ruining your smile?'], { product, language: 'en' })).toEqual([]);
    expect(writer.review()).toEqual([]);
  });
});
