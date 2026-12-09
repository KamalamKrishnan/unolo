import { brand } from '@/config/brand';
import { cn } from '@/lib/cn';
import { TrackoraMark } from './TrackoraLogo';

/** Product symbol: a configured image logo (VITE_BRAND_LOGO_URL) when set, otherwise the Trackora mark. */
export function BrandMark({ size = 32, variant = 'brand', className }: { size?: number; variant?: 'brand' | 'inverse'; className?: string }) {
  if (brand.logoUrl) return <img src={brand.logoUrl} alt="" width={size} height={size} className={cn('shrink-0 rounded-lg object-contain', className)} />;
  return <TrackoraMark size={size} variant={variant} className={className} />;
}
