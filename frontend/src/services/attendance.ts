import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AttendanceEmployeeOption,
  AttendanceOverviewDTO,
  DevicePunchInput,
  MarkAttendanceInput,
  MusterRow,
  Paginated,
  PunchDTO,
  RegularisationDecision,
  RegularisationDTO,
  RegularisationInput,
  RosterRow,
  RosterSetInput,
  ShiftDTO,
  ShiftInput,
  WeeklyPatternInput,
  WeeklyShiftRow,
} from '@fieldops/shared';
import { api, ApiError, downloadFile } from './api';
import { toQuery } from './organization';

export interface ListParams {
  page: number;
  pageSize: number;
  search?: string;
  teamId?: string[];
}
export type RangeParams = ListParams & { from: string; to: string };

export const attKeys = {
  all: ['attendance'] as const,
  config: ['attendance', 'config'] as const,
  overview: (p: object) => ['attendance', 'overview', p] as const,
  shifts: ['attendance', 'shifts'] as const,
  weekly: (p: object) => ['attendance', 'weekly', p] as const,
  roster: (p: object) => ['attendance', 'roster', p] as const,
  muster: (p: object) => ['attendance', 'muster', p] as const,
  punches: (p: object) => ['attendance', 'punches', p] as const,
  regularisations: (p: object) => ['attendance', 'regularisations', p] as const,
};

const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);

/* ---------------- Queries ---------------- */
export const useAttendanceConfig = () => useQuery({ queryKey: attKeys.config, queryFn: () => api.get<{ deviceSimulator: boolean }>('/attendance/config'), staleTime: Infinity });
export const useAttendanceEmployees = (search = '', enabled = true) =>
  useQuery({
    queryKey: ['attendance', 'employees', search],
    queryFn: ({ signal }) => api.get<AttendanceEmployeeOption[]>('/attendance/employees' + q({ search }), signal),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    enabled,
  });
export const useAttendanceOverview = (p: { days: number; teamId: string[] }) =>
  useQuery({ queryKey: attKeys.overview(p), queryFn: ({ signal }) => api.get<AttendanceOverviewDTO>('/attendance/overview' + q(p), signal), placeholderData: keepPreviousData, refetchInterval: 60_000 });
export const useShifts = () => useQuery({ queryKey: attKeys.shifts, queryFn: () => api.get<ShiftDTO[]>('/attendance/shifts') });
export const useWeeklyShifts = (p: ListParams) =>
  useQuery({ queryKey: attKeys.weekly(p), queryFn: ({ signal }) => api.get<Paginated<WeeklyShiftRow>>('/attendance/weekly-shifts' + q(p), signal), placeholderData: keepPreviousData });
export const useRoster = (p: RangeParams) =>
  useQuery({ queryKey: attKeys.roster(p), queryFn: ({ signal }) => api.get<Paginated<RosterRow>>('/attendance/roster' + q(p), signal), placeholderData: keepPreviousData });
export const useMuster = (p: RangeParams) =>
  useQuery({ queryKey: attKeys.muster(p), queryFn: ({ signal }) => api.get<Paginated<MusterRow>>('/attendance/muster' + q(p), signal), placeholderData: keepPreviousData });
export const usePunches = (p: RangeParams & { type: 'IN' | 'OUT' | 'all' }) =>
  useQuery({ queryKey: attKeys.punches(p), queryFn: ({ signal }) => api.get<Paginated<PunchDTO>>('/attendance/punches' + q(p), signal), placeholderData: keepPreviousData });
export const useRegularisations = (p: ListParams & { status: RegularisationDTO['status'] | 'all' }) =>
  useQuery({
    queryKey: attKeys.regularisations(p),
    queryFn: ({ signal }) => api.get<Paginated<RegularisationDTO>>('/attendance/regularisations' + q(p), signal),
    placeholderData: keepPreviousData,
  });

/* ---------------- Mutations ---------------- */

/** Any attendance change can move muster statuses, roster cells and overview totals, so refresh them all. */
function useAttMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: attKeys.all }) });
}

export const useSaveShift = () => useAttMutation(({ id, input }: { id?: string; input: ShiftInput }) => (id ? api.put<ShiftDTO>(`/attendance/shifts/${id}`, input) : api.post<ShiftDTO>('/attendance/shifts', input)));
export const useDeleteShift = () => useAttMutation((id: string) => api.delete<void>(`/attendance/shifts/${id}`));
export const useSetWeeklyPattern = () => useAttMutation((input: WeeklyPatternInput) => api.put<{ updated: number }>('/attendance/weekly-shifts', input));
export const useSetRoster = () => useAttMutation((input: RosterSetInput) => api.put<{ updated: number }>('/attendance/roster', input));
export const useMarkAttendance = () => useAttMutation((input: MarkAttendanceInput) => api.post<{ updated: number }>('/attendance/muster/mark', input));
export const useDevicePunch = () => useAttMutation((input: DevicePunchInput) => api.post<{ id: string }>('/attendance/device/punch', input));
export const useCreateRegularisation = () => useAttMutation((input: RegularisationInput) => api.post<RegularisationDTO>('/attendance/regularisations', input));
export const useDecideRegularisation = () =>
  useAttMutation(({ id, decision }: { id: string; decision: RegularisationDecision }) => api.post<RegularisationDTO>(`/attendance/regularisations/${id}/decision`, decision));
export const useCancelRegularisation = () => useAttMutation((id: string) => api.post<RegularisationDTO>(`/attendance/regularisations/${id}/cancel`));

export const downloadMusterCsv = (p: Omit<RangeParams, 'page' | 'pageSize'>) => downloadFile(`/attendance/muster/export.csv${q(p)}`, 'attendance.csv');
