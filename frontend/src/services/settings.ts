import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  AccountSettingsDTO,
  AccountSettingsInput,
  ApiKeyDTO,
  ApiKeyInput,
  CreatedApiKey,
  CustomFieldDTO,
  CustomFieldInput,
  ExpenseCategoryDTO,
  ExpenseCategoryInput,
  HolidayDTO,
  HolidayInput,
  HolidayPlanDTO,
  HolidayPlanInput,
  LeavePolicyDTO,
  LeavePolicyInput,
  LeaveTypeDTO,
  LeaveTypeInput,
  ModuleKey,
  SiteTypeDTO,
  SiteTypeInput,
  TaskTemplateDTO,
  TaskTemplateInput,
  TaskTemplateSummaryDTO,
} from '@fieldops/shared';
import { api, ApiError } from './api';
import { SESSION_QUERY_KEY } from '@/contexts/SessionContext';
import { orgKeys } from './organization';

export const settingsKeys = {
  all: ['settings'] as const,
  account: ['settings', 'account'] as const,
  customFields: ['settings', 'custom-fields'] as const,
  siteTypes: ['settings', 'site-types'] as const,
  expenseCategories: ['settings', 'expense-categories'] as const,
  leaveTypes: ['settings', 'leave-types'] as const,
  leavePolicies: ['settings', 'leave-policies'] as const,
  holidays: (year: number) => ['settings', 'holidays', year] as const,
  holidayPlans: ['settings', 'holiday-plans'] as const,
  taskTemplates: (search: string) => ['settings', 'task-templates', search] as const,
  taskTemplate: (id: string) => ['settings', 'task-template', id] as const,
  apiKeys: ['settings', 'api-keys'] as const,
};

/* ---------------- Queries ---------------- */
export const useAccountSettings = () => useQuery({ queryKey: settingsKeys.account, queryFn: () => api.get<AccountSettingsDTO>('/settings/account') });
export const useCustomFields = () => useQuery({ queryKey: settingsKeys.customFields, queryFn: () => api.get<CustomFieldDTO[]>('/settings/custom-fields') });
export const useSiteTypes = () => useQuery({ queryKey: settingsKeys.siteTypes, queryFn: () => api.get<SiteTypeDTO[]>('/settings/site-types') });
export const useExpenseCategories = () => useQuery({ queryKey: settingsKeys.expenseCategories, queryFn: () => api.get<ExpenseCategoryDTO[]>('/settings/expense-categories') });
export const useLeaveTypes = () => useQuery({ queryKey: settingsKeys.leaveTypes, queryFn: () => api.get<LeaveTypeDTO[]>('/settings/leave-types') });
export const useLeavePolicies = () => useQuery({ queryKey: settingsKeys.leavePolicies, queryFn: () => api.get<LeavePolicyDTO[]>('/settings/leave-policies') });
export const useHolidays = (year: number) => useQuery({ queryKey: settingsKeys.holidays(year), queryFn: () => api.get<HolidayDTO[]>(`/settings/holidays?year=${year}`) });
export const useAllHolidays = () => useQuery({ queryKey: ['settings', 'holidays', 'all'], queryFn: () => api.get<HolidayDTO[]>('/settings/holidays') });
export const useHolidayPlans = () => useQuery({ queryKey: settingsKeys.holidayPlans, queryFn: () => api.get<HolidayPlanDTO[]>('/settings/holiday-plans') });
export const useTaskTemplates = (search = '') =>
  useQuery({ queryKey: settingsKeys.taskTemplates(search), queryFn: () => api.get<TaskTemplateSummaryDTO[]>(`/settings/task-templates${search ? `?search=${encodeURIComponent(search)}` : ''}`) });
export const useTaskTemplate = (id: string | undefined) =>
  useQuery({ queryKey: settingsKeys.taskTemplate(id ?? ''), queryFn: () => api.get<TaskTemplateDTO>(`/settings/task-templates/${id}`), enabled: !!id });
export const useApiKeys = () => useQuery({ queryKey: settingsKeys.apiKeys, queryFn: () => api.get<ApiKeyDTO[]>('/settings/api-keys') });

/* ---------------- Mutations ---------------- */

/**
 * Settings changes can affect other screens (dropdowns in the employee form, the session's
 * company name/logo/modules), so refresh settings, organization options and, when asked, the session.
 */
function useSettingsMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>, opts: { refreshSession?: boolean; extra?: QueryKey[] } = {}) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: settingsKeys.all }),
        qc.invalidateQueries({ queryKey: orgKeys.options }),
        ...(opts.refreshSession ? [qc.invalidateQueries({ queryKey: SESSION_QUERY_KEY })] : []),
        ...(opts.extra ?? []).map((k) => qc.invalidateQueries({ queryKey: k })),
      ]);
    },
  });
}

const save = <T>(path: string) => ({ id, input }: { id?: string; input: unknown }) => (id ? api.put<T>(`${path}/${id}`, input) : api.post<T>(path, input));

export const useUpdateAccount = () => useSettingsMutation((input: AccountSettingsInput) => api.put<AccountSettingsDTO>('/settings/account', input), { refreshSession: true });
export const useUploadLogo = () => useSettingsMutation((dataUrl: string) => api.put<AccountSettingsDTO>('/settings/logo', { dataUrl }), { refreshSession: true });
export const useDeleteLogo = () => useSettingsMutation(() => api.delete<AccountSettingsDTO>('/settings/logo'), { refreshSession: true });
export const useUpdateModules = () => useSettingsMutation((enabledModules: ModuleKey[]) => api.put<{ enabledModules: ModuleKey[] }>('/settings/modules', { enabledModules }), { refreshSession: true });

export const useSaveCustomField = () => useSettingsMutation(save<CustomFieldDTO>('/settings/custom-fields') as (v: { id?: string; input: CustomFieldInput }) => Promise<CustomFieldDTO>, { extra: [orgKeys.all] });
export const useDeleteCustomField = () => useSettingsMutation((id: string) => api.delete<void>(`/settings/custom-fields/${id}`), { extra: [orgKeys.all] });
export const useReorderCustomFields = () => useSettingsMutation((ids: string[]) => api.post<CustomFieldDTO[]>('/settings/custom-fields/reorder', { ids }));

export const useSaveSiteType = () => useSettingsMutation(save<SiteTypeDTO>('/settings/site-types') as (v: { id?: string; input: SiteTypeInput }) => Promise<SiteTypeDTO>);
export const useDeleteSiteType = () => useSettingsMutation((id: string) => api.delete<void>(`/settings/site-types/${id}`));

export const useSaveExpenseCategory = () => useSettingsMutation(save<ExpenseCategoryDTO>('/settings/expense-categories') as (v: { id?: string; input: ExpenseCategoryInput }) => Promise<ExpenseCategoryDTO>);
export const usePatchExpenseCategory = () =>
  useSettingsMutation(({ id, patch }: { id: string; patch: { active?: boolean; enableForAdvances?: boolean } }) => api.patch<ExpenseCategoryDTO>(`/settings/expense-categories/${id}`, patch));
export const useDeleteExpenseCategory = () => useSettingsMutation((id: string) => api.delete<void>(`/settings/expense-categories/${id}`));

export const useSaveLeaveType = () => useSettingsMutation(save<LeaveTypeDTO>('/settings/leave-types') as (v: { id?: string; input: LeaveTypeInput }) => Promise<LeaveTypeDTO>);
export const useDeleteLeaveType = () => useSettingsMutation((id: string) => api.delete<void>(`/settings/leave-types/${id}`));
export const useSaveLeavePolicy = () => useSettingsMutation(save<LeavePolicyDTO[]>('/settings/leave-policies') as (v: { id?: string; input: LeavePolicyInput }) => Promise<LeavePolicyDTO[]>, { extra: [orgKeys.all] });
export const useDeleteLeavePolicy = () => useSettingsMutation((id: string) => api.delete<void>(`/settings/leave-policies/${id}`), { extra: [orgKeys.all] });
export const useSaveHoliday = () => useSettingsMutation(save<HolidayDTO>('/settings/holidays') as (v: { id?: string; input: HolidayInput }) => Promise<HolidayDTO>);
export const useDeleteHoliday = () => useSettingsMutation((id: string) => api.delete<void>(`/settings/holidays/${id}`));
export const useSaveHolidayPlan = () => useSettingsMutation(save<HolidayPlanDTO[]>('/settings/holiday-plans') as (v: { id?: string; input: HolidayPlanInput }) => Promise<HolidayPlanDTO[]>, { extra: [orgKeys.all] });
export const useDeleteHolidayPlan = () => useSettingsMutation((id: string) => api.delete<void>(`/settings/holiday-plans/${id}`), { extra: [orgKeys.all] });

export const useSaveTaskTemplate = () => useSettingsMutation(save<TaskTemplateDTO>('/settings/task-templates') as (v: { id?: string; input: TaskTemplateInput }) => Promise<TaskTemplateDTO>);
export const useToggleTaskTemplate = () => useSettingsMutation(({ id, active }: { id: string; active: boolean }) => api.patch<TaskTemplateDTO>(`/settings/task-templates/${id}`, { active }));
export const useDeleteTaskTemplate = () => useSettingsMutation((id: string) => api.delete<void>(`/settings/task-templates/${id}`));

export const useCreateApiKey = () => useSettingsMutation((input: ApiKeyInput) => api.post<CreatedApiKey>('/settings/api-keys', input));
export const useRevokeApiKey = () => useSettingsMutation((id: string) => api.post<void>(`/settings/api-keys/${id}/revoke`));

/** Change password lives with auth but is offered on the Account page. */
export const useChangePassword = () =>
  useMutation<void, ApiError, { currentPassword: string; newPassword: string }>({ mutationFn: (input) => api.post<void>('/auth/change-password', input) });
