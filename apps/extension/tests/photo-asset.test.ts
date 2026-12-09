// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isFailedStatus, markPhotoAssets, readPhotoAsset } from '../src/studio/photo-asset';
import { STUDIO } from '../src/studio/selectors';

/** A photo item with a React fiber shaped like TikTok's (captured 2026-12-09). */
function item(asset: unknown, depth = 0): HTMLElement {
  const el = document.createElement('div');
  el.className = 'photoItem-UG1zR_';
  el.setAttribute('data-id', 'file_1796824734595_667847');
  let fiber: Record<string, unknown> = { memoizedProps: { index: 0, asset, isCover: true }, return: null };
  for (let i = 0; i < depth; i++) fiber = { memoizedProps: { className: 'x' }, return: fiber };
  (el as unknown as Record<string, unknown>)['__reactFiber$abc123'] = fiber;
  return el;
}

describe('reading TikTok’s photo state (page bridge)', () => {
  it('finds the asset in the item’s own or a parent component', () => {
    const asset = { id: 'file_1', status: 'success', progress: 100, uri: 'tos-no1a-i-photomode-no/1019ec2d' };
    expect(readPhotoAsset(item(asset))).toEqual({ status: 'success', uri: 'tos-no1a-i-photomode-no/1019ec2d' });
    expect(readPhotoAsset(item(asset, 3))).toEqual({ status: 'success', uri: 'tos-no1a-i-photomode-no/1019ec2d' });
  });

  it('no React data, or none within reach, = null', () => {
    expect(readPhotoAsset(document.createElement('div'))).toBeNull();
    expect(readPhotoAsset(item({ status: 'success' }, 20))).toBeNull();
  });

  it('copies the state onto every photo item', () => {
    document.body.innerHTML = '';
    document.body.append(item({ status: 'success', uri: 'tos-a' }), item({ status: 'uploading' }), document.createElement('div'));
    markPhotoAssets();
    const items = document.querySelectorAll(STUDIO.photoItem);
    expect(items[0]!.getAttribute(STUDIO.photoStatusAttr)).toBe('success');
    expect(items[0]!.getAttribute(STUDIO.photoUriAttr)).toBe('tos-a');
    expect(items[1]!.getAttribute(STUDIO.photoStatusAttr)).toBe('uploading');
    expect(items[1]!.getAttribute(STUDIO.photoUriAttr)).toBe('');
  });

  it('recognises failed states', () => {
    expect(isFailedStatus('fail')).toBe(true);
    expect(isFailedStatus('upload_error')).toBe(true);
    expect(isFailedStatus('success')).toBe(false);
    expect(isFailedStatus('uploading')).toBe(false);
  });
});
