'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@ellie/ui';
import {
  AVATARS_API,
  type AvatarDto,
  type CreateAvatarInput,
  type CreateSelfAvatarInput,
  type RegenerateAvatarInput,
  type UpdateSelfAvatarInput,
} from '../contracts';

export const avatarKeys = { list: ['avatars', 'list'] as const };

/** Polls while a portrait is being created; idle otherwise. */
export function useAvatars() {
  return useQuery({
    queryKey: avatarKeys.list,
    queryFn: () => apiFetch<AvatarDto[]>(AVATARS_API),
    refetchInterval: (q) => (q.state.data?.some((a) => a.status === 'generating') ? 3000 : false),
  });
}

function useAvatarMutation<TInput>(request: (input: TInput) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: avatarKeys.list });
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
    },
  });
}

export const useCreateAvatar = () =>
  useAvatarMutation((input: CreateAvatarInput) => apiFetch<AvatarDto>(AVATARS_API, { method: 'POST', json: input }));

export const useRegenerateAvatar = () =>
  useAvatarMutation(({ id, ...input }: RegenerateAvatarInput & { id: string }) =>
    apiFetch<AvatarDto>(`${AVATARS_API}/${id}/regenerate`, { method: 'POST', json: input }),
  );

export const useDeleteAvatar = () =>
  useAvatarMutation((id: string) => apiFetch<void>(`${AVATARS_API}/${id}`, { method: 'DELETE' }));

/** Signed URL for one of your own photos (uploaded straight to storage). */
export function requestAvatarUpload(file: File) {
  return apiFetch<{ uploadKey: string; url: string; method: string; headers: Record<string, string> }>(`${AVATARS_API}/uploads`, {
    method: 'POST',
    json: { contentType: file.type, sizeBytes: file.size },
  });
}

export const useCreateSelfAvatar = () =>
  useAvatarMutation((input: CreateSelfAvatarInput) => apiFetch<AvatarDto>(`${AVATARS_API}/self`, { method: 'POST', json: input }));

export const useUpdateSelfAvatar = () =>
  useAvatarMutation(({ id, ...input }: UpdateSelfAvatarInput & { id: string }) =>
    apiFetch<AvatarDto>(`${AVATARS_API}/${id}/self`, { method: 'PUT', json: input }),
  );
