/**
 * Map provider configuration. Components never import Leaflet directly — they use
 * `<MapView>` from `@/components/map`, which picks the implementation registered here.
 * To add Google Maps later: implement `MapViewProps` in a new provider file and register it.
 */
export type MapProviderName = 'leaflet';

export const mapConfig = {
  provider: (import.meta.env.VITE_MAP_PROVIDER ?? 'leaflet') as MapProviderName,
  tileUrl: import.meta.env.VITE_MAP_TILE_URL ?? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution:
    import.meta.env.VITE_MAP_ATTRIBUTION ?? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  /** Fallback centre when there is no data to fit (central India). */
  defaultCenter: [21.1458, 79.0882] as [number, number],
  defaultZoom: 5,
  maxZoom: 19,
};
