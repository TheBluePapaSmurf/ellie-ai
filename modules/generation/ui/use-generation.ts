'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiFetch } from '@ellie/ui';
import { MODELS_API, type AiModelDto } from '@ellie/mod-models/contracts';
import { PROMPT_LIBRARY_API, type PromptLibraryDto } from '@ellie/mod-prompt-library/contracts';
import { TEMPLATES_API, type TemplateDto } from '@ellie/mod-templates/contracts';
import {
  GENERATIONS_API,
  POSTS_API,
  TEMPLATE_TEST_API,
  type CreateTemplateTestInput,
  type CreatePostBatchInput,
  type CreatePostInput,
  type PostBatchDto,
  type PostTemplateDto,
  type CreateBulkGenerationInput,
  type CreateCarouselInput,
  type CreateChatInput,
  type CreateGenerationInput,
  type CreateRevisionInput,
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

/** "Test this template" from the template's own page. */
export function useCreateTemplateTest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTemplateTestInput) => apiFetch<GenerationJobDto>(TEMPLATE_TEST_API, { method: 'POST', json: input }),
    onSuccess: (job) => {
      queryClient.setQueryData(generationKeys.job(job.id), job);
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
    },
  });
}

export function useCreateBulkGeneration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBulkGenerationInput) =>
      apiFetch<GenerationJobDto>(`${GENERATIONS_API}/bulk`, { method: 'POST', json: input }),
    onSuccess: (job) => {
      queryClient.setQueryData(generationKeys.job(job.id), job);
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
    },
  });
}

export function useCreateCarousel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCarouselInput) => apiFetch<GenerationJobDto>(`${GENERATIONS_API}/carousel`, { method: 'POST', json: input }),
    onSuccess: (job) => {
      queryClient.setQueryData(generationKeys.job(job.id), job);
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
      void queryClient.invalidateQueries({ queryKey: generationKeys.recent });
    },
  });
}

export function useCreateChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateChatInput) => apiFetch<GenerationJobDto>(`${GENERATIONS_API}/chat`, { method: 'POST', json: input }),
    onSuccess: (job) => {
      queryClient.setQueryData(generationKeys.job(job.id), job);
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
      void queryClient.invalidateQueries({ queryKey: generationKeys.recent });
    },
  });
}

/** Post templates switched on in the prompt library (Admin → Presets). */
export const usePostTemplates = () =>
  useQuery({ queryKey: ['post-templates'], queryFn: () => apiFetch<PostTemplateDto[]>(`${POSTS_API}/templates`), staleTime: 60_000 });

export function useCreatePost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePostInput) => apiFetch<GenerationJobDto>(POSTS_API, { method: 'POST', json: input }),
    onSuccess: (job) => {
      queryClient.setQueryData(generationKeys.job(job.id), job);
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
      void queryClient.invalidateQueries({ queryKey: generationKeys.recent });
    },
  });
}

export function useCreatePostBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePostBatchInput) => apiFetch<PostBatchDto>(`${POSTS_API}/batches`, { method: 'POST', json: input }),
    onSuccess: (batch) => {
      queryClient.setQueryData(['post-batch', batch.id], batch);
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
    },
  });
}

/** A bulk post batch while the worker writes and starts its posts (polled; it has no events). */
export const usePostBatch = (batchId: string | null) =>
  useQuery({
    queryKey: ['post-batch', batchId ?? ''],
    queryFn: () => apiFetch<PostBatchDto>(`${POSTS_API}/batches/${batchId}`),
    enabled: Boolean(batchId),
    refetchInterval: (q) => (q.state.data && (q.state.data.status === 'completed' || q.state.data.status === 'failed') ? false : 3000),
  });

/** One job, polled (for lists of many jobs, where an event stream per job would be too many connections). */
export const usePolledJob = (jobId: string) =>
  useQuery({
    queryKey: generationKeys.job(jobId),
    queryFn: () => apiFetch<GenerationJobDto>(`${GENERATIONS_API}/${jobId}`),
    refetchInterval: (q) => (q.state.data && TERMINAL.has(q.state.data.status) ? false : 5000),
  });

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

/** "Adjust" / "Regenerate" one image. The job comes back running; useLiveGeneration reconnects to it. */
export function useReviseItem(jobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, input }: { itemId: string; input: CreateRevisionInput }) =>
      apiFetch<GenerationJobDto>(`${GENERATIONS_API}/items/${itemId}/revisions`, { method: 'POST', json: input }),
    onSuccess: (job) => {
      queryClient.setQueryData(generationKeys.job(jobId), job);
    },
  });
}

const TERMINAL = new Set(['completed', 'partially_failed', 'failed', 'cancelled']);

/**
 * Live job state. The server pushes events over SSE and every (re)connect starts with a full
 * snapshot from the database, so a dropped connection never leaves the UI wrong.
 * While SSE is not live the job is polled every 3 s, and a connection the browser gave up on
 * (e.g. the API restarted and the proxy answered with an error) is reopened with backoff.
 */
export function useLiveGeneration(jobId: string | null) {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<'live' | 'reconnecting'>('live');
  const [reopen, setReopen] = useState(0);

  const query = useQuery({
    queryKey: generationKeys.job(jobId ?? ''),
    queryFn: () => apiFetch<GenerationJobDto>(`${GENERATIONS_API}/${jobId}`),
    enabled: Boolean(jobId),
    refetchInterval: (q) =>
      connection !== 'live' && q.state.data && !TERMINAL.has(q.state.data.status) ? 3000 : false,
  });
  const done = query.data ? TERMINAL.has(query.data.status) : false;

  useEffect(() => {
    if (!jobId || done || typeof EventSource === 'undefined') return;
    const source = new EventSource(`${GENERATIONS_API}/${jobId}/events`);
    let finished = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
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
          // Items settled without their own event (e.g. carousel slides failed with slide 1): reload once.
          void queryClient.invalidateQueries({ queryKey: generationKeys.job(jobId) });
          void queryClient.invalidateQueries({ queryKey: ['credits'] });
          void queryClient.invalidateQueries({ queryKey: generationKeys.recent });
        }
      }
    };
    const onEvent = (message: MessageEvent<string>) => {
      setConnection('live');
      apply(JSON.parse(message.data) as GenerationEvent);
    };
    for (const type of ['snapshot', 'item', 'job']) source.addEventListener(type, onEvent as EventListener);
    source.onerror = () => {
      if (finished) return;
      setConnection('reconnecting');
      if (source.readyState === EventSource.CLOSED) {
        // The browser won't retry by itself after an error response: reopen with backoff.
        source.close();
        retryTimer = setTimeout(() => setReopen((n) => n + 1), Math.min(30_000, 2_000 * 2 ** Math.min(reopen, 4)));
      }
    };
    return () => {
      clearTimeout(retryTimer);
      source.close();
    };
  }, [jobId, done, queryClient, reopen]);

  // A finished job needs no connection: never show a stale "reconnecting" state.
  return { job: query.data, connection: done ? 'live' : connection };
}
