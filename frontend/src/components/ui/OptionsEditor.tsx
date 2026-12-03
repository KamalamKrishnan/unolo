import { useRef } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from './Button';
import { IconButton } from './IconButton';

/** Editable list of short text options (dropdown choices). Enter adds a new row. */
export function OptionsEditor({ value, onChange, label = 'Options', max = 50, error, disabled }: { value: string[]; onChange: (v: string[]) => void; label?: string; max?: number; error?: string; disabled?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const add = () => {
    onChange([...value, '']);
    setTimeout(() => refs.current[value.length]?.focus(), 0);
  };
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <ul className="flex flex-col gap-2">
        {value.map((opt, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="w-6 text-right text-xs tabular-nums text-ink-muted">{i + 1}.</span>
            <input
              ref={(el) => (refs.current[i] = el)}
              value={opt}
              maxLength={60}
              aria-label={`Option ${i + 1}`}
              onChange={(e) => onChange(value.map((o, j) => (j === i ? e.target.value : o)))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (value.length < max) add();
                }
              }}
              className="h-9 min-w-0 flex-1 rounded-md border border-line-input bg-white px-3 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
            <IconButton label={`Remove option ${i + 1}`} icon={<X />} variant="ghost" size="sm" onClick={() => onChange(value.filter((_, j) => j !== i))} />
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-1 text-xs text-danger-ink">
          {error}
        </p>
      )}
      <Button variant="link" size="sm" leftIcon={<Plus />} className="mt-2" onClick={add} disabled={value.length >= max}>
        Add option
      </Button>
    </fieldset>
  );
}
