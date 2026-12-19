'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@ellie/ui';
import { PRODUCT_LISTS_API, type ProductListDto } from '../contracts';
import { PRODUCT_LIST_KEY, productKeys } from './use-products';

export const productListKeys = { all: PRODUCT_LIST_KEY };

/** The user's named product lists, A–Z, with their live product counts. */
export function useProductLists() {
  return useQuery({ queryKey: productListKeys.all, queryFn: () => apiFetch<ProductListDto[]>(PRODUCT_LISTS_API) });
}

function useListMutation<TInput>(request: (input: TInput) => Promise<ProductListDto | void>, refreshProducts: boolean) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: productListKeys.all });
      // A list filter on the library shows other products after a change.
      if (refreshProducts) void queryClient.invalidateQueries({ queryKey: productKeys.list() });
    },
  });
}

/** Makes a list, optionally with products in it right away (e.g. the current selection). */
export function useCreateList() {
  return useListMutation(
    (input: { name: string; productIds?: string[] }) =>
      apiFetch<ProductListDto>(PRODUCT_LISTS_API, { method: 'POST', json: { name: input.name, productIds: input.productIds ?? [] } }),
    true,
  );
}

export function useRenameList() {
  return useListMutation(
    ({ id, name }: { id: string; name: string }) => apiFetch<ProductListDto>(`${PRODUCT_LISTS_API}/${id}`, { method: 'PATCH', json: { name } }),
    false,
  );
}

/** Deletes the list; its products stay in the library. */
export function useDeleteList() {
  return useListMutation((id: string) => apiFetch<void>(`${PRODUCT_LISTS_API}/${id}`, { method: 'DELETE' }), true);
}

/** Adds and/or removes products in a list. */
export function useChangeListProducts() {
  return useListMutation(
    ({ id, add = [], remove = [] }: { id: string; add?: string[]; remove?: string[] }) =>
      apiFetch<ProductListDto>(`${PRODUCT_LISTS_API}/${id}/products`, { method: 'PATCH', json: { add, remove } }),
    true,
  );
}
