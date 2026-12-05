import { type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface FieldProps {
  id: string;
  label?: ReactNode;
  required?: boolean;
  /** Helper text under the control. Replaced by `error` when present. */
  hint?: ReactNode;
  error?: string;
  /** Character counter, e.g. 0/45 — shown under the control like the reference. */
  count?: { value: number; max: number };
  className?: string;
  children: ReactNode;
}

/** Label + control + helper/error/counter. Used by every form control for consistent spacing. */
export function Field({ id, label, required, hint, error, count, className, children }: FieldProps) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {label && (
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
          {required && (
            <span aria-hidden className="ml-0.5 text-danger">
              *
            </span>
          )}
        </label>
      )}
      {children}
      {(error || hint || count) && (
        <div className="flex items-start justify-between gap-3 text-xs">
          {error ? (
            <p id={`${id}-error`} role="alert" className="text-danger-ink">
              {error}
            </p>
          ) : hint ? (
            <p id={`${id}-hint`} className="text-ink-muted">
              {hint}
            </p>
          ) : (
            <span />
          )}
          {count && (
            <span className={cn('shrink-0 tabular-nums text-ink-muted', count.value > count.max && 'text-danger-ink')}>
              {count.value}/{count.max}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function describedBy(id: string, error?: string, hint?: ReactNode) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

/**
 * Shared control chrome so inputs, selects and date triggers line up exactly.
 * min-h: Chrome can size a single-column grid row from a <button>'s content height and squash it (date fields on phones).
 */
export const controlClass = (opts: { error?: boolean; disabled?: boolean } = {}) =>
  cn(
    'flex h-[38px] min-h-[38px] w-full min-w-0 items-center rounded-md border bg-white text-sm text-ink transition-colors',
    'placeholder:text-ink-placeholder focus-within:border-primary focus-within:ring-1 focus-within:ring-primary',
    opts.error ? 'border-danger' : 'border-line-input hover:border-gray-400',
    opts.disabled && 'cursor-not-allowed bg-gray-50 text-ink-muted hover:border-line-input',
    // Also when the input is disabled from outside, e.g. by a disabled <fieldset> (read-only forms).
    'has-[:disabled]:cursor-not-allowed has-[:disabled]:bg-gray-50 has-[:disabled]:text-ink-muted',
  );
