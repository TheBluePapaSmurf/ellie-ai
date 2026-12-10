import OpenAI, { toFile } from 'openai';
import type { CallMeta, ProviderUsage } from './provider-adapter';
import { ProviderError } from './provider-error';

export interface AudioClip {
  data: Buffer;
  /** e.g. audio/webm, audio/mp4, audio/ogg, audio/wav, audio/mpeg */
  mimeType: string;
}

export interface TranscribeOptions {
  readonly signal?: AbortSignal;
  /** Provider model id (from the Model Registry's transcription row); default: the adapter's own. */
  readonly providerModelId?: string;
  /** Who the call is for (prices it; required so no call goes unrecorded). */
  readonly meta: CallMeta;
}

export interface Transcription {
  readonly text: string;
  readonly usage?: ProviderUsage;
}

/** Speech to text for voice prompts. */
export interface Transcriber {
  transcribe(audio: AudioClip, options: TranscribeOptions): Promise<Transcription>;
}

const EXTENSION: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

export const SUPPORTED_AUDIO_TYPES = Object.keys(EXTENSION);

/** Base media type without codec parameters ("audio/webm;codecs=opus" → "audio/webm"). */
export const baseAudioType = (contentType: string): string => contentType.split(';')[0]!.trim().toLowerCase();

export interface OpenAITranscriberOptions {
  apiKey: string;
  project?: string;
  /** Default: gpt-4o-mini-transcribe (language detected automatically). */
  model?: string;
  timeoutMs?: number;
}

export class OpenAITranscriber implements Transcriber {
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(options: OpenAITranscriberOptions) {
    this.client = new OpenAI({ apiKey: options.apiKey, project: options.project, timeout: options.timeoutMs ?? 60_000, maxRetries: 1 });
    this.model = options.model ?? 'gpt-4o-mini-transcribe';
  }

  async transcribe(audio: AudioClip, options: TranscribeOptions): Promise<Transcription> {
    const type = baseAudioType(audio.mimeType);
    try {
      const file = await toFile(audio.data, `speech.${EXTENSION[type] ?? 'webm'}`, { type });
      const result = await this.client.audio.transcriptions.create({ file, model: options.providerModelId ?? this.model }, { signal: options.signal });
      return { text: result.text.trim(), usage: transcriptionUsage(result.usage) };
    } catch (error) {
      const status = (error as { status?: number }).status;
      const kind = status === 401 || status === 403 ? 'auth' : status === 400 ? 'invalid_request' : status === 429 ? 'rate_limited' : 'unavailable';
      throw new ProviderError('openai', kind, error instanceof Error ? error.message : String(error), { cause: error });
    }
  }
}

interface OpenAITranscriptionUsage {
  type?: string;
  input_tokens?: number;
  output_tokens?: number;
  input_token_details?: { audio_tokens?: number; text_tokens?: number } | null;
}

/** Token counts of a transcription (token-billed models); none for duration-billed ones. */
export function transcriptionUsage(usage: unknown): ProviderUsage | undefined {
  const u = usage as OpenAITranscriptionUsage | undefined;
  if (!u || u.type === 'duration' || u.input_tokens === undefined) return undefined;
  return {
    inputTokens: u.input_tokens,
    inputAudioTokens: u.input_token_details?.audio_tokens,
    inputTextTokens: u.input_token_details?.text_tokens,
    outputTokens: u.output_tokens,
  };
}

/** Local development and tests: no network, no cost (plausible token counts for bookkeeping). */
export class FakeTranscriber implements Transcriber {
  constructor(private readonly text = 'A bright, cheerful product photo on a kitchen counter in morning light.') {}

  async transcribe(): Promise<Transcription> {
    return { text: this.text, usage: { inputTokens: 600, inputAudioTokens: 600, inputTextTokens: 0, outputTokens: 40 } };
  }
}
