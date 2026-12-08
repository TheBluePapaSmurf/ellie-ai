'use client';

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@ellie/ui';
import {
  PRODUCTS_API,
  type CreateProductInput,
  type ProductDetailDto,
  type ProductPageDto,
  type UpdateProductInput,
  type UploadTicket,
} from '../contracts';

/** Query keys in one place, so invalidation never misses a cached view. */
export const productKeys = {
  all: ['products'] as const,
  list: () => [...productKeys.all, 'list'] as const,
  detail: (id: string) => [...productKeys.all, 'detail', id] as const,
};

/** Pages of the user's products, newest first; `search` filters on name, brand and TikTok id. */
export function useProductList(pageSize = 24, search = '') {
  const q = search.trim();
  return useInfiniteQuery({
    // The list key stays a prefix, so invalidating productKeys.list() also refreshes searches.
    queryKey: q ? [...productKeys.list(), { q }] : productKeys.list(),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(pageSize) });
      if (pageParam) params.set('cursor', pageParam);
      if (q) params.set('q', q);
      return apiFetch<ProductPageDto>(`${PRODUCTS_API}?${params}`);
    },
    getNextPageParam: (last) => last.nextCursor,
    // Keep the previous results on screen while a new search loads.
    placeholderData: keepPreviousData,
  });
}

export function useProduct(id: string | undefined) {
  return useQuery({
    queryKey: productKeys.detail(id ?? ''),
    queryFn: () => apiFetch<ProductDetailDto>(`${PRODUCTS_API}/${id}`),
    enabled: Boolean(id),
  });
}

export function useSaveProduct(id?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateProductInput | UpdateProductInput) =>
      apiFetch<ProductDetailDto>(id ? `${PRODUCTS_API}/${id}` : PRODUCTS_API, {
        method: id ? 'PATCH' : 'POST',
        json: input,
      }),
    onSuccess: (product) => {
      queryClient.setQueryData(productKeys.detail(product.id), product);
      void queryClient.invalidateQueries({ queryKey: productKeys.list() });
    },
  });
}

/** Detects the house style from the product photos (force = replace a style the user edited). */
export function useDetectBrandStyle(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (force: boolean) => apiFetch<ProductDetailDto>(`${PRODUCTS_API}/${id}/brand-style/detect`, { method: 'POST', json: { force } }),
    onSuccess: (product) => {
      queryClient.setQueryData(productKeys.detail(product.id), product);
      void queryClient.invalidateQueries({ queryKey: productKeys.list() });
    },
  });
}

/** Stars a product: favourites are in every Daily Drop. */
export function useToggleFavorite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) =>
      apiFetch<ProductDetailDto>(`${PRODUCTS_API}/${id}`, { method: 'PATCH', json: { favorite } }),
    onSuccess: (product) => {
      queryClient.setQueryData(productKeys.detail(product.id), product);
      void queryClient.invalidateQueries({ queryKey: productKeys.list() });
    },
  });
}

export function useDeleteProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`${PRODUCTS_API}/${id}`, { method: 'DELETE' }),
    onSuccess: (_result, id) => {
      queryClient.removeQueries({ queryKey: productKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: productKeys.list() });
    },
  });
}

export function requestUploadTicket(file: File): Promise<UploadTicket> {
  return apiFetch<UploadTicket>(`${PRODUCTS_API}/uploads`, {
    method: 'POST',
    json: { contentType: file.type, sizeBytes: file.size },
  });
}
