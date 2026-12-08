import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Paginated, PjpDecisionInput, PjpDecisionResult, PjpDTO, PjpInput, PjpOptionsDTO, PjpStatus, RouteDTO, RouteInput } from '@fieldops/shared';
import { api, ApiError } from './api';
import { toQuery } from './organization';
import { taskKeys } from './tasks';

/** Tasks → Routes and PJP Requests. */
const keys = {
  routes: (p: object) => ['routes', p] as const,
  pjps: (p: object) => ['pjp-requests', p] as const,
  pjpOptions: ['pjp-requests', 'options'] as const,
};
const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);

export interface RouteListParams {
  page: number;
  pageSize: number;
  search: string;
  status: 'active' | 'inactive' | 'all';
}
export interface PjpListParams {
  page: number;
  pageSize: number;
  search: string;
  teamId: string[];
  status: PjpStatus | 'all';
}

export const useRoutes = (p: RouteListParams) => useQuery({ queryKey: keys.routes(p), queryFn: ({ signal }) => api.get<Paginated<RouteDTO>>('/routes' + q(p), signal), placeholderData: keepPreviousData });
export const usePjps = (p: PjpListParams) => useQuery({ queryKey: keys.pjps(p), queryFn: ({ signal }) => api.get<Paginated<PjpDTO>>('/pjp-requests' + q(p), signal), placeholderData: keepPreviousData });
export const usePjpOptions = (enabled = true) => useQuery({ queryKey: keys.pjpOptions, queryFn: ({ signal }) => api.get<PjpOptionsDTO>('/pjp-requests/options', signal), staleTime: 30_000, enabled });

function useJourneyMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>, alsoTasks = false) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['routes'] }), qc.invalidateQueries({ queryKey: ['pjp-requests'] }), alsoTasks ? qc.invalidateQueries({ queryKey: taskKeys.all }) : null]);
    },
  });
}

export const useSaveRoute = () => useJourneyMutation(({ id, input }: { id?: string; input: RouteInput }) => (id ? api.put<RouteDTO>(`/routes/${id}`, input) : api.post<RouteDTO>('/routes', input)));
export const useDeleteRoute = () => useJourneyMutation((id: string) => api.delete<void>(`/routes/${id}`));
export const useCreatePjp = () => useJourneyMutation((input: PjpInput) => api.post<PjpDTO>('/pjp-requests', input));
export const useDecidePjp = () => useJourneyMutation(({ id, input }: { id: string; input: PjpDecisionInput }) => api.post<PjpDecisionResult>(`/pjp-requests/${id}/decision`, input), true);
export const useCancelPjp = () => useJourneyMutation((id: string) => api.post<PjpDTO>(`/pjp-requests/${id}/cancel`, {}));
