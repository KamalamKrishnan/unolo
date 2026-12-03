import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

const tabBase =
  'relative inline-flex h-tabbar shrink-0 items-center gap-2 whitespace-nowrap px-4 text-sm font-medium transition-colors duration-150 ' +
  'after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors';
const tabIdle = 'text-ink-tab hover:text-ink after:bg-transparent';
const tabActive = 'text-primary after:bg-primary';

export interface RouteTab {
  label: string;
  path: string;
  icon?: LucideIcon;
  /** Match exact path only (for index tabs like "/"). */
  end?: boolean;
}

/** Module sub-navigation (reference: icon + label, blue underline on active). Changes the route. */
export function RouteTabs({ tabs, className, ariaLabel = 'Section' }: { tabs: RouteTab[]; className?: string; ariaLabel?: string }) {
  return (
    <nav aria-label={ariaLabel} className={cn('scrollbar-thin relative flex overflow-x-auto', className)}>
      {tabs.map((t) => (
        <NavLink key={t.path} to={t.path} end={t.end} className={({ isActive }) => cn(tabBase, isActive ? tabActive : tabIdle)}>
          {t.icon && <t.icon aria-hidden className="h-4 w-4" />}
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

export interface LocalTab<T extends string> {
  value: T;
  label: ReactNode;
  icon?: LucideIcon;
  disabled?: boolean;
}

/** In-page tabs (state, not route) with the same look and full arrow-key support. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  tabs: LocalTab<T>[];
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const enabled = tabs.map((t, idx) => (!t.disabled ? idx : -1)).filter((x) => x >= 0);
    const pos = enabled.indexOf(i);
    let next: number | undefined;
    if (e.key === 'ArrowRight') next = enabled[(pos + 1) % enabled.length];
    if (e.key === 'ArrowLeft') next = enabled[(pos - 1 + enabled.length) % enabled.length];
    if (e.key === 'Home') next = enabled[0];
    if (e.key === 'End') next = enabled[enabled.length - 1];
    if (next !== undefined) {
      e.preventDefault();
      refs.current[next]?.focus();
      onChange(tabs[next]!.value);
    }
  };
  return (
    <div role="tablist" aria-label={ariaLabel} className={cn('scrollbar-thin relative flex overflow-x-auto border-b border-line-subtle', className)}>
      {tabs.map((t, i) => {
        const selected = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => (refs.current[i] = el)}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={t.disabled}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(tabBase, 'h-11', selected ? tabActive : tabIdle, 'disabled:cursor-not-allowed disabled:opacity-50')}
          >
            {t.icon && <t.icon aria-hidden className="h-4 w-4" />}
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: LucideIcon;
  /** Leading count chip (reference: "10 All Employees"). */
  count?: number;
  tone?: 'info' | 'success' | 'danger';
}

const countTone = { info: 'bg-primary', success: 'bg-success-ink', danger: 'bg-danger-strong' };

/** Joined toggle buttons: List/Map, status counters. Single selection, radio semantics. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  className,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn('relative inline-flex max-w-full overflow-x-auto rounded-lg border border-line-input bg-white', className)}>
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-3 text-sm transition-colors',
              size === 'md' ? 'h-9' : 'h-8',
              i > 0 && 'border-l border-line-input',
              active ? 'bg-primary/10 text-info-ink' : 'text-ink hover:bg-gray-50',
            )}
          >
            {o.count !== undefined && (
              <span className={cn('inline-flex h-6 min-w-6 items-center justify-center rounded px-1.5 text-xs font-semibold text-white', countTone[o.tone ?? 'info'])}>{o.count}</span>
            )}
            {o.icon && <o.icon aria-hidden className="h-4 w-4" />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
