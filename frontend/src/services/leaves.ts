import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AttendanceEmployeeOption,
  CompOffDTO,
  CompOffInput,
  LeaveAdjustmentInput,
  LeaveBalanceRow,
  LeaveDecision,
  LeaveOptionsDTO,
  LeaveOverviewDTO,
  LeaveRequestDTO,
  LeaveRequestInput,
  LeaveTransactionDTO,
  Paginated,
  RequestStatus,
} from '@fieldops/shared';
import { api, ApiError, downloadFile } from './api';
import { attKeys, type ListParams } from './attendance';
import { toQuery } from './organization';

export const leaveKeys = {
  all: ['leaves'] as const,
  overview: (p: object) => ['leaves', 'overview', p] as const,
  options: (employeeId?: string) => ['leaves', 'options', employeeId ?? 'self'] as const,
  preview: (p: object) => ['leaves', 'preview', p] as const,
  requests: (p: object) => ['leaves', 'requests', p] as const,
  compOff: (p: object) => ['leaves', 'comp-off', p] as const,
  balances: (p: object) => ['leaves', 'balances', p] as const,
  transactions: (employeeId: string, leaveTypeId: string) => ['leaves', 'transactions', employeeId, leaveTypeId] as const,
};

const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);
type StatusParams = ListParams & { status: RequestStatus | 'all' };

/* ---------------- Queries ---------------- */
export const useLeaveEmployees = (enabled: boolean) =>
  useQuery({ queryKey: ['leaves', 'employees'], queryFn: ({ signal }) => api.get<AttendanceEmployeeOption[]>('/leaves/employees', signal), staleTime: 30_000, enabled });
export const useLeaveOverview = (p: { month: string; year: number; teamId: string[] }) =>
  useQuery({ queryKey: leaveKeys.overview(p), queryFn: ({ signal }) => api.get<LeaveOverviewDTO>('/leaves/overview' + q(p), signal), placeholderData: keepPreviousData });

/** Leave types and balances for the apply form. Without an id: the caller's own record. */
export const useLeaveOptions = (employeeId: string | undefined, enabled: boolean) =>
  useQuery({ queryKey: leaveKeys.options(employeeId), queryFn: ({ signal }) => api.get<LeaveOptionsDTO>('/leaves/options' + q({ employeeId }), signal), enabled, retry: false });

export const useLeavePreview = (p: { employeeId?: string; fromDate: string; toDate: string; session: string }, enabled: boolean) =>
  useQuery({ queryKey: leaveKeys.preview(p), queryFn: ({ signal }) => api.get<{ days: number }>('/leaves/preview' + q(p), signal), enabled, retry: false, placeholderData: keepPreviousData });

export const useLeaveRequests = (p: StatusParams) =>
  useQuery({ queryKey: leaveKeys.requests(p), queryFn: ({ signal }) => api.get<Paginated<LeaveRequestDTO>>('/leaves/requests' + q(p), signal), placeholderData: keepPreviousData });

export const useCompOffRequests = (p: StatusParams) =>
  useQuery({ queryKey: leaveKeys.compOff(p), queryFn: ({ signal }) => api.get<Paginated<CompOffDTO>>('/leaves/comp-off' + q(p), signal), placeholderData: keepPreviousData });

export const useLeaveBalances = (p: ListParams & { leaveTypeId?: string[] }) =>
  useQuery({ queryKey: leaveKeys.balances(p), queryFn: ({ signal }) => api.get<Paginated<LeaveBalanceRow>>('/leaves/balances' + q(p), signal), placeholderData: keepPreviousData });

export const useLeaveTransactions = (employeeId: string | undefined, leaveTypeId: string | undefined) =>
  useQuery({
    queryKey: leaveKeys.transactions(employeeId ?? '', leaveTypeId ?? ''),
    queryFn: ({ signal }) => api.get<LeaveTransactionDTO[]>(`/leaves/balances/${employeeId}/transactions` + q({ leaveTypeId }), signal),
    enabled: !!employeeId && !!leaveTypeId,
  });

/* ---------------- Mutations ---------------- */

/** Leave changes move balances, the muster (L / HD) and attendance overview, so refresh both. */
function useLeaveMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: leaveKeys.all }), qc.invalidateQueries({ queryKey: attKeys.all })]),
  });
}

export const useApplyLeave = () => useLeaveMutation((input: LeaveRequestInput) => api.post<LeaveRequestDTO>('/leaves/requests', input));
export const useDecideLeave = () => useLeaveMutation(({ id, decision }: { id: string; decision: LeaveDecision }) => api.post<LeaveRequestDTO>(`/leaves/requests/${id}/decision`, decision));
export const useCancelLeave = () => useLeaveMutation((id: string) => api.post<LeaveRequestDTO>(`/leaves/requests/${id}/cancel`));

export const useRequestCompOff = () => useLeaveMutation((input: CompOffInput) => api.post<CompOffDTO>('/leaves/comp-off', input));
export const useDecideCompOff = () => useLeaveMutation(({ id, decision }: { id: string; decision: LeaveDecision }) => api.post<CompOffDTO>(`/leaves/comp-off/${id}/decision`, decision));
export const useCancelCompOff = () => useLeaveMutation((id: string) => api.post<CompOffDTO>(`/leaves/comp-off/${id}/cancel`));

export const useAdjustBalance = () => useLeaveMutation((input: LeaveAdjustmentInput) => api.post<LeaveBalanceRow>('/leaves/balances/adjust', input));

export const downloadBalancesCsv = (p: { search?: string; teamId?: string[]; leaveTypeId?: string[] }) => downloadFile(`/leaves/balances/export.csv${q(p)}`, 'leave-balances.csv');
