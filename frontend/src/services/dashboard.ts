import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ActivityDTO,
  SiteAttendanceDTO,
  AttendanceEmployeeOption,
  ComplianceDTO,
  ComplianceNotifyInput,
  ComplianceNotifyResult,
  DashboardOverviewDTO,
  LiveDTO,
  TimelineDTO,
  WorkingHoursDTO,
} from '@fieldops/shared';
import { api, downloadFile } from './api';
import { toQuery } from './organization';

/**
 * Live data is polled (the reference pushes updates; see docs/REFERENCE_AUDIT.md, "Realtime").
 * Polling pauses while the tab is hidden (TanStack Query default).
 */
export const LIVE_REFRESH_MS = 30_000;
export const OVERVIEW_REFRESH_MS = 60_000;

const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);

export const dashKeys = {
  all: ['dashboard'] as const,
  overview: (p: object) => ['dashboard', 'overview', p] as const,
  live: (p: object) => ['dashboard', 'live', p] as const,
  hours: (month: string | undefined) => ['dashboard', 'hours', month ?? 'current'] as const,
  timeline: (employeeId: string, date: string) => ['dashboard', 'timeline', employeeId, date] as const,
  compliance: (p: object) => ['dashboard', 'compliance', p] as const,
};

export const useDashboardOverview = (p: { teamId: string[] }) =>
  useQuery({ queryKey: dashKeys.overview(p), queryFn: ({ signal }) => api.get<DashboardOverviewDTO>('/dashboard/overview' + q(p), signal), refetchInterval: OVERVIEW_REFRESH_MS, placeholderData: keepPreviousData });

export const useLiveLocations = (p: { teamId: string[] }, enabled = true) =>
  useQuery({ queryKey: dashKeys.live(p), queryFn: ({ signal }) => api.get<LiveDTO>('/dashboard/live' + q(p), signal), refetchInterval: enabled ? LIVE_REFRESH_MS : false, placeholderData: keepPreviousData, enabled });

export const useWorkingHours = (month: string | undefined) =>
  useQuery({ queryKey: dashKeys.hours(month), queryFn: ({ signal }) => api.get<WorkingHoursDTO>('/dashboard/working-hours' + q({ month }), signal), placeholderData: keepPreviousData });

export const useDashboardEmployees = () =>
  useQuery({ queryKey: ['dashboard', 'employees'], queryFn: ({ signal }) => api.get<AttendanceEmployeeOption[]>('/dashboard/employees', signal), staleTime: 60_000 });

/** Today's timeline keeps refreshing; past days don't change. */
export const useTimeline = (employeeId: string | undefined, date: string, isToday: boolean) =>
  useQuery({
    queryKey: dashKeys.timeline(employeeId ?? '', date),
    queryFn: ({ signal }) => api.get<TimelineDTO>('/dashboard/timeline' + q({ employeeId, date }), signal),
    enabled: !!employeeId,
    refetchInterval: isToday ? LIVE_REFRESH_MS : false,
    retry: false,
  });

export const useCompliance = (p: { days: number; filter: string; teamId: string[] }) =>
  useQuery({ queryKey: dashKeys.compliance(p), queryFn: ({ signal }) => api.get<ComplianceDTO>('/dashboard/compliance' + q(p), signal), placeholderData: keepPreviousData });

export function useNotifyCompliance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ComplianceNotifyInput) => api.post<ComplianceNotifyResult>('/dashboard/compliance/notify', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['dashboard', 'compliance'] }),
  });
}

export const downloadAttendanceStatus = (p: { teamId: string[] }) => downloadFile(`/dashboard/attendance-status.csv${q(p)}`, 'attendance-status.csv');

/* ---------------- Site attendance ---------------- */
export type SiteAttendanceParams = { date: string; teamId: string[]; search: string };
export const useSiteAttendance = (p: SiteAttendanceParams) =>
  useQuery({ queryKey: ['dashboard', 'site-attendance', p], queryFn: ({ signal }) => api.get<SiteAttendanceDTO>('/dashboard/site-attendance' + toQuery(p), signal), placeholderData: keepPreviousData });
export const downloadSiteAttendance = (p: SiteAttendanceParams) => downloadFile(`/dashboard/site-attendance.csv${toQuery(p)}`, `site-attendance-${p.date}.csv`);

/** Card View badges: today's tasks, orders and expenses per employee. */
export const useTodayActivity = () => useQuery({ queryKey: ['dashboard', 'activity'], queryFn: ({ signal }) => api.get<ActivityDTO>('/dashboard/activity', signal), refetchInterval: LIVE_REFRESH_MS });
