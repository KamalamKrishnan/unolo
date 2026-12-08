import { type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Info } from 'lucide-react';
import { cn } from '@/lib/cn';
import { initials } from '@/lib/format';
import { Tooltip } from './Overlay';

/* ---------------- Card ---------------- */
export function Card({ className, children, as: As = 'section', ...rest }: { className?: string; children: ReactNode; as?: 'section' | 'div' | 'article' } & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={cn('min-w-0 rounded-card border border-line bg-white', className)} {...rest}>
      {children}
    </As>
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  /** Info tooltip next to the title (reference "ⓘ"). */
  info?: string;
  actions?: ReactNode;
  divider?: boolean;
  className?: string;
}

export function CardHeader({ title, info, actions, divider = true, className }: CardHeaderProps) {
  return (
    <div className={cn('flex min-h-[52px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2', divider && 'border-b border-line-subtle', className)}>
      <h2 className="flex min-w-0 items-center gap-2 text-base font-medium text-ink">
        <span className="truncate">{title}</span>
        {info && (
          <Tooltip content={info}>
            <button type="button" aria-label={`About ${typeof title === 'string' ? title : 'this card'}`} className="rounded-full text-ink hover:text-primary">
              <Info className="h-4 w-4" />
            </button>
          </Tooltip>
        )}
      </h2>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('p-4', className)}>{children}</div>;
}

/* ---------------- Stat card ---------------- */
export interface StatCardProps {
  label: string;
  value: ReactNode;
  /** Percentage change vs previous period; sign picks arrow/colour. */
  delta?: number;
  /** Is an increase good? Flips the colour for cost-type metrics. */
  increaseIsGood?: boolean;
  footnote?: ReactNode;
  icon?: ReactNode;
  className?: string;
}

export function StatCard({ label, value, delta, increaseIsGood = true, footnote, icon, className }: StatCardProps) {
  const up = (delta ?? 0) >= 0;
  const good = up === increaseIsGood;
  return (
    <Card className={cn('flex flex-col gap-2 p-3', className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-base text-ink-muted">{label}</p>
        {icon && <span className="text-ink-muted [&>svg]:h-5 [&>svg]:w-5">{icon}</span>}
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-2xl font-semibold tabular-nums text-ink">{value}</span>
        {delta !== undefined && (
          <span className={cn('inline-flex items-center text-xs font-semibold', good ? 'text-success-ink' : 'text-danger-ink')}>
            {up ? <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /> : <ArrowDownRight className="h-3.5 w-3.5" aria-hidden />}
            {Math.abs(delta)}%<span className="sr-only">{up ? ' increase' : ' decrease'}</span>
          </span>
        )}
      </div>
      {footnote && <span className="self-start rounded-full border border-line-input px-2 py-0.5 text-xs text-ink">{footnote}</span>}
    </Card>
  );
}

/** Coloured-dot count, e.g. "● 8 Punched In" in Real Time Status. */
export function DotStat({ value, label, tone }: { value: ReactNode; label: string; tone: 'success' | 'danger' | 'warning' | 'info' | 'neutral' }) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <span className="flex items-center gap-1.5 text-sm font-semibold tabular-nums text-ink">
        <span aria-hidden className={cn('h-2 w-2 rounded-full', dotTone[tone])} />
        {value}
      </span>
      <span className="text-xs text-ink">{label}</span>
    </div>
  );
}

const dotTone = { success: 'bg-success', danger: 'bg-danger', warning: 'bg-warning', info: 'bg-primary', neutral: 'bg-gray-400' };

/* ---------------- Badges ---------------- */
export type BadgeTone = 'success' | 'danger' | 'warning' | 'info' | 'neutral' | 'violet';

const softTone: Record<BadgeTone, string> = {
  success: 'bg-success-soft text-success-ink',
  danger: 'bg-danger-soft text-danger-ink',
  warning: 'bg-warning-soft text-warning-ink',
  info: 'bg-info-soft text-info-ink',
  neutral: 'bg-gray-100 text-gray-700',
  violet: 'bg-violet-soft text-violet',
};
const outlineTone: Record<BadgeTone, string> = {
  success: 'border-success/50 text-success-ink',
  danger: 'border-danger/50 text-danger-ink',
  warning: 'border-warning/60 text-warning-ink',
  info: 'border-primary/40 text-info-ink',
  neutral: 'border-line-input text-ink',
  violet: 'border-violet/40 text-violet',
};

export function Badge({
  tone = 'neutral',
  variant = 'soft',
  dot,
  children,
  className,
}: {
  tone?: BadgeTone;
  variant?: 'soft' | 'outline';
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium',
        variant === 'soft' ? softTone[tone] : cn('border bg-white', outlineTone[tone]),
        className,
      )}
    >
      {dot && <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', dotTone[tone === 'violet' ? 'info' : tone])} />}
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Small grey tag, e.g. "Manual" under a punch time. */
export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex h-5 items-center rounded bg-gray-200 px-2 text-[11px] font-medium text-ink', className)}>{children}</span>;
}

/* ---------------- Avatar ---------------- */
export function Avatar({ name, src, size = 'md', className }: { name: string; src?: string; size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const dims = { sm: 'h-7 w-7 text-xs', md: 'h-10 w-10 text-lg', lg: 'h-12 w-12 text-xl', xl: 'h-20 w-20 text-2xl' }[size];
  if (src) return <img src={src} alt="" className={cn('shrink-0 rounded-full object-cover', dims, className)} />;
  return (
    <span aria-hidden data-decorative="avatar" className={cn('inline-flex shrink-0 select-none items-center justify-center rounded-full bg-avatar-bg font-normal text-avatar-ink', dims, className)}>
      {initials(name)}
    </span>
  );
}

/** Name + sub-line with avatar and optional coloured status bar (employee rows). */
export function PersonCell({ name, subtitle, src, status }: { name: string; subtitle?: string; src?: string; status?: 'success' | 'danger' | 'warning' | 'neutral' }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {status && <span aria-hidden className={cn('h-10 w-[3px] shrink-0 rounded-full', dotTone[status])} />}
      <Avatar name={name} src={src} />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-ink">{name}</p>
        {subtitle && <p className="truncate text-xs text-ink-muted">{subtitle}</p>}
      </div>
    </div>
  );
}
