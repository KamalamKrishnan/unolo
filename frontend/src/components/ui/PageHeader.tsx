import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface Crumb {
  label: string;
  to?: string;
}

export function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={cn('min-w-0', className)}>
      <ol className="flex min-w-0 items-center gap-1 text-xs text-ink-muted">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
              {c.to && !last ? (
                <Link to={c.to} className="truncate hover:text-primary hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={cn('truncate', last && 'text-ink')}>
                  {c.label}
                </span>
              )}
              {!last && <ChevronRight aria-hidden className="h-3 w-3 shrink-0" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export interface PageHeaderProps {
  title: ReactNode;
  /** Small count in the title, e.g. "Employees (16)". */
  count?: number;
  subtitle?: ReactNode;
  breadcrumbs?: Crumb[];
  /** Renders a ← back link (reference "New employee" page). */
  backTo?: string;
  backLabel?: string;
  actions?: ReactNode;
  /** card: white rounded title bar (Realtime Dashboard) · plain: on canvas (Expense Overview) · bar: full-width white strip (New employee) */
  variant?: 'card' | 'plain' | 'bar';
  className?: string;
}

export function PageHeader({ title, count, subtitle, breadcrumbs, backTo, backLabel = 'Back', actions, variant = 'card', className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        // shrink-0: pages sit in a fixed-height flex column; without it a header that wraps on mobile is squashed and its second row slides under the content.
        'flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2',
        variant === 'card' && 'min-h-[54px] rounded-card border border-line bg-white px-4 py-2',
        variant === 'plain' && 'px-1 py-1',
        variant === 'bar' && 'border-b border-line bg-white px-6 py-3',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {backTo && (
          <Link to={backTo} aria-label={backLabel} className="rounded-md p-1.5 text-ink-muted hover:bg-gray-100 hover:text-ink">
            <ArrowLeft className="h-5 w-5" />
          </Link>
        )}
        <div className="min-w-0">
          {breadcrumbs && <Breadcrumbs items={breadcrumbs} className="mb-0.5" />}
          <h1 className="truncate text-lg font-medium text-ink">
            {title}
            {count !== undefined && <span className="tabular-nums"> ({count})</span>}
          </h1>
          {subtitle && <p className="truncate text-sm text-ink-muted">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
