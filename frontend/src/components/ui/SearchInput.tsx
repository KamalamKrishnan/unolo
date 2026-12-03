import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'size'> {
  value: string;
  onChange: (value: string) => void;
  /** Debounce before onChange fires (ms). 0 = immediate. */
  debounceMs?: number;
  /** outline: list toolbars · filled: grey search inside dashboard cards (reference) */
  variant?: 'outline' | 'filled';
  label?: string;
}

export function SearchInput({
  value,
  onChange,
  debounceMs = 300,
  variant = 'outline',
  placeholder = 'Search Here..',
  label,
  className,
  ...rest
}: SearchInputProps) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => setDraft(value), [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const emit = (v: string) => {
    setDraft(v);
    clearTimeout(timer.current);
    if (debounceMs === 0) onChange(v);
    else timer.current = setTimeout(() => onChange(v), debounceMs);
  };

  return (
    <div
      className={cn(
        'relative flex h-9 min-w-0 items-center rounded-lg transition-colors',
        variant === 'outline'
          ? 'border border-line-input bg-white focus-within:border-primary focus-within:ring-1 focus-within:ring-primary'
          : 'bg-search focus-within:ring-1 focus-within:ring-primary',
        className,
      )}
    >
      <Search aria-hidden className="pointer-events-none absolute left-3 h-4 w-4 text-ink-muted" />
      <input
        type="search"
        role="searchbox"
        aria-label={label ?? placeholder}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => emit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && draft) {
            e.stopPropagation();
            emit('');
          }
        }}
        className="h-full w-full min-w-0 bg-transparent pl-9 pr-8 text-sm outline-none placeholder:text-ink-placeholder [&::-webkit-search-cancel-button]:hidden"
        {...rest}
      />
      {draft && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => emit('')}
          className="absolute right-2 rounded p-0.5 text-ink-muted hover:bg-gray-200 hover:text-ink"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
