'use client';

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@ellie/ui';
import {
  PRODUCTS_API,
  productFilterParams,
  type BrandCountDto,
  type BulkResultDto,
  type CreateProductInput,
  type ProductFilters,
  type ProductSummaryDto,
  type ProductDetailDto,
  type ProductPageDto,
  type UpdateProductInput,
  type UploadTicket,
} from '../contracts';

/** Query key prefix of the product lists (use-product-lists.ts); product changes alter their counts. */
export const PRODUCT_LIST_KEY = ['product-lists'] as const;

/** Query keys in one place, so invalidation never misses a cached view. */
export const productKeys = {
  all: ['products'] as const,
  list: () => [...productKeys.all, 'list'] as const,
  brands: () => [...productKeys.all, 'brands'] as const,
  detail: (id: string) => [...productKeys.all, 'detail', id] as const,
};

/** Pages of the user's products: newest first or A–Z, narrowed by search words, favourites, brand and list. */
export function useProductList(pageSize = 24, filters: ProductFilters = {}) {
  const params = productFilterParams(filters);
  const key = params.toString();
  return useInfiniteQuery({
    // The list key stays a prefix, so invalidating productKeys.list() also refreshes filtered views.
    queryKey: key ? [...productKeys.list(), key] : productKeys.list(),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams(params);
      query.set('limit', String(pageSize));
      if (pageParam) query.set('cursor', pageParam);
      return apiFetch<ProductPageDto>(`${PRODUCTS_API}?${query}`);
    },
    getNextPageParam: (last) => last.nextCursor,
    // Keep the previous results on screen while a new search loads.
    placeholderData: keepPreviousData,
  });
}

/** Every product matching the filters (e.g. a whole list), paging through at 100 per request, up to `max`. */
export async function fetchAllProducts(filters: ProductFilters, max = 1000): Promise<ProductSummaryDto[]> {
  const all: ProductSummaryDto[] = [];
  let cursor: string | null = null;
  do {
    const query = productFilterParams(filters);
    query.set('limit', '100');
    if (cursor) query.set('cursor', cursor);
    const page: ProductPageDto = await apiFetch<ProductPageDto>(`${PRODUCTS_API}?${query}`);
    all.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && all.length < max);
  return all.slice(0, max);
}

/** Brands in the library with their counts (the brand filter's choices). */
export function useBrands() {
  return useQuery({ queryKey: productKeys.brands(), queryFn: () => apiFetch<BrandCountDto[]>(`${PRODUCTS_API}/brands`) });
}

/** Refreshes everything a product change can affect: lists of products, brands and list counts. */
function useInvalidateProducts() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: productKeys.list() });
    void queryClient.invalidateQueries({ queryKey: productKeys.brands() });
    void queryClient.invalidateQueries({ queryKey: PRODUCT_LIST_KEY });
  };
}

/** Favourites or un-favourites several products at once. */
export function useBulkFavorite() {
  const invalidate = useInvalidateProducts();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { productIds: string[]; favorite: boolean }) =>
      apiFetch<BulkResultDto>(`${PRODUCTS_API}/bulk/favorite`, { method: 'POST', json: input }),
    onSuccess: (_result, input) => {
      input.productIds.forEach((id) => void queryClient.invalidateQueries({ queryKey: productKeys.detail(id) }));
      invalidate();
    },
  });
}

/** Removes products from the library (soft delete: earlier content keeps them; they leave every list). */
export function useBulkDelete() {
  const invalidate = useInvalidateProducts();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (productIds: string[]) => apiFetch<BulkResultDto>(`${PRODUCTS_API}/bulk/delete`, { method: 'POST', json: { productIds } }),
    onSuccess: (_result, productIds) => {
      productIds.forEach((id) => queryClient.removeQueries({ queryKey: productKeys.detail(id) }));
      invalidate();
    },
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
      void queryClient.invalidateQueries({ queryKey: productKeys.brands() });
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
      void queryClient.invalidateQueries({ queryKey: productKeys.brands() });
      void queryClient.invalidateQueries({ queryKey: PRODUCT_LIST_KEY });
    },
  });
}

export function requestUploadTicket(file: File): Promise<UploadTicket> {
  return apiFetch<UploadTicket>(`${PRODUCTS_API}/uploads`, {
    method: 'POST',
    json: { contentType: file.type, sizeBytes: file.size },
  });
}
