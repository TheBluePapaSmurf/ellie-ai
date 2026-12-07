/** The popup's TikTok Shop block: what the seller sees and which buttons exist in each state. */
import { describe, expect, it } from 'vitest';
import type { ShopImportDto } from '@ellie/mod-products/contracts/extension';
import type { ShopState } from '../src/messages';
import { importCounts, isRunning, shopBlockHtml } from '../src/shop-view';

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const state = (overrides: Partial<ShopState> = {}): ShopState => ({
  available: true,
  demo: false,
  shopName: 'Lumi Shop',
  needsReconnect: false,
  latest: null,
  error: null,
  notice: null,
  ...overrides,
});
const run = (overrides: Partial<ShopImportDto> = {}): ShopImportDto => ({
  id: 'imp-1',
  source: 'shop',
  status: 'done',
  created: 3,
  updated: 1,
  unchanged: 5,
  failed: 0,
  conflicts: [],
  error: null,
  createdAt: '2026-12-07T10:00:00.000Z',
  finishedAt: '2026-12-07T10:01:00.000Z',
  ...overrides,
});
const html = (s: ShopState, confirming = false) => shopBlockHtml(s, confirming, escape);

describe('popup TikTok Shop block', () => {
  it('shows nothing where TikTok Shop isn’t available', () => {
    expect(html(state({ available: false }))).toBe('');
  });

  it('sends a seller without a (working) connection to Ellie to connect', () => {
    expect(html(state({ shopName: null }))).toContain('id="shop-connect"');
    expect(html(state({ needsReconnect: true }))).toContain('Opnieuw koppelen');
    expect(html(state({ shopName: null }))).not.toContain('shop-import');
  });

  it('asks before importing (two steps)', () => {
    expect(html(state())).toContain('id="shop-import"');
    const confirm = html(state(), true);
    expect(confirm).toContain('id="shop-confirm"');
    expect(confirm).toContain('id="shop-cancel"');
    expect(confirm).not.toContain('id="shop-import"');
  });

  it('follows a running import and blocks a second start', () => {
    const running = run({ status: 'running', created: 2, updated: 0, unchanged: 0 });
    expect(isRunning(running)).toBe(true);
    const block = html(state({ latest: running }));
    expect(block).toContain('id="shop-import" disabled');
    expect(block).toContain('Bezig: 2 nieuw, 0 bijgewerkt, 0 ongewijzigd.');
  });

  it('reports the result, and sends choices to Ellie', () => {
    expect(html(state({ latest: run() }))).toContain('Import klaar: 3 nieuw, 1 bijgewerkt, 5 ongewijzigd.');
    const conflict = { productId: 'p1', productName: 'Serum', fields: [{ field: 'name' as const, current: 'A', shop: 'B' }] };
    const withChoice = html(state({ latest: run({ conflicts: [conflict, { ...conflict, productId: 'p2' }] }) }));
    expect(withChoice).toContain('2 producten vragen je keuze');
    expect(withChoice).toContain('id="shop-open"');
    expect(html(state({ latest: run({ status: 'failed', error: 'reconnect' }) }))).toContain('verlopen');
    expect(importCounts(run({ failed: 2 }))).toBe('3 nieuw, 1 bijgewerkt, 5 ongewijzigd, 2 overgeslagen');
  });

  it('shows a failed action as a notice and keeps the rest of the block', () => {
    const block = html(state({ notice: 'Te vaak', latest: run() }));
    expect(block).toContain('<p class="bad">Te vaak</p>');
    expect(block).toContain('id="shop-import"');
    expect(block).toContain('Import klaar');
  });

  it('escapes the shop name and shows when Ellie can’t be reached', () => {
    expect(html(state({ shopName: '<b>x</b>' }))).toContain('&#60;b&#62;x');
    expect(html(state({ error: 'offline' }))).toContain('Ellie gaf geen antwoord: offline');
  });
});
