import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminDTO,
  AdminInput,
  BulkResult,
  DesignationDTO,
  DesignationInput,
  EmployeeBulkInput,
  EmployeeDTO,
  EmployeeInput,
  OrganizationOptions,
  Paginated,
  RoleDTO,
  RoleInput,
  SaveAdminResult,
  SaveEmployeeResult,
  TeamDTO,
  TeamInput,
} from '@fieldops/shared';
import { api, ApiError } from './api';

/** Builds a query string, dropping empty values; arrays become comma lists. */
export function toQuery(params: Record<string, string | number | string[] | undefined | null>) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) {
      if (v.length) sp.set(k, v.join(','));
    } else sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export interface EmployeeListParams {
  page: number;
  pageSize: number;
  search?: string;
  sort?: string;
  status?: 'all' | 'active' | 'inactive';
  teamId?: string[];
  designationId?: string[];
  reportingManagerId?: string[];
}

export const orgKeys = {
  all: ['org'] as const,
  options: ['org', 'options'] as const,
  employees: (p?: EmployeeListParams) => (p ? (['org', 'employees', p] as const) : (['org', 'employees'] as const)),
  employee: (id: string) => ['org', 'employee', id] as const,
  admins: (p?: object) => (p ? (['org', 'admins', p] as const) : (['org', 'admins'] as const)),
  admin: (id: string) => ['org', 'admin', id] as const,
  roles: ['org', 'roles'] as const,
  designations: ['org', 'designations'] as const,
  teams: ['org', 'teams'] as const,
};

/* ---------------- Queries ---------------- */

export const useOrgOptions = () => useQuery({ queryKey: orgKeys.options, queryFn: () => api.get<OrganizationOptions>('/organization/options'), staleTime: 60_000 });

export const useEmployees = (p: EmployeeListParams) =>
  useQuery({ queryKey: orgKeys.employees(p), queryFn: ({ signal }) => api.get<Paginated<EmployeeDTO>>('/employees' + toQuery({ ...p }), signal), placeholderData: keepPreviousData });

export const useEmployee = (id: string | undefined) =>
  useQuery({ queryKey: orgKeys.employee(id ?? ''), queryFn: () => api.get<EmployeeDTO>(`/employees/${id}`), enabled: !!id });

export const useAdmins = (p: { page: number; pageSize: number; search?: string; sort?: string }) =>
  useQuery({ queryKey: orgKeys.admins(p), queryFn: ({ signal }) => api.get<Paginated<AdminDTO>>('/admins' + toQuery({ ...p }), signal), placeholderData: keepPreviousData });

export const useRoles = () => useQuery({ queryKey: orgKeys.roles, queryFn: () => api.get<RoleDTO[]>('/roles') });
export const useDesignations = () => useQuery({ queryKey: orgKeys.designations, queryFn: () => api.get<DesignationDTO[]>('/designations') });
export const useTeams = () => useQuery({ queryKey: orgKeys.teams, queryFn: () => api.get<TeamDTO[]>('/teams') });

/* ---------------- Mutations ---------------- */

/** Any organization change can affect counts and dropdowns elsewhere, so refresh the whole org cache. */
function useOrgMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: orgKeys.all }) });
}

export const useSaveEmployee = () =>
  useOrgMutation(({ id, input }: { id?: string; input: EmployeeInput }) =>
    id ? api.put<SaveEmployeeResult>(`/employees/${id}`, input) : api.post<SaveEmployeeResult>('/employees', input),
  );
export const useDeleteEmployee = () => useOrgMutation((id: string) => api.delete<void>(`/employees/${id}`));
export const useBulkEmployees = () => useOrgMutation((input: EmployeeBulkInput) => api.post<BulkResult>('/employees/bulk', input));

export const useSaveAdmin = () =>
  useOrgMutation(({ id, input }: { id?: string; input: AdminInput }) => (id ? api.put<SaveAdminResult>(`/admins/${id}`, input) : api.post<SaveAdminResult>('/admins', input)));
export const useDeleteAdmin = () => useOrgMutation((id: string) => api.delete<void>(`/admins/${id}`));
export const useResendAdminInvite = () => useOrgMutation((id: string) => api.post<{ inviteUrl: string }>(`/admins/${id}/invite`));

export const useSaveRole = () => useOrgMutation(({ id, input }: { id?: string; input: RoleInput }) => (id ? api.put<RoleDTO[]>(`/roles/${id}`, input) : api.post<RoleDTO[]>('/roles', input)));
export const useDeleteRole = () => useOrgMutation((id: string) => api.delete<void>(`/roles/${id}`));

export const useSaveDesignation = () =>
  useOrgMutation(({ id, input }: { id?: string; input: DesignationInput }) => (id ? api.put(`/designations/${id}`, input) : api.post('/designations', input)));
export const useDeleteDesignation = () => useOrgMutation((id: string) => api.delete<void>(`/designations/${id}`));

export const useSaveTeam = () => useOrgMutation(({ id, input }: { id?: string; input: TeamInput }) => (id ? api.put(`/teams/${id}`, input) : api.post('/teams', input)));
export const useDeleteTeam = () => useOrgMutation((id: string) => api.delete<void>(`/teams/${id}`));

/** Downloads the employee CSV for the current filters (uses the session cookie). */
export async function downloadEmployeesCsv(p: Omit<EmployeeListParams, 'page' | 'pageSize'>) {
  const base = (import.meta.env.VITE_API_URL ?? '') + '/api/v1';
  const res = await fetch(`${base}/employees/export.csv${toQuery({ ...p })}`, { credentials: 'include' });
  if (!res.ok) {
    let message = `Export failed (${res.status}).`;
    try {
      message = (await res.json()).error?.message ?? message;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, 'EXPORT_FAILED', message);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'employees.csv';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
