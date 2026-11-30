import { describe, expect, it, vi } from 'vitest';
import { FakeImageAdapter, ProviderAdapterRegistry, ProviderError } from './index';

const request = {
  providerModelId: 'fake-image-1',
  prompt: 'a bottle of serum on marble',
  referenceImages: [],
  aspectRatio: '9:16',
};

describe('FakeImageAdapter', () => {
  it('returns a valid PNG and reports the request id before completing', async () => {
    const adapter = new FakeImageAdapter();
    const onDispatched = vi.fn(async () => {});
    const result = await adapter.generateImage(request, { onDispatched });

    const png = result.images[0]!.data;
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(288); // width for 9:16
    expect(onDispatched).toHaveBeenCalledWith(result.providerRequestId);
    expect(await adapter.retrieve(result.providerRequestId!)).toBe(result);
  });

  it('simulates failures with retryability', async () => {
    const adapter = new FakeImageAdapter({ failNext: { count: 1, kind: 'rate_limited' } });
    const failure = await adapter.generateImage(request).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProviderError);
    expect((failure as ProviderError).retryable).toBe(true);
    await expect(adapter.generateImage(request)).resolves.toBeDefined();
  });
});

describe('ProviderAdapterRegistry', () => {
  it('resolves adapters and rejects duplicates/unknowns', () => {
    const registry = new ProviderAdapterRegistry([new FakeImageAdapter()]);
    expect(registry.get('fake').provider).toBe('fake');
    expect(() => registry.register(new FakeImageAdapter())).toThrow(/already registered/);
    expect(() => registry.get('openai')).toThrow(/No adapter/);
  });
});
