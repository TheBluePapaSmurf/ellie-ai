import OpenAI, { APIError } from 'openai';
import { toProviderError } from './openai/openai-image-adapter';
import type { BinaryImage, CallMeta, ProviderId, ProviderUsage } from './provider-adapter';
import { ProviderError } from './provider-error';

export interface TextGenerationRequest {
  /** Model id as known by the provider (from the Model Registry). */
  readonly providerModelId: string;
  /** Standing instructions (role, rules, output format). */
  readonly system: string;
  /** The task for this call. */
  readonly prompt: string;
  /** Images the model may look at (e.g. the product photo). */
  readonly images?: readonly BinaryImage[];
  /** JSON Schema the answer must follow. */
  readonly responseSchema: Record<string, unknown>;
  readonly temperature?: number;
}

export interface TextGenerationResult {
  /** Parsed JSON answer; callers validate it against their own schema. */
  readonly json: unknown;
  readonly usage?: ProviderUsage;
}

/** Per call: an abort signal and who the call is for (`meta` prices it; required so no call goes unrecorded). */
export interface TextCallOptions {
  readonly signal?: AbortSignal;
  readonly meta: CallMeta;
}

/** Text models that answer with structured JSON (planning, copywriting). */
export interface TextModelAdapter {
  readonly provider: ProviderId;
  generateJson(request: TextGenerationRequest, options: TextCallOptions): Promise<TextGenerationResult>;
}

export interface OpenAITextAdapterOptions {
  apiKey: string;
  project?: string;
  timeoutMs?: number;
}

/**
 * OpenAI text models via the Responses API, with Structured Outputs (`json_schema`). The schema is
 * sent non-strict: our schemas have optional fields, and every caller validates the answer with its
 * own schema anyway (and retries once). Images go in as data URLs.
 */
export class OpenAITextAdapter implements TextModelAdapter {
  readonly provider = 'openai' as const;
  private readonly client: OpenAI;
  /** Models that refused `temperature` once (reasoning models): asked without it from then on. */
  private readonly noTemperature = new Set<string>();

  constructor(options: OpenAITextAdapterOptions) {
    this.client = new OpenAI({
      apiKey: options.apiKey,
      project: options.project,
      timeout: options.timeoutMs ?? 60_000,
      // Callers own the (single, quiet) retry.
      maxRetries: 0,
    });
  }

  async generateJson(request: TextGenerationRequest, options: TextCallOptions): Promise<TextGenerationResult> {
    const content = [
      ...(request.images ?? []).map((img) => ({ type: 'input_image' as const, image_url: `data:${img.mimeType};base64,${img.data.toString('base64')}`, detail: 'auto' as const })),
      { type: 'input_text' as const, text: request.prompt },
    ];
    const ask = (withTemperature: boolean) =>
      this.client.responses.create(
        {
          model: request.providerModelId,
          instructions: request.system,
          input: [{ role: 'user', content }],
          text: { format: { type: 'json_schema', name: 'answer', schema: request.responseSchema, strict: false } },
          ...(withTemperature ? { temperature: request.temperature ?? 0.8 } : {}),
          store: false,
        },
        { signal: options.signal },
      );
    try {
      let response;
      const useTemperature = !this.noTemperature.has(request.providerModelId);
      try {
        response = await ask(useTemperature);
      } catch (error) {
        if (!useTemperature || !refusesTemperature(error)) throw error;
        this.noTemperature.add(request.providerModelId);
        response = await ask(false);
      }
      const json = jsonAnswer(response.output);
      const usage = { inputTokens: response.usage?.input_tokens, outputTokens: response.usage?.output_tokens };
      if (json === undefined) {
        // Billed all the same: the tokens go with the error.
        throw new ProviderError('openai', 'unavailable', `OpenAI returned no JSON answer (${response.status ?? 'unknown'}${response.incomplete_details?.reason ? `: ${response.incomplete_details.reason}` : ''})`, { usage });
      }
      return { json, usage };
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      // A lost connection after sending may still be billed: 'uncertain' (retryable, like 'unavailable').
      throw toProviderError(error, true);
    }
  }
}

/** A 400 that names `temperature`: the model doesn't take one. */
function refusesTemperature(error: unknown): boolean {
  return error instanceof APIError && error.status === 400 && /temperature/i.test(`${error.param ?? ''} ${error.message}`);
}

/**
 * The first message text that parses as JSON. Some models add an extra (empty) message item next to
 * the structured answer, so every item is looked at instead of trusting the first.
 */
export function jsonAnswer(output: ReadonlyArray<{ type: string; content?: ReadonlyArray<{ type: string; text?: string }> }>): unknown {
  for (const item of output) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) {
      if (part.type !== 'output_text' || !part.text?.trim()) continue;
      try {
        return JSON.parse(part.text);
      } catch {
        // Not this one.
      }
    }
  }
  return undefined;
}

/** Local development and tests: answers with whatever the caller's fake produces. No network, no cost. */
export class FakeTextAdapter implements TextModelAdapter {
  readonly provider = 'fake' as const;
  constructor(private readonly respond: (request: TextGenerationRequest) => unknown) {}

  async generateJson(request: TextGenerationRequest): Promise<TextGenerationResult> {
    // Plausible counts, so cost bookkeeping works offline.
    return { json: this.respond(request), usage: { inputTokens: 2_000, outputTokens: 600 } };
  }
}

/** Text adapters by provider (the Model Registry row says which provider a text model uses). */
export class TextModelRegistry {
  private readonly adapters = new Map<ProviderId, TextModelAdapter>();

  constructor(adapters: readonly TextModelAdapter[], private readonly fallback?: TextModelAdapter) {
    for (const adapter of adapters) this.adapters.set(adapter.provider, adapter);
  }

  get(provider: ProviderId): TextModelAdapter {
    const adapter = this.adapters.get(provider) ?? this.fallback;
    if (!adapter) throw new ProviderError(provider, 'auth', `No text model adapter configured for ${provider}`);
    return adapter;
  }
}
