'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@ellie/ui';
import { GENERATIONS_API, MAX_VOICE_SECONDS, type TranscriptionDto } from '../contracts';

export type VoiceState = 'idle' | 'recording' | 'transcribing';
export type VoiceError = 'denied' | 'failed' | null;

/** Browsers record different containers: Chrome/Firefox WebM/Ogg, Safari MP4. */
function pickMimeType(): string | undefined {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

/**
 * Voice prompt: records the microphone, then sends the clip to the API for transcription and
 * hands back the text. Recording stops by itself after MAX_VOICE_SECONDS.
 */
export function useVoiceInput(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<VoiceState>('idle');
  const [error, setError] = useState<VoiceError>(null);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const cancelled = useRef(false);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  // Checked after mount: the server render has no microphone APIs.
  useEffect(() => {
    setSupported(typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia));
    return () => {
      cancelled.current = true;
      clearInterval(timer.current);
      if (recorder.current?.state === 'recording') recorder.current.stop();
    };
  }, []);

  const stop = useCallback(() => {
    clearInterval(timer.current);
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError('denied');
      return;
    }
    const mimeType = pickMimeType();
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      const clip = new Blob(chunks, { type: rec.mimeType || mimeType || 'audio/webm' });
      if (cancelled.current || clip.size < 1_000) {
        setState('idle');
        return;
      }
      setState('transcribing');
      try {
        const result = await apiFetch<TranscriptionDto>(`${GENERATIONS_API}/transcriptions`, {
          method: 'POST',
          headers: { 'Content-Type': clip.type },
          body: clip,
        });
        if (result.text) onTextRef.current(result.text);
      } catch {
        setError('failed');
      } finally {
        setState('idle');
      }
    };
    recorder.current = rec;
    rec.start();
    setSeconds(0);
    setState('recording');
    const startedAt = Date.now();
    timer.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(elapsed);
      if (elapsed >= MAX_VOICE_SECONDS) stop();
    }, 250);
  }, [stop]);

  return { supported, state, error, seconds, start, stop };
}
