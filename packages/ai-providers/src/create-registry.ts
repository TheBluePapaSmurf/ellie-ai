import { FakeImageAdapter } from './fake/fake-image-adapter';
import { GeminiImageAdapter } from './google/gemini-image-adapter';
import { OpenAIImageAdapter } from './openai/openai-image-adapter';
import type { ProviderAdapter, ProviderId } from './provider-adapter';
import { ProviderAdapterRegistry } from './provider-registry';

export interface ProviderConfig {
  openaiApiKey?: string;
  openaiProject?: string;
  googleApiKey?: string;
  /** Route every provider to the free fake adapter (local dev, CI, E2E). */
  fake: boolean;
}

/**
 * Builds the adapter registry from configuration. In fake mode, every provider id resolves to the
 * fake adapter, so the rest of the system runs unchanged without external calls or costs.
 */
export function createProviderRegistry(config: ProviderConfig): ProviderAdapterRegistry {
  if (config.fake) {
    const fake = new FakeImageAdapter({ latencyMs: 1500, batchLatencyMs: 8000 });
    return new FakeRoutingRegistry(fake);
  }
  const registry = new ProviderAdapterRegistry();
  if (config.openaiApiKey) {
    registry.register(new OpenAIImageAdapter({ apiKey: config.openaiApiKey, project: config.openaiProject }));
  }
  if (config.googleApiKey) registry.register(new GeminiImageAdapter({ apiKey: config.googleApiKey }));
  return registry;
}

class FakeRoutingRegistry extends ProviderAdapterRegistry {
  constructor(private readonly fake: ProviderAdapter) {
    super();
  }
  override get(_provider: ProviderId): ProviderAdapter {
    return this.fake;
  }
  override has(): boolean {
    return true;
  }
}
