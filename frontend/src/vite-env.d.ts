/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BRAND_NAME?: string;
  readonly VITE_BRAND_SHORT_NAME?: string;
  readonly VITE_BRAND_LOGO_URL?: string;
  readonly VITE_BRAND_PRIMARY?: string;
  readonly VITE_BRAND_PRIMARY_HOVER?: string;
  readonly VITE_BRAND_NAV_ACTIVE?: string;
  readonly VITE_BRAND_AUTH_HERO?: string;
  readonly VITE_MAP_PROVIDER?: 'leaflet';
  readonly VITE_MAP_TILE_URL?: string;
  readonly VITE_MAP_ATTRIBUTION?: string;
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
