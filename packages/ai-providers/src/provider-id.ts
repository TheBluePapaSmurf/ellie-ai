/**
 * Provider ids. Only `openai` (and `fake`) have an adapter: Gemini was removed from image and text
 * generation (too expensive, 2026-12-09); `google` stays for the disabled Model Registry rows that
 * old jobs still point to (and a future video studio).
 */
export type ProviderId = 'openai' | 'google' | 'fake';
