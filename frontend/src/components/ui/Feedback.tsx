import { type ReactNode } from 'react';
import { AlertOctagon, Inbox, PlugZap, RotateCw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';

/* ---------------- Skeletons ---------------- */
export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden className={cn('skeleton h-4', className)} style={style} />;
}

export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2', className)} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn('h-3', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}

/** Loading placeholder shaped like a card with a chart/body. */
export function CardSkeleton({ height = 220, className }: { height?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn('rounded-card border border-line bg-white p-4', className)}>
      <Skeleton className="mb-4 h-4 w-40" />
      <Skeleton className="w-full rounded-md" style={{ height }} />
    </div>
  );
}

/* ---------------- Empty / error / not configured ---------------- */
interface StateProps {
  title?: string;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}

/** Reference copy: "Nothing To Show". */
export function EmptyState({ title = 'Nothing to show', description, icon, action, className, compact }: StateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-1.5 py-6' : 'gap-2 py-12', className)}>
      <span className="mb-1 text-ink-faint [&>svg]:h-10 [&>svg]:w-10">{icon ?? <Inbox strokeWidth={1.5} />}</span>
      <p className="text-sm font-semibold text-ink">{title}</p>
      {description && <p className="max-w-sm text-sm text-ink-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  description = 'We could not load this data. Check your connection and try again.',
  onRetry,
  className,
  compact,
}: StateProps & { onRetry?: () => void }) {
  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-1.5 py-6' : 'gap-2 py-12', className)}>
      <AlertOctagon aria-hidden className="mb-1 h-10 w-10 text-danger" strokeWidth={1.5} />
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="max-w-sm text-sm text-ink-muted">{description}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-2" leftIcon={<RotateCw />} onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

/**
 * For integrations that are intentionally not wired up (SSO, SMS, Chats, Billing, Support).
 * States plainly that nothing will happen — no fake success.
 */
export function NotConfiguredState({ name, description, className }: { name: string; description?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 py-12 text-center', className)}>
      <PlugZap aria-hidden className="mb-1 h-10 w-10 text-ink-faint" strokeWidth={1.5} />
      <p className="text-sm font-semibold text-ink">{name} is not configured</p>
      <p className="max-w-sm text-sm text-ink-muted">
        {description ?? 'This integration has not been set up for this workspace yet, so it is unavailable.'}
      </p>
    </div>
  );
}
