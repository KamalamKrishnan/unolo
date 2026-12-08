import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AttendanceEmployeeOption,
  ClientPickDTO,
  Paginated,
  TaskBulkResult,
  TaskDetailDTO,
  TaskDTO,
  TaskFormOptionsDTO,
  TaskInput,
  TaskOverviewDTO,
  TaskReassignInput,
  TaskRescheduleInput,
  TaskSimulateInput,
  TaskStatus,
} from '@fieldops/shared';
import { api, ApiError, downloadFile } from './api';
import { toQuery } from './organization';

export const taskKeys = {
  all: ['tasks'] as const,
  list: (p: object) => ['tasks', 'list', p] as const,
  detail: (id: string) => ['tasks', 'detail', id] as const,
  overview: (p: object) => ['tasks', 'overview', p] as const,
};

const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);

export interface TaskListParams {
  page: number;
  pageSize: number;
  search: string;
  teamId: string[];
  templateId: string[];
  status: TaskStatus | 'all';
  from: string;
  to: string;
}
export type TaskOverviewParams = { from: string; to: string; teamId: string[]; templateId: string[] };

/* ---------------- Queries ---------------- */
export const useTaskConfig = () => useQuery({ queryKey: ['tasks', 'config'], queryFn: ({ signal }) => api.get<{ deviceSimulator: boolean }>('/tasks/config', signal), staleTime: Infinity });
export const useTaskOptions = (enabled = true) =>
  useQuery({ queryKey: ['tasks', 'options'], queryFn: ({ signal }) => api.get<TaskFormOptionsDTO>('/tasks/options', signal), staleTime: 30_000, enabled });
export const useTaskEmployees = (enabled: boolean) =>
  useQuery({ queryKey: ['tasks', 'employees'], queryFn: ({ signal }) => api.get<AttendanceEmployeeOption[]>('/tasks/employees', signal), staleTime: 30_000, enabled });
/** Clients the caller can see, for the task form (first 500 by name; filtered in the picker). */
export const useTaskClients = (enabled: boolean) =>
  useQuery({ queryKey: ['tasks', 'clients'], queryFn: ({ signal }) => api.get<ClientPickDTO[]>('/tasks/clients', signal), staleTime: 30_000, enabled });
export const useTasks = (p: TaskListParams) =>
  useQuery({ queryKey: taskKeys.list(p), queryFn: ({ signal }) => api.get<Paginated<TaskDTO>>('/tasks' + q(p), signal), placeholderData: keepPreviousData });
export const useTask = (id: string | undefined) =>
  useQuery({ queryKey: taskKeys.detail(id ?? ''), queryFn: ({ signal }) => api.get<TaskDetailDTO>(`/tasks/${id}`, signal), enabled: !!id });
export const useTaskOverview = (p: TaskOverviewParams, enabled = true) =>
  useQuery({ queryKey: taskKeys.overview(p), queryFn: ({ signal }) => api.get<TaskOverviewDTO>('/tasks/overview' + q(p), signal), placeholderData: keepPreviousData, enabled });

/* ---------------- Mutations ---------------- */
function useTaskMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: taskKeys.all }) });
}

export const useCreateTask = () => useTaskMutation((input: TaskInput) => api.post<TaskDetailDTO>('/tasks', input));
export const useUpdateTask = () => useTaskMutation(({ id, input }: { id: string; input: TaskInput }) => api.put<TaskDetailDTO>(`/tasks/${id}`, input));
export const useRescheduleTasks = () => useTaskMutation((input: TaskRescheduleInput) => api.post<TaskBulkResult>('/tasks/bulk/reschedule', input));
export const useReassignTasks = () => useTaskMutation((input: TaskReassignInput) => api.post<TaskBulkResult>('/tasks/bulk/reassign', input));
export const useDeleteTasks = () => useTaskMutation((ids: string[]) => api.post<TaskBulkResult>('/tasks/bulk/delete', { ids }));
export const useSimulateTask = () => useTaskMutation(({ id, input }: { id: string; input: TaskSimulateInput }) => api.post<TaskDetailDTO>(`/tasks/${id}/simulate`, input));

export const downloadTasksCsv = (p: Omit<TaskListParams, 'page' | 'pageSize'>) => downloadFile(`/tasks.csv${q(p)}`, `tasks-${p.from}-to-${p.to}.csv`);
