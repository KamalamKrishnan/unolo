import { forwardRef, useId, useLayoutEffect, useRef, useState, type ForwardedRef, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Field, controlClass, describedBy } from './Field';

/**
 * Keeps a character count in sync with the real DOM value. Form libraries (react-hook-form's
 * reset/setValue) write values without firing change events, so we re-read after every render.
 */
function useLiveLength<T extends HTMLInputElement | HTMLTextAreaElement>(forwarded: ForwardedRef<T>, initial: number) {
  const inner = useRef<T | null>(null);
  const [len, setLen] = useState(initial);
  useLayoutEffect(() => {
    const n = inner.current?.value.length ?? 0;
    if (n !== len) setLen(n);
  });
  const ref = (el: T | null) => {
    inner.current = el;
    if (typeof forwarded === 'function') forwarded(el);
    else if (forwarded) forwarded.current = el;
  };
  return { ref, len, setLen };
}

interface CommonProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: string;
  /** Show "n/max" counter under the field (requires maxLength). */
  showCount?: boolean;
  containerClassName?: string;
}

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>, CommonProps {
  leftIcon?: ReactNode;
  rightSlot?: ReactNode;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, hint, error, showCount, containerClassName, leftIcon, rightSlot, id, className, required, disabled, maxLength, ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const live = useLiveLength<HTMLInputElement>(ref, String(rest.value ?? rest.defaultValue ?? '').length);
  const currentLen = rest.value !== undefined ? String(rest.value).length : live.len;
  return (
    <Field
      id={fieldId}
      label={label}
      required={required}
      hint={hint}
      error={error}
      count={showCount && maxLength ? { value: currentLen, max: maxLength } : undefined}
      className={containerClassName}
    >
      <div className={controlClass({ error: !!error, disabled })}>
        {leftIcon && <span className="pl-3 text-ink-muted [&>svg]:h-4 [&>svg]:w-4">{leftIcon}</span>}
        <input
          ref={live.ref}
          id={fieldId}
          required={required}
          disabled={disabled}
          maxLength={maxLength}
          aria-invalid={!!error || undefined}
          aria-describedby={describedBy(fieldId, error, hint)}
          className={cn('h-full w-full min-w-0 bg-transparent px-3 outline-none placeholder:text-ink-placeholder disabled:cursor-not-allowed', className)}
          {...rest}
          onChange={(e) => {
            live.setLen(e.target.value.length);
            rest.onChange?.(e);
          }}
        />
        {rightSlot && <span className="flex items-center pr-2">{rightSlot}</span>}
      </div>
    </Field>
  );
});

export const PasswordField = forwardRef<HTMLInputElement, Omit<TextFieldProps, 'type' | 'rightSlot'>>(function PasswordField(props, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      ref={ref}
      type={visible ? 'text' : 'password'}
      autoComplete="current-password"
      {...props}
      rightSlot={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="rounded p-1 text-ink hover:bg-gray-100"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      }
    />
  );
});

export interface TextareaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, CommonProps {}

export const TextareaField = forwardRef<HTMLTextAreaElement, TextareaFieldProps>(function TextareaField(
  { label, hint, error, showCount, containerClassName, id, className, required, maxLength, rows = 3, ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const live = useLiveLength<HTMLTextAreaElement>(ref, String(rest.value ?? rest.defaultValue ?? '').length);
  const currentLen = rest.value !== undefined ? String(rest.value).length : live.len;
  return (
    <Field
      id={fieldId}
      label={label}
      required={required}
      hint={hint}
      error={error}
      count={showCount && maxLength ? { value: currentLen, max: maxLength } : undefined}
      className={containerClassName}
    >
      <textarea
        ref={live.ref}
        id={fieldId}
        rows={rows}
        required={required}
        maxLength={maxLength}
        aria-invalid={!!error || undefined}
        aria-describedby={describedBy(fieldId, error, hint)}
        className={cn(
          'w-full rounded-md border bg-white px-3 py-2 text-sm outline-none transition-colors placeholder:text-ink-placeholder',
          'focus:border-primary focus:ring-1 focus:ring-primary',
          error ? 'border-danger' : 'border-line-input hover:border-gray-400',
          className,
        )}
        {...rest}
        onChange={(e) => {
          live.setLen(e.target.value.length);
          rest.onChange?.(e);
        }}
      />
    </Field>
  );
});
