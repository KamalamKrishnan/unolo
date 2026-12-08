import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationCategory, NotificationCountsDTO, NotificationListDTO, NotificationPreferencesDTO } from '@fieldops/shared';
import { api, ApiError } from './api';

/** One cache root: the list pages and the unread counts change together. */
export const notificationKeys = { all: ['notifications'] as const };
const key = (...parts: unknown[]) => ['notifications', ...parts] as const;

/** How often the bell checks for new notifications while the panel is open in a visible tab. */
export const NOTIFICATION_POLL_MS = 30_000;

export interface NotificationFilter {
  category?: NotificationCategory;
  unread?: boolean;
  limit?: number;
}

function listPath(f: NotificationFilter, before?: string) {
  const sp = new URLSearchParams();
  if (f.category) sp.set('category', f.category);
  if (f.unread) sp.set('unread', 'true');
  if (f.limit) sp.set('limit', String(f.limit));
  if (before) sp.set('before', before);
  const s = sp.toString();
  return `/notifications${s ? `?${s}` : ''}`;
}

export const useUnreadNotifications = () =>
  useQuery({
    queryKey: key('unread'),
    queryFn: ({ signal }) => api.get<NotificationCountsDTO>('/notifications/unread-count', signal),
    refetchInterval: NOTIFICATION_POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });

/** Newest first; `fetchNextPage` loads older ones. */
export const useNotifications = (f: NotificationFilter, enabled = true) =>
  useInfiniteQuery({
    queryKey: key('list', f),
    queryFn: ({ signal, pageParam }) => api.get<NotificationListDTO>(listPath(f, pageParam), signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  });

export const useNotificationPreferences = (enabled = true) =>
  useQuery({ queryKey: key('preferences'), queryFn: ({ signal }) => api.get<NotificationPreferencesDTO>('/notifications/preferences', signal), enabled });

function useNotificationMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}

export const useMarkNotificationRead = () => useNotificationMutation(({ id, read }: { id: string; read: boolean }) => api.post<NotificationCountsDTO>(`/notifications/${id}/read`, { read }));
export const useMarkAllNotificationsRead = () =>
  useNotificationMutation((category: NotificationCategory | undefined) => api.post<{ updated: number; unread: NotificationCountsDTO }>('/notifications/read-all', category ? { category } : {}));
export const useSaveNotificationPreferences = () => useNotificationMutation((muted: NotificationCategory[]) => api.put<NotificationPreferencesDTO>('/notifications/preferences', { muted }));
