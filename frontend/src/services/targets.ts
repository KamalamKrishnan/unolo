import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Paginated, TargetDetailDTO, TargetDTO, TargetInput, TargetMetric, TargetOptionsDTO, TargetOverviewDTO, TargetStatus } from '@fieldops/shared';
import { api, ApiError } from './api';
import { toQuery } from './organization';

/** One cache root: saving or deleting a target changes the list, the overview and the detail. */
export const targetKeys = { all: ['targets'] as const };
const key = (...parts: unknown[]) => ['targets', ...parts] as const;

export interface TargetFilters {
  search: string;
  status: TargetStatus[];
  metric: TargetMetric[];
  assigneeType: 'all' | 'employee' | 'team';
  teamId: string[];
  employeeId: string[];
  from?: string;
  to?: string;
}
export type TargetListParams = TargetFilters & { page: number; pageSize: number; sort?: string };

export const useTargets = (p: TargetListParams) =>
  useQuery({
    queryKey: key('list', p),
    queryFn: ({ signal }) => api.get<Paginated<TargetDTO>>('/targets' + toQuery(p as unknown as Record<string, string | number | string[] | undefined>), signal),
    placeholderData: keepPreviousData,
  });
export const useTarget = (id: string | null | undefined) => useQuery({ queryKey: key('detail', id), queryFn: ({ signal }) => api.get<TargetDetailDTO>(`/targets/${id}`, signal), enabled: !!id });
export const useTargetOverview = (month: string | undefined) =>
  useQuery({ queryKey: key('overview', month), queryFn: ({ signal }) => api.get<TargetOverviewDTO>('/targets/overview' + toQuery({ month }), signal), placeholderData: keepPreviousData });
export const useTargetOptions = () => useQuery({ queryKey: key('options'), queryFn: ({ signal }) => api.get<TargetOptionsDTO>('/targets/options', signal), staleTime: 60_000 });

function useTargetMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: targetKeys.all }) });
}

export const useSaveTarget = () =>
  useTargetMutation(({ id, input }: { id?: string; input: TargetInput }) => (id ? api.put<TargetDetailDTO>(`/targets/${id}`, input) : api.post<TargetDetailDTO>('/targets', input)));
export const useDeleteTargets = () => useTargetMutation((ids: string[]) => api.post<{ deleted: number; skipped: number }>('/targets/delete', { ids }));
