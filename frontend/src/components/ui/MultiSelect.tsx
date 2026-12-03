import { useId, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Popover } from './Overlay';
import { Field } from './Field';
import { Checkbox } from './Choice';
import { SearchInput } from './SearchInput';

export interface MultiSelectProps {
  value: string[];
  onChange: (value: string[]) => void;
  options: { value: string; label: string }[];
  label?: ReactNode;
  placeholder?: string;
  searchable?: boolean;
  className?: string;
}

/** Checkbox list in a popover. Used by filter drawers and multi-assign fields. */
export function MultiSelect({ value, onChange, options, label, placeholder = 'All', searchable = true, className }: MultiSelectProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const filtered = useMemo(
    () => options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase())),
    [options, query],
  );
  const selected = new Set(value);
  const toggle = (v: string) => onChange(selected.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  const allFilteredSelected = filtered.length > 0 && filtered.every((o) => selected.has(o.value));

  const summary =
    value.length === 0
      ? placeholder
      : value.length === 1
        ? (options.find((o) => o.value === value[0])?.label ?? '1 selected')
        : `${value.length} selected`;

  const control = (
    <Popover
      align="start"
      className="w-[var(--radix-popover-trigger-width)] min-w-[220px] p-2"
      ariaLabel={typeof label === 'string' ? label : 'Options'}
      trigger={
        <button
          id={id}
          type="button"
          className={cn(
            'flex h-[38px] w-full items-center justify-between gap-2 rounded-md border border-line-input bg-white px-3 text-left text-sm hover:border-gray-400',
            value.length === 0 && 'text-ink-placeholder',
            className,
          )}
        >
          <span className="truncate">{summary}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" />
        </button>
      }
    >
      {searchable && options.length > 6 && (
        <SearchInput value={query} onChange={setQuery} debounceMs={0} placeholder="Search" className="mb-2" />
      )}
      <div className="flex items-center justify-between px-1 pb-1 text-xs">
        <button
          type="button"
          className="font-medium text-primary hover:underline"
          onClick={() =>
            onChange(
              allFilteredSelected
                ? value.filter((v) => !filtered.some((o) => o.value === v))
                : Array.from(new Set([...value, ...filtered.map((o) => o.value)])),
            )
          }
        >
          {allFilteredSelected ? 'Deselect all' : 'Select all'}
        </button>
        {value.length > 0 && (
          <button type="button" className="text-ink-muted hover:text-ink" onClick={() => onChange([])}>
            Clear
          </button>
        )}
      </div>
      <ul className="scrollbar-thin max-h-60 overflow-auto" role="listbox" aria-multiselectable>
        {filtered.map((o) => (
          <li key={o.value} role="option" aria-selected={selected.has(o.value)}>
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-gray-50">
              <Checkbox checked={selected.has(o.value)} onChange={() => toggle(o.value)} />
              <span className="truncate">{o.label}</span>
            </label>
          </li>
        ))}
        {filtered.length === 0 && <li className="px-2 py-3 text-center text-xs text-ink-muted">No matches</li>}
      </ul>
    </Popover>
  );

  if (!label) return control;
  return (
    <Field id={id} label={label}>
      {control}
    </Field>
  );
}
