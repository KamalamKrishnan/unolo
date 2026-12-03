import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Popover } from './Overlay';
import { Field, describedBy } from './Field';

export interface ComboboxOption {
  value: string;
  label: string;
  /** Extra text that also matches searches (e.g. a currency's code). */
  keywords?: string;
}

export interface ComboboxProps {
  value: string | undefined;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  label?: ReactNode;
  ariaLabel?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}

const MAX_RENDERED = 200;

/** Single-select with type-to-filter, for long lists (timezones, currencies). Keyboard: ↑ ↓ Enter Esc. */
export function Combobox({ value, onChange, options, label, ariaLabel, placeholder = 'Select', searchPlaceholder = 'Type to search', error, hint, required, disabled, className }: ComboboxProps) {
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hits = q ? options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q) || o.keywords?.toLowerCase().includes(q)) : options;
    return hits.slice(0, MAX_RENDERED);
  }, [options, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      const i = options.findIndex((o) => o.value === value);
      setActive(i >= 0 && i < MAX_RENDERED ? i : 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (v: string) => {
    onChange(v);
    setOpen(false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(filtered.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = filtered[active];
      if (o) choose(o.value);
    }
  };
  const selected = options.find((o) => o.value === value);

  const control = (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0"
      ariaLabel={typeof label === 'string' ? label : (ariaLabel ?? 'Options')}
      trigger={
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={label ? undefined : ariaLabel}
          aria-invalid={!!error || undefined}
          aria-describedby={describedBy(id, error, hint)}
          disabled={disabled}
          className={cn(
            'flex h-[38px] w-full min-w-0 items-center justify-between gap-2 rounded-md border bg-white px-3 text-left text-sm transition-colors',
            'disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-ink-muted',
            error ? 'border-danger' : 'border-line-input hover:border-gray-400',
            !selected && 'text-ink-placeholder',
            className,
          )}
        >
          <span className="truncate">{selected?.label ?? placeholder}</span>
          <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
        </button>
      }
    >
      <div className="border-b border-line-subtle p-2">
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          aria-controls={listId}
          aria-activedescendant={filtered[active] ? `${id}-opt-${active}` : undefined}
          className="h-9 w-full rounded-md border border-line-input px-3 text-sm outline-none placeholder:text-ink-placeholder focus:border-primary focus:ring-1 focus:ring-primary"
        />
      </div>
      <ul id={listId} ref={listRef} role="listbox" className="scrollbar-thin max-h-64 overflow-auto p-1">
        {filtered.map((o, i) => (
          <li
            key={o.value}
            id={`${id}-opt-${i}`}
            data-index={i}
            role="option"
            aria-selected={o.value === value}
            onMouseEnter={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(o.value)}
            className={cn('relative flex h-9 cursor-pointer items-center rounded-md pl-3 pr-8 text-sm', i === active && 'bg-gray-100', o.value === value && 'font-medium text-info-ink')}
          >
            <span className="truncate">{o.label}</span>
            {o.value === value && <Check aria-hidden className="absolute right-2 h-4 w-4" />}
          </li>
        ))}
        {filtered.length === 0 && <li className="px-3 py-4 text-center text-sm text-ink-muted">No matches</li>}
      </ul>
    </Popover>
  );

  if (!label) return control;
  return (
    <Field id={id} label={label} required={required} error={error} hint={hint}>
      {control}
    </Field>
  );
}
