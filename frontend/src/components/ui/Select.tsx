import { useId, type ReactNode } from 'react';
import * as RS from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Field, describedBy } from './Field';

export interface SelectOption<T extends string = string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  value: T | undefined;
  onValueChange: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  label?: ReactNode;
  /** Accessible name when no visible label (e.g. compact card filters). */
  ariaLabel?: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** field: form control · pill: rounded filter inside cards ("All", "This Week") */
  variant?: 'field' | 'pill';
  className?: string;
  containerClassName?: string;
  id?: string;
}

export function Select<T extends string = string>({
  value,
  onValueChange,
  options,
  placeholder = 'Select',
  label,
  ariaLabel,
  hint,
  error,
  required,
  disabled,
  variant = 'field',
  className,
  containerClassName,
  id,
}: SelectProps<T>) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const trigger = (
    <RS.Root value={value} onValueChange={(v) => onValueChange(v as T)} disabled={disabled} required={required}>
      <RS.Trigger
        id={fieldId}
        aria-label={label ? undefined : ariaLabel}
        aria-invalid={!!error || undefined}
        aria-describedby={describedBy(fieldId, error, hint)}
        className={cn(
          'group inline-flex min-w-0 items-center justify-between gap-2 bg-white text-left text-sm text-ink outline-none transition-colors',
          'focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary data-[placeholder]:text-ink-placeholder',
          'disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-ink-muted',
          variant === 'field' && cn('h-[38px] w-full rounded-md border px-3', error ? 'border-danger' : 'border-line-input hover:border-gray-400'),
          variant === 'pill' && 'h-9 rounded-full border border-line-input px-4 hover:border-gray-400',
          className,
        )}
      >
        <span className="truncate">
          <RS.Value placeholder={placeholder} />
        </span>
        <RS.Icon>
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-data-[state=open]:rotate-180" />
        </RS.Icon>
      </RS.Trigger>
      <RS.Portal>
        <RS.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className="z-[60] max-h-[min(320px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-line bg-white shadow-menu animate-fade-in"
        >
          <RS.Viewport className="p-1">
            {options.map((o) => (
              <RS.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="relative flex h-9 cursor-pointer select-none items-center rounded-md pl-3 pr-8 text-sm text-ink outline-none data-[disabled]:cursor-not-allowed data-[highlighted]:bg-gray-100 data-[state=checked]:font-medium data-[state=checked]:text-primary data-[disabled]:opacity-50"
              >
                <RS.ItemText>{o.label}</RS.ItemText>
                <RS.ItemIndicator className="absolute right-2">
                  <Check className="h-4 w-4" />
                </RS.ItemIndicator>
              </RS.Item>
            ))}
          </RS.Viewport>
        </RS.Content>
      </RS.Portal>
    </RS.Root>
  );

  if (!label && !hint && !error) return <div className={containerClassName}>{trigger}</div>;
  return (
    <Field id={fieldId} label={label} required={required} hint={hint} error={error} className={containerClassName}>
      {trigger}
    </Field>
  );
}
