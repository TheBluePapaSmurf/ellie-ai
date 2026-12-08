import { describe, expect, it } from 'vitest';
import { SHORT_NAME_MAX } from '../contracts';
import { ProductNamerV1, cleanName } from '../domain/product-namer';
import { fakeTextModelAnswer } from '../domain/fake-answers';

const namer = new ProductNamerV1();
const title = '2-in-1 elektrisch ontharingsset, USB-oplaadbare trimmer voor vrouwen, ontharing van de bikinilijn en oksels, ideaal…';

describe('ProductNamerV1', () => {
  it('asks for one short name and the real brand per product, titles as data', () => {
    const request = namer.request({ products: [{ ref: 'a', title, brand: 'modernchichl' }] });
    expect(request.system).toMatch(/DATA/);
    expect(request.system).toContain(`at most ${SHORT_NAME_MAX} characters`);
    expect(request.prompt).toContain(`Title: ${title}`);
    expect(request.prompt).toContain('Listed brand: modernchichl');
  });

  it('keeps known refs, cleans names and allows no brand', () => {
    const names = namer.parse(
      {
        products: [
          { ref: 'a', name: '"Ontharingsset"', brand: '', audience: 'women' },
          { ref: 'b', name: 'Wintermuts met gezichtsmasker en oorbescherming voor koude dagen', brand: 'DEFATU·S', audience: 'all' },
          { ref: 'x', name: 'Unknown', brand: '', audience: 'all' },
          { ref: 'c', name: '   ', brand: 'x', audience: 'all' },
        ],
      },
      ['a', 'b', 'c'],
    );
    expect(names.get('a')).toEqual({ name: 'Ontharingsset', brand: '', audience: 'women' });
    expect(names.get('b')!.name.length).toBeLessThanOrEqual(SHORT_NAME_MAX);
    expect(names.get('b')!.brand).toBe('DEFATU·S');
    expect(names.has('x')).toBe(false);
    expect(names.has('c')).toBe(false);
    expect(namer.parse({ nope: true }, ['a']).size).toBe(0);
  });

  it('cuts at a word and drops trailing punctuation', () => {
    expect(cleanName('Ontharingsset,…')).toBe('Ontharingsset');
    expect(cleanName('a'.repeat(60))).toHaveLength(SHORT_NAME_MAX);
  });

  it('has a fake answer for offline mode', () => {
    const request = namer.request({ products: [{ ref: 'a', title, brand: 'shop' }] });
    expect(namer.parse(fakeTextModelAnswer(request as never), ['a']).get('a')!.name).toBe('2-in-1 elektrisch ontharingsset');
  });
});
