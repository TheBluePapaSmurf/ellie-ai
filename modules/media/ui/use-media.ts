'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@ellie/ui';
import {
  MEDIA_API,
  type ListMediaQuery,
  type MediaAssetDetailDto,
  type MediaExportDto,
  type MediaPageDto,
} from '../contracts';

export type MediaFilters = Pick<ListMediaQuery, 'productId' | 'templateId' | 'period'>;

export const mediaKeys = {
  all: ['media'] as const,
  list: (filters: MediaFilters) => ['media', 'list', filters] as const,
  detail: (id: string) => ['media', 'detail', id] as const,
  export: (id: string) => ['media', 'export', id] as const,
};

const PAGE_SIZE = 48;

export function useMediaList(filters: MediaFilters) {
  return useInfiniteQuery({
    queryKey: mediaKeys.list(filters),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), period: filters.period });
      if (filters.productId) params.set('productId', filters.productId);
      if (filters.templateId) params.set('templateId', filters.templateId);
      if (pageParam) params.set('cursor', pageParam);
      return apiFetch<MediaPageDto>(`${MEDIA_API}?${params}`);
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useMediaDetail(id: string | null) {
  return useQuery({
    queryKey: mediaKeys.detail(id ?? ''),
    queryFn: () => apiFetch<MediaAssetDetailDto>(`${MEDIA_API}/${id}`),
    enabled: Boolean(id),
    // Download links are signed for 15 minutes; refresh well before that.
    staleTime: 5 * 60_000,
  });
}

export function useDeleteMedia() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`${MEDIA_API}/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: mediaKeys.all }),
  });
}

export function useCreateExport() {
  return useMutation({
    mutationFn: (assetIds: string[]) => apiFetch<MediaExportDto>(`${MEDIA_API}/exports`, { method: 'POST', json: { assetIds } }),
  });
}

/** Polls an export until it is ready or failed (zips take a few seconds). */
export function useExport(id: string | null) {
  return useQuery({
    queryKey: mediaKeys.export(id ?? ''),
    queryFn: () => apiFetch<MediaExportDto>(`${MEDIA_API}/exports/${id}`),
    enabled: Boolean(id),
    refetchInterval: (q) => (q.state.data && ['ready', 'failed'].includes(q.state.data.status) ? false : 1500),
  });
}
