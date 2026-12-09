import { describe, expect, it } from 'vitest';
import { descriptionComplete, missingFromDescription, pickHashtag } from '../src/studio/description';

const caption = 'Zo fijn voor elke dag.\nNu verkrijgbaar via het winkelmandje';

describe('description check', () => {
  it('accepts the whole caption and every hashtag, whatever the whitespace', () => {
    expect(descriptionComplete('Zo fijn voor elke dag. Nu verkrijgbaar via het winkelmandje  #fitness #gym #sport', caption, ['#fitness', '#gym', '#sport'])).toBe(true);
  });

  it('notices a description that only kept its start or lost its hashtags', () => {
    expect(missingFromDescription('Zo fijn voor elke dag.', caption, ['#gym'])).toEqual(['caption', '#gym']);
    expect(missingFromDescription('', caption, [])).toEqual(['caption']);
  });

  it('does not find a hashtag inside a longer one', () => {
    expect(missingFromDescription(`${caption} #fitness`, caption, ['#fit'])).toEqual(['#fit']);
  });

  it('counts the suggestion TikTok replaced the hashtag with (same word, ≤ 2 more letters)', () => {
    expect(missingFromDescription(`${caption} #hardloopshirts #gym`, caption, ['#hardloopshirt', '#gym'])).toEqual([]);
  });
});

describe('hashtag suggestions', () => {
  it('takes the exact hashtag', () => {
    expect(pickHashtag('#gym', ['#gymlife', '#gym', '#gymshark'])).toBe('#gym');
  });

  it('takes the same word with at most 2 more letters', () => {
    expect(pickHashtag('#hardloopshirt', ['#hardloopshirtje', '#hardloopshirts'])).toBe('#hardloopshirts');
    expect(pickHashtag('#hardloopshirt', ['#hardloopshirtjes'])).toBeNull();
  });

  it('never takes a different word, even as the only suggestion', () => {
    expect(pickHashtag('#herenkleding', ['#herenonderkleding'])).toBeNull();
    expect(pickHashtag('#fit', ['#fit2'])).toBeNull();
    expect(pickHashtag('#fit', [])).toBeNull();
  });
});
