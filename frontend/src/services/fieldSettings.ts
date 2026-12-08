import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AttendanceSettings,
  ClientTemplateDTO,
  ClientTemplateInput,
  CommunicationLogDTO,
  CommunicationRuleDTO,
  CommunicationRuleInput,
  CommunicationSettingsDTO,
  ComplianceSettings,
  IntegrationDTO,
  IntegrationLogDTO,
  LocationSettings,
  OdometerSettings,
  Paginated,
  TeamSettingSection,
  TeamSettingsCopyInput,
  TeamSettingsRow,
  TemplateMappingDTO,
  TemplateMappingInput,
  WebhookDTO,
  WebhookInput,
  WebhookWithSecretDTO,
} from '@fieldops/shared';
import { api, ApiError } from './api';

/** Settings → Attendance Rules, Location Tracking, Odometer, Compliance, Client Templates, Communication Rules, Integrations. */
export const fieldSettingsKeys = {
  all: ['field-settings'] as const,
  team: (s: TeamSettingSection) => ['field-settings', 'team', s] as const,
  compliance: ['field-settings', 'compliance'] as const,
  templates: ['field-settings', 'client-templates'] as const,
  mappings: ['field-settings', 'client-template-mappings'] as const,
  communication: ['field-settings', 'communication'] as const,
  communicationLogs: (p: object) => ['field-settings', 'communication-logs', p] as const,
  integrations: ['field-settings', 'integrations'] as const,
  webhooks: ['field-settings', 'webhooks'] as const,
  integrationLogs: (p: object) => ['field-settings', 'integration-logs', p] as const,
};

export const TEAM_SECTION_PATHS: Record<TeamSettingSection, string> = { attendance: 'attendance', location: 'location-tracking', odometer: 'odometer' };
export type SectionSettings = { attendance: AttendanceSettings; location: LocationSettings; odometer: OdometerSettings };

const qs = (p: Record<string, string | number | string[] | undefined>) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    sp.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
};

/* ---------------- Queries ---------------- */
export const useTeamSettings = <S extends TeamSettingSection>(s: S) =>
  useQuery({ queryKey: fieldSettingsKeys.team(s), queryFn: ({ signal }) => api.get<TeamSettingsRow<SectionSettings[S]>[]>(`/settings/${TEAM_SECTION_PATHS[s]}`, signal) });
export const useComplianceSettings = () => useQuery({ queryKey: fieldSettingsKeys.compliance, queryFn: ({ signal }) => api.get<ComplianceSettings>('/settings/compliance', signal) });
export const useClientTemplates = () => useQuery({ queryKey: fieldSettingsKeys.templates, queryFn: ({ signal }) => api.get<ClientTemplateDTO[]>('/settings/client-templates', signal) });
export const useTemplateMappings = () => useQuery({ queryKey: fieldSettingsKeys.mappings, queryFn: ({ signal }) => api.get<TemplateMappingDTO[]>('/settings/client-templates/mappings', signal) });
export const useCommunicationSettings = () => useQuery({ queryKey: fieldSettingsKeys.communication, queryFn: ({ signal }) => api.get<CommunicationSettingsDTO>('/settings/communication', signal) });
export const useCommunicationLogs = (p: { page: number; pageSize: number; search: string }) =>
  useQuery({ queryKey: fieldSettingsKeys.communicationLogs(p), queryFn: ({ signal }) => api.get<Paginated<CommunicationLogDTO>>(`/settings/communication/logs${qs(p)}`, signal), placeholderData: keepPreviousData });
export const useIntegrations = () => useQuery({ queryKey: fieldSettingsKeys.integrations, queryFn: ({ signal }) => api.get<IntegrationDTO[]>('/settings/integrations', signal) });
export const useWebhooks = () => useQuery({ queryKey: fieldSettingsKeys.webhooks, queryFn: ({ signal }) => api.get<WebhookDTO[]>('/settings/integrations/webhooks', signal) });
export const useIntegrationLogs = (p: { page: number; pageSize: number; search: string; status: string[] }) =>
  useQuery({ queryKey: fieldSettingsKeys.integrationLogs(p), queryFn: ({ signal }) => api.get<Paginated<IntegrationLogDTO>>(`/settings/integrations/logs${qs(p)}`, signal), placeholderData: keepPreviousData });

/* ---------------- Mutations ---------------- */
function useFsMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>, invalidate: readonly (readonly unknown[])[] = [fieldSettingsKeys.all]) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    onSettled: () => Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k }))),
  });
}

export const useSaveTeamSettings = <S extends TeamSettingSection>(s: S) =>
  useFsMutation(({ teamId, input }: { teamId: string; input: SectionSettings[S] }) => api.put<TeamSettingsRow<SectionSettings[S]>>(`/settings/${TEAM_SECTION_PATHS[s]}/${teamId}`, input), [fieldSettingsKeys.team(s)]);
export const useCopyTeamSettings = (s: TeamSettingSection) => useFsMutation((input: TeamSettingsCopyInput) => api.post<{ copied: number }>(`/settings/${TEAM_SECTION_PATHS[s]}/copy`, input), [fieldSettingsKeys.team(s)]);
export const useSaveComplianceSettings = () => useFsMutation((input: ComplianceSettings) => api.put<ComplianceSettings>('/settings/compliance', input), [fieldSettingsKeys.compliance, ['dashboard']]);

export const useSaveClientTemplate = () =>
  useFsMutation(({ id, input }: { id?: string; input: ClientTemplateInput }) => (id ? api.put<ClientTemplateDTO>(`/settings/client-templates/${id}`, input) : api.post<ClientTemplateDTO>('/settings/client-templates', input)), [
    fieldSettingsKeys.templates,
    fieldSettingsKeys.mappings,
    ['clients'],
  ]);
export const useDeleteClientTemplate = () => useFsMutation((id: string) => api.delete<{ id: string }>(`/settings/client-templates/${id}`), [fieldSettingsKeys.templates, fieldSettingsKeys.mappings, ['clients']]);
export const useSaveTemplateMapping = () =>
  useFsMutation(({ id, input }: { id?: string; input: TemplateMappingInput }) => (id ? api.put<TemplateMappingDTO>(`/settings/client-templates/mappings/${id}`, input) : api.post<TemplateMappingDTO>('/settings/client-templates/mappings', input)), [fieldSettingsKeys.mappings]);
export const useDeleteTemplateMapping = () => useFsMutation((id: string) => api.delete<{ id: string }>(`/settings/client-templates/mappings/${id}`), [fieldSettingsKeys.mappings]);

export const useSaveCommunicationRule = () =>
  useFsMutation(({ id, input }: { id?: string; input: CommunicationRuleInput }) => (id ? api.put<CommunicationRuleDTO>(`/settings/communication/rules/${id}`, input) : api.post<CommunicationRuleDTO>('/settings/communication/rules', input)), [fieldSettingsKeys.communication]);
export const useDeleteCommunicationRule = () => useFsMutation((id: string) => api.delete<{ id: string }>(`/settings/communication/rules/${id}`), [fieldSettingsKeys.communication]);

const hookKeys = [fieldSettingsKeys.webhooks, ['field-settings', 'integration-logs']] as const;
export const useCreateWebhook = () => useFsMutation((input: WebhookInput) => api.post<WebhookWithSecretDTO>('/settings/integrations/webhooks', input), hookKeys);
export const useUpdateWebhook = () => useFsMutation(({ id, input }: { id: string; input: WebhookInput }) => api.put<WebhookDTO>(`/settings/integrations/webhooks/${id}`, input), hookKeys);
export const useRotateWebhookSecret = () => useFsMutation((id: string) => api.post<WebhookWithSecretDTO>(`/settings/integrations/webhooks/${id}/rotate-secret`, {}), hookKeys);
export const useTestWebhook = () => useFsMutation((id: string) => api.post<IntegrationLogDTO>(`/settings/integrations/webhooks/${id}/test`, {}), hookKeys);
export const useDeleteWebhook = () => useFsMutation((id: string) => api.delete<{ id: string }>(`/settings/integrations/webhooks/${id}`), hookKeys);
export const useReplayLog = () => useFsMutation((id: string) => api.post<IntegrationLogDTO>(`/settings/integrations/logs/${id}/replay`, {}), hookKeys);
