import { ApiError, GoogleGenAI, type Part } from '@google/genai';
import type { BinaryImage, ProviderId } from './provider-adapter';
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
  readonly usage?: { inputTokens?: number; outputTokens?: number };
}

/** Text models that answer with structured JSON (planning, copywriting). */
export interface TextModelAdapter {
  readonly provider: ProviderId;
  generateJson(request: TextGenerationRequest, options?: { signal?: AbortSignal }): Promise<TextGenerationResult>;
}

/** Gemini text models via the Gemini Developer API, with JSON-schema constrained output. */
export class GeminiTextAdapter implements TextModelAdapter {
  readonly provider = 'google' as const;
  private readonly client: GoogleGenAI;

  constructor(private readonly options: { apiKey: string; timeoutMs?: number }) {
    this.client = new GoogleGenAI({ apiKey: options.apiKey });
  }

  async generateJson(request: TextGenerationRequest, options?: { signal?: AbortSignal }): Promise<TextGenerationResult> {
    const parts: Part[] = [
      ...(request.images ?? []).map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.data.toString('base64') } })),
      { text: request.prompt },
    ];
    try {
      const response = await this.client.models.generateContent({
        model: request.providerModelId,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction: request.system,
          responseMimeType: 'application/json',
          responseJsonSchema: request.responseSchema,
          temperature: request.temperature ?? 0.8,
          abortSignal: options?.signal,
          httpOptions: { timeout: this.options.timeoutMs ?? 60_000 },
        },
      });
      const text = response.text;
      if (!text) throw new ProviderError('google', 'unavailable', `Gemini returned no text (${response.candidates?.[0]?.finishReason ?? 'unknown'})`);
      return {
        json: JSON.parse(text),
        usage: { inputTokens: response.usageMetadata?.promptTokenCount, outputTokens: response.usageMetadata?.candidatesTokenCount },
      };
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (error instanceof SyntaxError) throw new ProviderError('google', 'unavailable', 'Gemini returned invalid JSON', { cause: error });
      if (error instanceof ApiError) {
        const kind = error.status === 429 ? 'rate_limited' : error.status === 401 || error.status === 403 ? 'auth' : error.status >= 500 ? 'unavailable' : 'invalid_request';
        throw new ProviderError('google', kind, error.message, { cause: error });
      }
      throw new ProviderError('google', 'unavailable', error instanceof Error ? error.message : String(error), { cause: error });
    }
  }
}

/** Local development and tests: answers with whatever the caller's fake produces. No network, no cost. */
export class FakeTextAdapter implements TextModelAdapter {
  readonly provider = 'google' as const;
  constructor(private readonly respond: (request: TextGenerationRequest) => unknown) {}

  async generateJson(request: TextGenerationRequest): Promise<TextGenerationResult> {
    return { json: this.respond(request) };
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
