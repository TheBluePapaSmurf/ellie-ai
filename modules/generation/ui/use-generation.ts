'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiFetch } from '@ellie/ui';
import { MODELS_API, type AiModelDto } from '@ellie/mod-models/contracts';
import { PROMPT_LIBRARY_API, type PromptLibraryDto } from '@ellie/mod-prompt-library/contracts';
import { TEMPLATES_API, type TemplateDto } from '@ellie/mod-templates/contracts';
import {
  GENERATIONS_API,
  type CreateGenerationInput,
  type GenerationEvent,
  type GenerationJobDto,
} from '../contracts';

export const generationKeys = {
  recent: ['generations', 'recent'] as const,
  job: (id: string) => ['generations', 'job', id] as const,
};

/** Reference data rarely changes during a session: cache it for 10 minutes. */
const REFERENCE = { staleTime: 10 * 60_000 } as const;

export const useModels = () =>
  useQuery({ queryKey: ['models', 'image'], queryFn: () => apiFetch<AiModelDto[]>(`${MODELS_API}?capability=image`), ...REFERENCE });
export const useTemplates = () =>
  useQuery({ queryKey: ['templates'], queryFn: () => apiFetch<TemplateDto[]>(TEMPLATES_API), ...REFERENCE });
export const usePromptLibrary = () =>
  useQuery({ queryKey: ['prompt-library'], queryFn: () => apiFetch<PromptLibraryDto>(PROMPT_LIBRARY_API), ...REFERENCE });

export const useRecentGenerations = () =>
  useQuery({ queryKey: generationKeys.recent, queryFn: () => apiFetch<GenerationJobDto[]>(GENERATIONS_API) });

export function useCreateGeneration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateGenerationInput) => apiFetch<GenerationJobDto>(GENERATIONS_API, { method: 'POST', json: input }),
    onSuccess: (job) => {
      queryClient.setQueryData(generationKeys.job(job.id), job);
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
    },
  });
}

export function useCancelGeneration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiFetch<GenerationJobDto>(`${GENERATIONS_API}/${jobId}/cancel`, { method: 'POST' }),
    onSuccess: (job) => {
      queryClient.setQueryData(generationKeys.job(job.id), job);
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
    },
  });
}

const TERMINAL = new Set(['completed', 'partially_failed', 'failed', 'cancelled']);

/**
 * Live job state. The server pushes events over SSE; the browser's EventSource reconnects on its
 * own, and every (re)connect starts with a full snapshot from the database — so a dropped
 * connection never leaves the UI wrong. If SSE keeps failing, it falls back to polling.
 */
export function useLiveGeneration(jobId: string | null) {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<'live' | 'reconnecting' | 'polling'>('live');

  const query = useQuery({
    queryKey: generationKeys.job(jobId ?? ''),
    queryFn: () => apiFetch<GenerationJobDto>(`${GENERATIONS_API}/${jobId}`),
    enabled: Boolean(jobId),
    refetchInterval: (q) =>
      connection === 'polling' && q.state.data && !TERMINAL.has(q.state.data.status) ? 3000 : false,
  });
  const done = query.data ? TERMINAL.has(query.data.status) : false;

  useEffect(() => {
    if (!jobId || done || typeof EventSource === 'undefined') return;
    const source = new EventSource(`${GENERATIONS_API}/${jobId}/events`);
    let failures = 0;
    let finished = false;
    // The server ends the stream once the job is done; stop the browser from reconnecting.
    const finish = () => {
      finished = true;
      source.close();
      setConnection('live');
    };

    const apply = (event: GenerationEvent) => {
      if (event.type === 'snapshot') {
        queryClient.setQueryData(generationKeys.job(jobId), event.job);
        if (TERMINAL.has(event.job.status)) finish();
      } else if (event.type === 'item') {
        queryClient.setQueryData<GenerationJobDto>(generationKeys.job(jobId), (job) =>
          job ? { ...job, items: job.items.map((i) => (i.id === event.item.id ? event.item : i)) } : job,
        );
      } else {
        queryClient.setQueryData<GenerationJobDto>(generationKeys.job(jobId), (job) => (job ? { ...job, status: event.status } : job));
        if (TERMINAL.has(event.status)) {
          finish();
          void queryClient.invalidateQueries({ queryKey: ['credits'] });
          void queryClient.invalidateQueries({ queryKey: generationKeys.recent });
        }
      }
    };
    const onEvent = (message: MessageEvent<string>) => {
      failures = 0;
      setConnection('live');
      apply(JSON.parse(message.data) as GenerationEvent);
    };
    for (const type of ['snapshot', 'item', 'job']) source.addEventListener(type, onEvent as EventListener);
    source.onerror = () => {
      if (finished) return;
      failures += 1;
      if (failures >= 5) {
        source.close();
        setConnection('polling');
      } else {
        setConnection('reconnecting');
      }
    };
    return () => source.close();
  }, [jobId, done, queryClient]);

  return { job: query.data, connection };
}
