import { forwardRef, useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: ReactNode;
  indeterminate?: boolean;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, indeterminate, className, id, ...rest },
  ref,
) {
  const autoId = useId();
  const inner = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (inner.current) inner.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  const input = (
    <input
      ref={(el) => {
        inner.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      id={id ?? autoId}
      type="checkbox"
      className={cn('h-4 w-4 shrink-0 cursor-pointer rounded border-gray-400 disabled:cursor-not-allowed', className)}
      {...rest}
    />
  );
  if (!label) return input;
  return (
    <label htmlFor={id ?? autoId} className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
      {input}
      <span>{label}</span>
    </label>
  );
});

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: ReactNode;
  /** Accessible name when no visible label is rendered. */
  ariaLabel?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  id?: string;
}

export function Switch({ checked, onCheckedChange, label, ariaLabel, disabled, size = 'md', id }: SwitchProps) {
  const autoId = useId();
  const switchId = id ?? autoId;
  const dims = size === 'md' ? { track: 'h-5 w-9', thumb: 'h-4 w-4', on: 'translate-x-4' } : { track: 'h-4 w-7', thumb: 'h-3 w-3', on: 'translate-x-3' };
  return (
    <span className="inline-flex items-center gap-2">
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label ? undefined : ariaLabel}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          'relative inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50',
          dims.track,
          checked ? 'bg-primary' : 'bg-gray-300',
        )}
      >
        <span className={cn('rounded-full bg-white shadow transition-transform duration-150', dims.thumb, checked && dims.on)} />
      </button>
      {label && (
        <label htmlFor={switchId} className="cursor-pointer text-sm text-ink">
          {label}
        </label>
      )}
    </span>
  );
}

export interface RadioGroupProps<T extends string> {
  name: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  label?: string;
  direction?: 'row' | 'column';
}

export function RadioGroup<T extends string>({ name, value, onChange, options, label, direction = 'row' }: RadioGroupProps<T>) {
  return (
    <fieldset className="min-w-0">
      {label && <legend className="mb-1.5 text-sm font-medium text-ink">{label}</legend>}
      <div className={cn('flex gap-4', direction === 'column' && 'flex-col gap-2')}>
        {options.map((o) => (
          <label key={o.value} className={cn('inline-flex cursor-pointer items-center gap-2 text-sm', o.disabled && 'cursor-not-allowed opacity-50')}>
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
              className="h-4 w-4"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
