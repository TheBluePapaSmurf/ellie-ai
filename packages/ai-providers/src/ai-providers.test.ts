import { describe, expect, it, vi } from 'vitest';
import { FakeImageAdapter, ProviderAdapterRegistry, ProviderError, supportsBatch, jsonAnswer } from './index';
import { parseBatchLine } from './openai/openai-image-adapter';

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

describe('batch requests', () => {
  it('fake batches stay pending until ready, then return the image', async () => {
    const fake = new FakeImageAdapter({ batchLatencyMs: 60_000 });
    const request = { providerModelId: 'm', prompt: 'p', referenceImages: [], aspectRatio: '1:1' };
    const { batchId } = await fake.submitBatch(request);
    expect(await fake.pollBatch(batchId)).toEqual({ state: 'pending' });
    const instant = new FakeImageAdapter();
    const done = await instant.pollBatch((await instant.submitBatch(request)).batchId);
    expect(done.state).toBe('succeeded');
    expect(supportsBatch(instant)).toBe(true);
  });

  it('reads OpenAI batch output lines into a result or a classified failure', () => {
    const ok = parseBatchLine(JSON.stringify({ response: { status_code: 200, body: { data: [{ b64_json: Buffer.from('png').toString('base64') }], usage: { input_tokens: 10, output_tokens: 20, input_tokens_details: { text_tokens: 4, image_tokens: 6 } } } } }));
    expect(ok.state).toBe('succeeded');
    if (ok.state === 'succeeded') expect(ok.result.usage).toEqual({ inputTokens: 10, inputTextTokens: 4, inputImageTokens: 6, outputTokens: 20 });
    const blocked = parseBatchLine(JSON.stringify({ response: { status_code: 400, body: { error: { code: 'moderation_blocked', message: 'blocked' } } } }));
    expect(blocked.state === 'failed' && blocked.error.kind).toBe('content_policy');
    const busy = parseBatchLine(JSON.stringify({ response: { status_code: 500, body: { error: { message: 'oops' } } } }));
    expect(busy.state === 'failed' && busy.error.kind).toBe('unavailable');
  });
});

describe('jsonAnswer (OpenAI text responses)', () => {
  it('takes the first message text that parses as JSON, skipping an extra empty message', () => {
    const output = [
      { type: 'reasoning' },
      { type: 'message', content: [{ type: 'output_text', text: '' }] },
      { type: 'message', content: [{ type: 'output_text', text: '{"slides":3}' }] },
    ];
    expect(jsonAnswer(output)).toEqual({ slides: 3 });
  });

  it('answers undefined when no message holds JSON', () => {
    expect(jsonAnswer([{ type: 'message', content: [{ type: 'output_text', text: 'sorry' }] }])).toBeUndefined();
    expect(jsonAnswer([])).toBeUndefined();
  });
});
