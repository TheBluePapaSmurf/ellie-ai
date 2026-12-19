'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MEDIA_API, type MediaAssetDetailDto } from '@ellie/mod-media/contracts';
import { MODELS_API, type AiModelDto } from '@ellie/mod-models/contracts';
import { PRODUCTS_API, type ProductPageDto } from '@ellie/mod-products/contracts';
import { CUSTOM_TEMPLATES_API, CUSTOM_TEMPLATES_QUERY_KEY, TEMPLATE_PREVIEWS_API, type CustomTemplateDto, type TemplatePreviewsDto } from '@ellie/mod-templates/contracts';
import { apiFetch } from '@ellie/ui';
import {
  DAILY_API,
  dropInProgress,
  type DailyClearDto,
  type DailyPinDto,
  type DailyPinInput,
  type DailyPreviewDto,
  type DailyScheduleDto,
  type DailyScheduleInput,
  type DailyTodayDto,
} from '../contracts';

const keys = {
  schedule: ['daily', 'schedule'] as const,
  pins: ['daily', 'pins'] as const,
  today: ['daily', 'today'] as const,
  preview: ['daily', 'preview'] as const,
};

export function useDailySchedule() {
  return useQuery({ queryKey: keys.schedule, queryFn: () => apiFetch<DailyScheduleDto>(`${DAILY_API}/schedule`) });
}

export function useSaveDailySchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DailyScheduleInput) => apiFetch<DailyScheduleDto>(`${DAILY_API}/schedule`, { method: 'PUT', json: input }),
    onSuccess: (schedule) => {
      queryClient.setQueryData(keys.schedule, schedule);
      void queryClient.invalidateQueries({ queryKey: keys.preview });
    },
  });
}

export function useDailyPins() {
  return useQuery({ queryKey: keys.pins, queryFn: () => apiFetch<DailyPinDto[]>(`${DAILY_API}/pins`) });
}

export function useAddDailyPin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DailyPinInput) => apiFetch<DailyPinDto[]>(`${DAILY_API}/pins`, { method: 'POST', json: input }),
    onSuccess: (pins) => {
      queryClient.setQueryData(keys.pins, pins);
      void queryClient.invalidateQueries({ queryKey: keys.preview });
    },
  });
}

export function useRemoveDailyPin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<DailyPinDto[]>(`${DAILY_API}/pins/${id}`, { method: 'DELETE' }),
    onSuccess: (pins) => {
      queryClient.setQueryData(keys.pins, pins);
      void queryClient.invalidateQueries({ queryKey: keys.preview });
    },
  });
}

/** Today's drop; polls while images or captions are still on their way. */
export function useDailyToday() {
  return useQuery({
    queryKey: keys.today,
    queryFn: () => apiFetch<DailyTodayDto>(`${DAILY_API}/today`),
    refetchInterval: (query) => (isBusy(query.state.data) ? 4_000 : 60_000),
  });
}

function isBusy(data: DailyTodayDto | undefined): boolean {
  return data?.run ? dropInProgress(data.run) : false;
}

export function useDailyPreview(enabled: boolean) {
  return useQuery({ queryKey: keys.preview, queryFn: () => apiFetch<DailyPreviewDto>(`${DAILY_API}/preview`), enabled, staleTime: 0 });
}

export function useRunDailyNow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<DailyPreviewDto>(`${DAILY_API}/run`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['daily'] });
    },
  });
}

/** "Clear today's drop": deletes it so it can be made again today. */
export function useClearDailyToday() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<DailyClearDto>(`${DAILY_API}/today`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['daily'] });
    },
  });
}

/** A fresh signed download link for one image (media detail). */
export async function downloadUrlFor(assetId: string): Promise<string> {
  const detail = await apiFetch<MediaAssetDetailDto>(`${MEDIA_API}/${assetId}`);
  return detail.downloadUrl;
}

export function useImageModels() {
  return useQuery({ queryKey: ['models', 'image'], queryFn: () => apiFetch<AiModelDto[]>(`${MODELS_API}?capability=image`), staleTime: 600_000 });
}

/** Product names for pins (first 100 products; pins are few). */
export function useProductNames() {
  return useQuery({
    queryKey: ['daily', 'product-names'],
    queryFn: async () => {
      const page = await apiFetch<ProductPageDto>(`${PRODUCTS_API}?limit=100`);
      return new Map(page.items.map((p) => [p.id, { name: p.name, priceCents: p.priceCents }]));
    },
    staleTime: 60_000,
  });
}

/** Example image per template, for the template cards. */
export function useTemplatePreviews() {
  return useQuery({ queryKey: ['templates', 'previews'], queryFn: () => apiFetch<TemplatePreviewsDto>(TEMPLATE_PREVIEWS_API), staleTime: 600_000 });
}

/** The user's own templates (same cache entry as /templates). */
export function useOwnTemplates() {
  return useQuery({ queryKey: CUSTOM_TEMPLATES_QUERY_KEY, queryFn: () => apiFetch<CustomTemplateDto[]>(CUSTOM_TEMPLATES_API), staleTime: 60_000 });
}
