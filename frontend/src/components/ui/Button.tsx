import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger' | 'soft' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  loading?: boolean;
  fullWidth?: boolean;
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-white hover:bg-primary-hover',
  outline: 'border border-line-input bg-white text-ink hover:bg-gray-50',
  ghost: 'text-ink hover:bg-gray-100',
  danger: 'bg-danger-strong text-white hover:bg-danger-strong-hover',
  soft: 'bg-primary/10 text-info-ink hover:bg-primary/15',
  link: 'h-auto px-0 text-primary hover:underline',
};

/** Reference: 36px tall, 8px radius, 16px horizontal padding. */
const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-9 px-4 text-sm',
  lg: 'h-10 px-5 text-sm',
};

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', fullWidth?: boolean) {
  return cn(
    'inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors duration-150',
    'disabled:cursor-not-allowed disabled:opacity-50',
    sizes[size],
    variants[variant],
    fullWidth && 'w-full',
  );
}

/** Navigation that looks like a button (avoids nesting <button> inside <a>). */
export function ButtonLink({ to, variant = 'primary', size = 'md', leftIcon, className, children, ...rest }: LinkProps & { variant?: ButtonVariant; size?: ButtonSize; leftIcon?: ReactNode }) {
  return (
    <Link to={to} className={cn(buttonClass(variant, size), className)} {...rest}>
      {leftIcon && <span className="inline-flex [&>svg]:h-4 [&>svg]:w-4">{leftIcon}</span>}
      {children}
    </Link>
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', leftIcon, rightIcon, loading, fullWidth, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonClass(variant, size, fullWidth), className)}
      {...rest}
    >
      {loading ? <Spinner size={14} /> : leftIcon && <span className="inline-flex [&>svg]:h-4 [&>svg]:w-4">{leftIcon}</span>}
      {children}
      {rightIcon && <span className="inline-flex [&>svg]:h-4 [&>svg]:w-4">{rightIcon}</span>}
    </button>
  );
});
