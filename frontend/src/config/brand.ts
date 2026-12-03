/**
 * Single source of truth for product branding.
 *
 * To rebrand: change values here (or the VITE_BRAND_* env vars). Colours are written to
 * CSS custom properties at boot (see `applyBrandTheme`) and Tailwind reads those
 * properties, so no component hard-codes a brand colour.
 */

export interface BrandConfig {
  name: string;
  /** Short mark shown in the collapsed sidebar / favicon-sized spots. */
  shortName: string;
  /** Optional image logo URL. When absent, the built-in wordmark mark is rendered. */
  logoUrl?: string;
  tagline: string;
  colors: {
    primary: string;
    primaryHover: string;
    navActive: string;
    navActiveBg: string;
    canvas: string;
    authHero: string;
    accountHeader: string;
  };
}

const env = import.meta.env;

export const brand: BrandConfig = {
  name: env.VITE_BRAND_NAME ?? 'FieldOps',
  shortName: env.VITE_BRAND_SHORT_NAME ?? 'FO',
  logoUrl: env.VITE_BRAND_LOGO_URL || undefined,
  tagline: 'Attendance, live location and field-team operations in one place.',
  colors: {
    primary: env.VITE_BRAND_PRIMARY ?? '#2563EB',
    primaryHover: env.VITE_BRAND_PRIMARY_HOVER ?? '#1D4ED8',
    navActive: env.VITE_BRAND_NAV_ACTIVE ?? '#1565C0',
    navActiveBg: '#E5E7EB',
    canvas: '#E8EAED',
    authHero: env.VITE_BRAND_AUTH_HERO ?? '#1A4BFF',
    accountHeader: '#0F2147',
  },
};

function hexToRgbTriplet(hex: string): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export function applyBrandTheme(config: BrandConfig = brand, root: HTMLElement = document.documentElement) {
  const map: Record<string, string> = {
    '--color-primary': config.colors.primary,
    '--color-primary-hover': config.colors.primaryHover,
    '--color-nav-active': config.colors.navActive,
    '--color-nav-active-bg': config.colors.navActiveBg,
    '--color-canvas': config.colors.canvas,
    '--color-auth-hero': config.colors.authHero,
    '--color-account-header': config.colors.accountHeader,
  };
  for (const [k, v] of Object.entries(map)) root.style.setProperty(k, hexToRgbTriplet(v));
  document.title = config.name;
}
