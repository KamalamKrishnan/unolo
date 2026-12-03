import { brand } from '@/config/brand';
import { cn } from '@/lib/cn';

/** Logo mark from brand config: image when configured, otherwise a neutral generated mark. */
export function BrandMark({ size = 32, className }: { size?: number; className?: string }) {
  if (brand.logoUrl) return <img src={brand.logoUrl} alt="" width={size} height={size} className={cn('shrink-0 rounded-lg object-contain', className)} />;
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.4 }}
      className={cn('inline-flex shrink-0 items-center justify-center rounded-lg bg-primary font-bold tracking-tight text-white', className)}
    >
      {brand.shortName}
    </span>
  );
}
