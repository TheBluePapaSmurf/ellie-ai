import OpenAI, { toFile } from 'openai';
import { ProviderError } from './provider-error';

export interface AudioClip {
  data: Buffer;
  /** e.g. audio/webm, audio/mp4, audio/ogg, audio/wav, audio/mpeg */
  mimeType: string;
}

/** Speech to text for voice prompts. */
export interface Transcriber {
  transcribe(audio: AudioClip, options?: { signal?: AbortSignal }): Promise<string>;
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

  async transcribe(audio: AudioClip, options?: { signal?: AbortSignal }): Promise<string> {
    const type = baseAudioType(audio.mimeType);
    try {
      const file = await toFile(audio.data, `speech.${EXTENSION[type] ?? 'webm'}`, { type });
      const result = await this.client.audio.transcriptions.create({ file, model: this.model }, { signal: options?.signal });
      return result.text.trim();
    } catch (error) {
      const status = (error as { status?: number }).status;
      const kind = status === 401 || status === 403 ? 'auth' : status === 400 ? 'invalid_request' : status === 429 ? 'rate_limited' : 'unavailable';
      throw new ProviderError('openai', kind, error instanceof Error ? error.message : String(error), { cause: error });
    }
  }
}

/** Local development and tests: no network, no cost. */
export class FakeTranscriber implements Transcriber {
  constructor(private readonly text = 'A bright, cheerful product photo on a kitchen counter in morning light.') {}

  async transcribe(): Promise<string> {
    return this.text;
  }
}
