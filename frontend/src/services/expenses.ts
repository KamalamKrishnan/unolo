import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ExpenseByCategoryDTO,
  ExpenseDecisionInput,
  ExpenseDetailDTO,
  ExpenseKpisDTO,
  ExpenseListDTO,
  ExpenseMetric,
  ExpenseOptionsDTO,
  ExpensePayInput,
  ExpensePeriod,
  ExpenseSettingsDTO,
  ExpenseSettingsInput,
  ExpenseSimulateInput,
  ExpenseStatus,
  ExpenseTopTeamDTO,
  ExpenseTrendDTO,
} from '@fieldops/shared';
import { api, ApiError, downloadFile } from './api';
import { toQuery } from './organization';

/** One cache root: deciding or paying a claim changes lists, totals and the overview at once. */
export const expenseKeys = { all: ['expenses'] as const, settings: ['expenses-settings'] as const };
const key = (...parts: unknown[]) => ['expenses', ...parts] as const;
const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);

export interface ExpenseFilters {
  search: string;
  from: string;
  to: string;
  status: ExpenseStatus[];
  categoryId: string[];
  teamId: string[];
  employeeId: string[];
  actionable: 'all' | 'mine';
}
export type ExpenseListParams = ExpenseFilters & { page: number; pageSize: number; sort?: string };

/* ---------------- Queries ---------------- */
const useList = <T,>(path: string, p: object, enabled = true) =>
  useQuery({ queryKey: key(path, p), queryFn: ({ signal }) => api.get<T>(path + q(p), signal), placeholderData: keepPreviousData, enabled });

export const useExpenses = (p: ExpenseListParams) => useList<ExpenseListDTO>('/expenses', p);
export const useExpense = (id: string | undefined) => useQuery({ queryKey: key('detail', id), queryFn: ({ signal }) => api.get<ExpenseDetailDTO>(`/expenses/${id}`, signal), enabled: !!id });
export const useExpenseOptions = () => useQuery({ queryKey: key('options'), queryFn: ({ signal }) => api.get<ExpenseOptionsDTO>('/expenses/options', signal), staleTime: 30_000 });
export const useExpenseConfig = () => useQuery({ queryKey: key('config'), queryFn: ({ signal }) => api.get<{ deviceSimulator: boolean }>('/expenses/config', signal), staleTime: Infinity });

export const useExpenseKpis = () => useQuery({ queryKey: key('overview', 'kpis'), queryFn: ({ signal }) => api.get<ExpenseKpisDTO>('/expenses/overview/kpis', signal) });
export const useExpenseTrend = (p: { period: ExpensePeriod; metric: ExpenseMetric }) => useList<ExpenseTrendDTO>('/expenses/overview/trend', p);
export const useExpenseByCategory = (p: { period: ExpensePeriod; metric: ExpenseMetric }) => useList<ExpenseByCategoryDTO>('/expenses/overview/by-category', p);
export const useTopExpenseTeams = (p: { period: ExpensePeriod; search: string }) => useList<ExpenseTopTeamDTO[]>('/expenses/overview/top-teams', p);

export const useExpenseSettings = () => useQuery({ queryKey: expenseKeys.settings, queryFn: ({ signal }) => api.get<ExpenseSettingsDTO>('/settings/expense-settings', signal) });

/* ---------------- Mutations ---------------- */
function useExpenseMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>, roots: (readonly unknown[])[] = [expenseKeys.all]) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    // Cancel fetches in flight first: invalidating joins a query's first fetch instead of restarting it,
    // and that fetch may have read the data before this write.
    onSuccess: async () => {
      for (const root of roots) await qc.cancelQueries({ queryKey: root });
      await Promise.all(roots.map((root) => qc.invalidateQueries({ queryKey: root })));
    },
  });
}

export const useDecideExpense = () => useExpenseMutation(({ id, input }: { id: string; input: ExpenseDecisionInput }) => api.post<ExpenseDetailDTO>(`/expenses/${id}/decision`, input));
export const usePayExpense = () => useExpenseMutation(({ id, input }: { id: string; input: ExpensePayInput }) => api.post<ExpenseDetailDTO>(`/expenses/${id}/pay`, input));
export const useSimulateExpense = () => useExpenseMutation((input: ExpenseSimulateInput) => api.post<ExpenseDetailDTO>('/expenses/simulate', input));
/** Overdue thresholds change the overview and the list's overdue flags too. */
export const useSaveExpenseSettings = () => useExpenseMutation((input: ExpenseSettingsInput) => api.put<ExpenseSettingsDTO>('/settings/expense-settings', input), [expenseKeys.settings, expenseKeys.all]);

/* ---------------- Export ---------------- */
export const downloadExpensesCsv = (p: ExpenseFilters & { sort?: string }) => downloadFile(`/expenses.csv${q(p)}`, `expenses-${p.from}-to-${p.to}.csv`);
