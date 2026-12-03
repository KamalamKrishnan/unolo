import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Required accessible name — icon buttons have no visible text. */
  label: string;
  icon: ReactNode;
  /** outline: 36px square toolbar button · ghost: borderless · round: blue-outlined circle (filter) */
  variant?: 'outline' | 'ghost' | 'round';
  size?: 'sm' | 'md';
  active?: boolean;
  badge?: number;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = 'outline', size = 'md', active, badge, className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      title={rest.title ?? label}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40',
        '[&>svg]:h-[18px] [&>svg]:w-[18px]',
        size === 'md' ? 'h-9 w-9' : 'h-8 w-8',
        variant === 'outline' && 'rounded-lg border border-line-input bg-white text-ink hover:bg-gray-50',
        variant === 'ghost' && 'rounded-lg text-ink-muted hover:bg-gray-100 hover:text-ink',
        variant === 'round' && 'rounded-full border-2 border-primary/70 bg-white text-primary hover:bg-primary/5',
        active && 'border-primary bg-primary/10 text-primary',
        className,
      )}
      {...rest}
    >
      {icon}
      <span className="sr-only">{label}</span>
      {badge !== undefined && (
        <span
          aria-hidden
          className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-white ring-2 ring-white"
        >
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  );
});
