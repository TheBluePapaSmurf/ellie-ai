'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@ellie/ui';
import { CUSTOM_TEMPLATES_API, CUSTOM_TEMPLATES_QUERY_KEY, type CustomTemplateDto, type SaveCustomTemplateInput } from '../contracts';

export function useCustomTemplates() {
  return useQuery({ queryKey: CUSTOM_TEMPLATES_QUERY_KEY, queryFn: () => apiFetch<CustomTemplateDto[]>(CUSTOM_TEMPLATES_API) });
}

export function useCustomTemplate(id: string | undefined) {
  return useQuery({
    queryKey: [...CUSTOM_TEMPLATES_QUERY_KEY, id ?? ''],
    queryFn: () => apiFetch<CustomTemplateDto>(`${CUSTOM_TEMPLATES_API}/${id}`),
    enabled: Boolean(id),
  });
}

/** Every change also refreshes the Studio's template list (query key `['templates']` is the prefix). */
function useTemplateMutation<TInput, TResult>(request: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['templates'] }),
  });
}

export const useSaveCustomTemplate = () =>
  useTemplateMutation(({ id, input }: { id?: string; input: SaveCustomTemplateInput }) =>
    id
      ? apiFetch<CustomTemplateDto>(`${CUSTOM_TEMPLATES_API}/${id}`, { method: 'PUT', json: input })
      : apiFetch<CustomTemplateDto>(CUSTOM_TEMPLATES_API, { method: 'POST', json: input }),
  );

export const useDeleteCustomTemplate = () => useTemplateMutation((id: string) => apiFetch<void>(`${CUSTOM_TEMPLATES_API}/${id}`, { method: 'DELETE' }));
