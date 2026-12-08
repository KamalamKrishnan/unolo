import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AnnouncementDTO, AnnouncementInput, LiveAnnouncementDTO } from '@fieldops/shared';
import { api, ApiError } from './api';

const keys = { all: ['announcements'] as const, list: ['announcements', 'list'] as const, live: ['announcements', 'live'] as const };

export const useAnnouncements = () => useQuery({ queryKey: keys.list, queryFn: ({ signal }) => api.get<AnnouncementDTO[]>('/settings/announcements', signal) });
/** Checked on sign-in and every 10 minutes. */
export const useLiveAnnouncements = () =>
  useQuery({ queryKey: keys.live, queryFn: ({ signal }) => api.get<LiveAnnouncementDTO[]>('/announcements/live', signal), staleTime: 5 * 60_000, refetchInterval: 10 * 60_000, retry: false });

function useAnnouncementMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }) });
}
export const useSaveAnnouncement = () =>
  useAnnouncementMutation(({ id, input }: { id?: string; input: AnnouncementInput }) => (id ? api.put<unknown>(`/settings/announcements/${id}`, input) : api.post<unknown>('/settings/announcements', input)));
export const useDeleteAnnouncement = () => useAnnouncementMutation((id: string) => api.delete<void>(`/settings/announcements/${id}`));
export const useDismissAnnouncement = () => useAnnouncementMutation((id: string) => api.post<void>(`/announcements/${id}/dismiss`));
