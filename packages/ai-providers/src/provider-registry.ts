import type { ProviderAdapter, ProviderId } from './provider-adapter';

/** Looks up the adapter for a provider. New providers register here; callers never branch on ids. */
export class ProviderAdapterRegistry {
  private readonly adapters = new Map<ProviderId, ProviderAdapter>();

  constructor(adapters: Iterable<ProviderAdapter> = []) {
    for (const adapter of adapters) this.register(adapter);
  }

  register(adapter: ProviderAdapter): this {
    if (this.adapters.has(adapter.provider)) {
      throw new Error(`Provider adapter '${adapter.provider}' is already registered`);
    }
    this.adapters.set(adapter.provider, adapter);
    return this;
  }

  get(provider: ProviderId): ProviderAdapter {
    const adapter = this.adapters.get(provider);
    if (!adapter) throw new Error(`No adapter registered for provider '${provider}'`);
    return adapter;
  }

  has(provider: ProviderId): boolean {
    return this.adapters.has(provider);
  }
}
