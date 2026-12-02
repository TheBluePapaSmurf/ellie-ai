'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { apiFetch } from '@ellie/ui';
import {
  MAX_DELETE_ASSETS,
  MEDIA_API,
  type DeleteMediaResult,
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

/**
 * Deletes images (any number; sent in batches the API accepts). They disappear from the grid at
 * once; the stored files are removed by the worker shortly after.
 */
export function useDeleteMedia() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: readonly string[]) => {
      let deleted = 0;
      for (let i = 0; i < ids.length; i += MAX_DELETE_ASSETS) {
        const assetIds = ids.slice(i, i + MAX_DELETE_ASSETS);
        deleted += (await apiFetch<DeleteMediaResult>(`${MEDIA_API}/delete`, { method: 'POST', json: { assetIds } })).deleted;
      }
      return deleted;
    },
    onSuccess: (_deleted, ids) => {
      const gone = new Set(ids);
      queryClient.setQueriesData<InfiniteData<MediaPageDto>>({ queryKey: ['media', 'list'] }, (data) =>
        data ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.filter((item) => !gone.has(item.id)) })) } : data,
      );
      void queryClient.invalidateQueries({ queryKey: mediaKeys.all });
    },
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
