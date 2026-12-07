import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CustomReportDTO,
  CustomReportInput,
  CustomReportsDTO,
  ReportDef,
  ReportFilters,
  ReportFolderDTO,
  ReportFormat,
  ReportOptionsDTO,
  ReportRunDTO,
  ReportScheduleDTO,
  ReportScheduleInput,
} from '@fieldops/shared';
import { api, ApiError, downloadFile } from './api';
import { toQuery } from './organization';

/** One cache root: custom reports, folders and schedules refer to each other. */
export const reportKeys = { all: ['reports'] as const };
const key = (...parts: unknown[]) => ['reports', ...parts] as const;
const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);

/* ---------------- Queries ---------------- */
export const useReportCatalogue = () => useQuery({ queryKey: key('catalogue'), queryFn: ({ signal }) => api.get<ReportDef[]>('/reports/catalogue', signal), staleTime: 60_000 });
export const useReportOptions = () => useQuery({ queryKey: key('options'), queryFn: ({ signal }) => api.get<ReportOptionsDTO>('/reports/options', signal), staleTime: 30_000 });
export const useCustomReports = () => useQuery({ queryKey: key('custom'), queryFn: ({ signal }) => api.get<CustomReportsDTO>('/reports/custom', signal) });
export const useReportSchedules = () => useQuery({ queryKey: key('schedules'), queryFn: ({ signal }) => api.get<ReportScheduleDTO[]>('/reports/schedules', signal) });
export const useScheduleRuns = (id: string | undefined) =>
  useQuery({ queryKey: key('runs', id), queryFn: ({ signal }) => api.get<ReportRunDTO[]>(`/reports/schedules/${id}/runs`, signal), enabled: !!id });

/* ---------------- Mutations ---------------- */
function useReportMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: reportKeys.all });
      await qc.invalidateQueries({ queryKey: reportKeys.all });
    },
  });
}

export const useSaveCustomReport = () =>
  useReportMutation(({ id, input }: { id?: string; input: CustomReportInput }) => (id ? api.put<CustomReportDTO>(`/reports/custom/${id}`, input) : api.post<CustomReportDTO>('/reports/custom', input)));
export const useMoveCustomReport = () => useReportMutation(({ id, folderId }: { id: string; folderId: string | null }) => api.patch<CustomReportDTO>(`/reports/custom/${id}/folder`, { folderId }));
export const useDeleteCustomReport = () => useReportMutation((id: string) => api.delete<void>(`/reports/custom/${id}`));

export const useSaveFolder = () =>
  useReportMutation(({ id, name }: { id?: string; name: string }) => (id ? api.put<ReportFolderDTO>(`/reports/folders/${id}`, { name }) : api.post<ReportFolderDTO>('/reports/folders', { name })));
export const useReorderFolders = () => useReportMutation((ids: string[]) => api.post<{ ok: true }>('/reports/folders/reorder', { ids }));
export const useDeleteFolder = () => useReportMutation((id: string) => api.delete<void>(`/reports/folders/${id}`));

export const useSaveSchedule = () =>
  useReportMutation(({ id, input }: { id?: string; input: ReportScheduleInput }) => (id ? api.put<ReportScheduleDTO>(`/reports/schedules/${id}`, input) : api.post<ReportScheduleDTO>('/reports/schedules', input)));
export const useSetScheduleActive = () => useReportMutation(({ id, active }: { id: string; active: boolean }) => api.patch<ReportScheduleDTO>(`/reports/schedules/${id}`, { active }));
export const useDeleteSchedule = () => useReportMutation((id: string) => api.delete<void>(`/reports/schedules/${id}`));
export const useRunSchedule = () => useReportMutation((id: string) => api.post<ReportRunDTO>(`/reports/schedules/${id}/run`));

/* ---------------- Downloads ---------------- */
export const downloadReport = (p: ReportFilters & { report: string; from: string; to: string; format: ReportFormat }) =>
  downloadFile(`/reports/download${q(p)}`, `${p.report}-${p.from}-to-${p.to}.${p.format}`);
export const downloadCustomReport = (id: string, p: { from: string; to: string; format: ReportFormat }) => downloadFile(`/reports/custom/${id}/download${q(p)}`, `report-${p.from}-to-${p.to}.${p.format}`);
export const downloadRunFile = (scheduleId: string, run: ReportRunDTO) => downloadFile(`/reports/schedules/${scheduleId}/runs/${run.id}/file`, run.fileName ?? 'report');
