// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { accountMismatchText, normalizeHandle, sameTikTokAccount } from '@ellie/mod-post-scheduler/contracts/extension';
import { accountFromDom, accountFromPageData, cleanHandle, parseAccountInfo } from '../src/studio/account';

describe('the logged-in TikTok account', () => {
  it('reads TikTok’s account endpoint', () => {
    expect(parseAccountInfo({ data: { username: 'Glow.Shop_nl', screen_name: 'Glow Shop' }, message: 'success' })).toEqual({ handle: 'glow.shop_nl', displayName: 'Glow Shop' });
    expect(parseAccountInfo({ data: { error_code: 1 }, message: 'error' })).toBeNull();
    expect(parseAccountInfo(null)).toBeNull();
  });

  it('reads the page’s rehydration data', () => {
    document.body.innerHTML = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ __DEFAULT_SCOPE__: { 'webapp.app-context': { user: { uniqueId: 'marijke', nickName: 'Marijke' } } } })}</script>`;
    expect(accountFromPageData(document)).toEqual({ handle: 'marijke', displayName: 'Marijke' });
    document.body.innerHTML = '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{not json</script>';
    expect(accountFromPageData(document)).toBeNull();
  });

  it('reads an @handle shown in the page', () => {
    document.body.innerHTML = '<div class="nickname-x1">Glow Shop</div><div class="uniqueId-x1">@Glow.Shop</div>';
    expect(accountFromDom(document)).toEqual({ handle: 'glow.shop', displayName: 'Glow Shop' });
    document.body.innerHTML = '<div class="uniqueId-x1">no handle here</div>';
    expect(accountFromDom(document)).toBeNull();
  });

  it('compares handles without "@" and case, and words the mismatch for a layperson', () => {
    expect(cleanHandle('@@Glow.Shop ')).toBe('glow.shop');
    expect(cleanHandle('not a handle!')).toBeNull();
    expect(normalizeHandle(' @Glow ')).toBe('glow');
    expect(sameTikTokAccount('@Glow', 'glow')).toBe(true);
    expect(sameTikTokAccount('glow', 'collega')).toBe(false);
    expect(sameTikTokAccount('', '')).toBe(false);
    expect(accountMismatchText('Collega', '@glow')).toBe('Je bent op TikTok ingelogd als @collega, maar dit Ellie-account plant in voor @glow. Log in als @glow of koppel een ander Ellie-account.');
  });
});
