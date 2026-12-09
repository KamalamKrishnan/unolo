import { cn } from '@/lib/cn';

/**
 * Trackora identity. The symbol is a route: a trail leaves an origin point, turns a corner and arrives at a
 * target node, for movement, tracking and coordinated arrival. Static copies live in /public
 * (favicon.svg, trackora-mark.svg, trackora-logo.svg, trackora-logo-dark.svg).
 *
 * variant "brand": white symbol on the primary tile (light backgrounds, favicon).
 * variant "inverse": primary symbol on a white tile (dark or blue backgrounds).
 */
export function TrackoraMark({ size = 32, variant = 'brand', className }: { size?: number; variant?: 'brand' | 'inverse'; className?: string }) {
  const tile = variant === 'brand' ? 'rgb(var(--color-primary))' : '#FFFFFF';
  const ink = variant === 'brand' ? '#FFFFFF' : 'rgb(var(--color-primary))';
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-hidden className={cn('shrink-0', className)}>
      <rect width="32" height="32" rx="8.5" fill={tile} />
      <path d="M9.5 22.5v-5.25a5.75 5.75 0 0 1 5.75-5.75H17" fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9.5" cy="22.5" r="1.9" fill={ink} opacity="0.55" />
      <circle cx="21.75" cy="11.5" r="3.6" fill={ink} />
      <circle cx="21.75" cy="11.5" r="1.35" fill={tile} />
    </svg>
  );
}

/** Symbol + wordmark. tone "light" = dark text for light surfaces; "dark" = white text for dark surfaces. */
export function TrackoraLogo({ size = 32, tone = 'light', wordmark = true, className }: { size?: number; tone?: 'light' | 'dark'; wordmark?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <TrackoraMark size={size} variant={tone === 'light' ? 'brand' : 'inverse'} />
      {wordmark && (
        <span className={cn('font-semibold tracking-[-0.02em]', tone === 'light' ? 'text-ink' : 'text-white')} style={{ fontSize: Math.round(size * 0.66) }}>
          Trackora
        </span>
      )}
    </span>
  );
}
