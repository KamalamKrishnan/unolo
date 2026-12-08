import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ClientDTO,
  ClientInput,
  ClientMoveInput,
  ClientOptionsDTO,
  GeofenceConvertInput,
  GeofenceDTO,
  GeofenceInput,
  GeofencePurpose,
  MapPointsDTO,
  Paginated,
  PlaceBulkResult,
  SiteConvertInput,
  SiteDTO,
  SiteInput,
  SiteOptionsDTO,
} from '@fieldops/shared';
import { api, ApiError, downloadFile } from './api';
import { toQuery } from './organization';

/** Clients, sites and geofences share one cache root: moves and conversions change two lists at once. */
export const placeKeys = { all: ['places'] as const };
const key = (...parts: unknown[]) => ['places', ...parts] as const;
const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);

export interface ClientFilters {
  search: string;
  category: string[];
  city: string[];
  teamId: string[];
  location?: 'all' | 'has' | 'none';
}
export type ClientListParams = ClientFilters & { page: number; pageSize: number; sort?: string };
export interface SiteFilters {
  search: string;
  siteTypeId: string[];
}
export type SiteListParams = SiteFilters & { page: number; pageSize: number; sort?: string };
export interface GeofenceFilters {
  search: string;
  purpose: GeofencePurpose | 'all';
}
export type GeofenceListParams = GeofenceFilters & { page: number; pageSize: number; sort?: string };

/* ---------------- Queries ---------------- */
const useList = <T,>(path: string, p: object, enabled = true) =>
  useQuery({ queryKey: key(path, p), queryFn: ({ signal }) => api.get<T>(path + q(p), signal), placeholderData: keepPreviousData, enabled });

export const useClients = (p: ClientListParams, enabled = true) => useList<Paginated<ClientDTO>>('/clients', p, enabled);
export const useClientMap = (p: ClientFilters, enabled: boolean) => useList<MapPointsDTO>('/clients/map', p, enabled);
export const useClientOptions = (enabled = true) => useQuery({ queryKey: key('clients', 'options'), queryFn: ({ signal }) => api.get<ClientOptionsDTO>('/clients/options', signal), staleTime: 30_000, enabled });
export const useClient = (id: string | undefined) => useQuery({ queryKey: key('clients', 'detail', id), queryFn: ({ signal }) => api.get<ClientDTO>(`/clients/${id}`, signal), enabled: !!id });

export const useSites = (p: SiteListParams, enabled = true) => useList<Paginated<SiteDTO>>('/sites', p, enabled);
export const useSiteMap = (p: SiteFilters, enabled: boolean) => useList<MapPointsDTO>('/sites/map', p, enabled);
export const useSiteOptions = (enabled = true) => useQuery({ queryKey: key('sites', 'options'), queryFn: ({ signal }) => api.get<SiteOptionsDTO>('/sites/options', signal), staleTime: 30_000, enabled });
export const useSite = (id: string | undefined) => useQuery({ queryKey: key('sites', 'detail', id), queryFn: ({ signal }) => api.get<SiteDTO>(`/sites/${id}`, signal), enabled: !!id });

export const useGeofences = (p: GeofenceListParams, enabled = true) => useList<Paginated<GeofenceDTO>>('/geofences', p, enabled);
export const useGeofenceMap = (p: GeofenceFilters, enabled: boolean) => useList<MapPointsDTO>('/geofences/map', p, enabled);
export const useGeofenceCounts = (search: string) =>
  useQuery({ queryKey: key('geofences', 'counts', search), queryFn: ({ signal }) => api.get<Record<GeofencePurpose | 'all', number>>('/geofences/counts' + q({ search }), signal), placeholderData: keepPreviousData });
export const useGeofence = (id: string | undefined) => useQuery({ queryKey: key('geofences', 'detail', id), queryFn: ({ signal }) => api.get<GeofenceDTO>(`/geofences/${id}`, signal), enabled: !!id });

/* ---------------- Mutations ---------------- */
function usePlaceMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    // Cancel fetches still in flight first: invalidating joins a query's first fetch (one with no
    // data yet, such as a new search) instead of restarting it, and that fetch may have read the
    // rows before this write.
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: placeKeys.all });
      await qc.invalidateQueries({ queryKey: placeKeys.all });
    },
  });
}

export const useSaveClient = () => usePlaceMutation(({ id, input }: { id?: string; input: ClientInput }) => (id ? api.put<ClientDTO>(`/clients/${id}`, input) : api.post<ClientDTO>('/clients', input)));
export const useConvertClientTemplate = () => usePlaceMutation(({ id, targetTemplateId }: { id: string; targetTemplateId: string }) => api.post<ClientDTO>(`/clients/${id}/convert-template`, { targetTemplateId }));
export const useDeleteClients = () => usePlaceMutation((ids: string[]) => api.post<PlaceBulkResult>('/clients/bulk/delete', { ids }));
export const useMoveClients = () => usePlaceMutation((input: ClientMoveInput) => api.post<PlaceBulkResult>('/clients/bulk/move-to-site', input));

export const useSaveSite = () => usePlaceMutation(({ id, input }: { id?: string; input: SiteInput }) => (id ? api.put<SiteDTO>(`/sites/${id}`, input) : api.post<SiteDTO>('/sites', input)));
export const useDeleteSites = () => usePlaceMutation((ids: string[]) => api.post<PlaceBulkResult>('/sites/bulk/delete', { ids }));
export const useConvertSites = () => usePlaceMutation((input: SiteConvertInput) => api.post<PlaceBulkResult>('/sites/bulk/convert', input));

export const useSaveGeofence = () =>
  usePlaceMutation(({ id, input }: { id?: string; input: GeofenceInput }) => (id ? api.put<GeofenceDTO>(`/geofences/${id}`, input) : api.post<GeofenceDTO>('/geofences', input)));
export const useDeleteGeofences = () => usePlaceMutation((ids: string[]) => api.post<PlaceBulkResult>('/geofences/bulk/delete', { ids }));
export const useConvertGeofences = () => usePlaceMutation((input: GeofenceConvertInput) => api.post<PlaceBulkResult>('/geofences/bulk/convert', input));

/* ---------------- Export ---------------- */
const today = () => new Date().toISOString().slice(0, 10);
export const downloadClientsCsv = (p: ClientFilters & { sort?: string }) => downloadFile(`/clients.csv${q(p)}`, `clients-${today()}.csv`);
export const downloadSitesCsv = (p: SiteFilters & { sort?: string }) => downloadFile(`/sites.csv${q(p)}`, `sites-${today()}.csv`);
export const downloadGeofencesCsv = (p: GeofenceFilters & { sort?: string }) => downloadFile(`/geofences.csv${q(p)}`, `geofences-${today()}.csv`);
