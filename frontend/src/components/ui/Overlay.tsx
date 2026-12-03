/**
 * Floating primitives: Popover, Tooltip, DropdownMenu.
 * Built on Radix for focus management, keyboard navigation and collision handling
 * (menus flip/shift instead of being clipped by the viewport).
 */
import { type ReactNode } from 'react';
import * as RP from '@radix-ui/react-popover';
import * as RT from '@radix-ui/react-tooltip';
import * as RD from '@radix-ui/react-dropdown-menu';
import { cn } from '@/lib/cn';

/* ---------------- Popover ---------------- */
export interface PopoverProps {
  trigger: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
  /** Accessible label for the popover content region. */
  ariaLabel?: string;
}

export function Popover({ trigger, children, open, onOpenChange, align = 'start', side = 'bottom', className, ariaLabel }: PopoverProps) {
  return (
    <RP.Root open={open} onOpenChange={onOpenChange}>
      <RP.Trigger asChild>{trigger}</RP.Trigger>
      <RP.Portal>
        <RP.Content
          align={align}
          side={side}
          sideOffset={6}
          collisionPadding={8}
          aria-label={ariaLabel}
          className={cn(
            'z-[60] max-h-[var(--radix-popover-content-available-height)] overflow-auto rounded-lg border border-line bg-white shadow-menu outline-none animate-fade-in',
            className,
          )}
        >
          {children}
        </RP.Content>
      </RP.Portal>
    </RP.Root>
  );
}
export const PopoverClose = RP.Close;

/* ---------------- Tooltip ---------------- */
export const TooltipProvider = RT.Provider;

export function Tooltip({ content, children, side = 'top', disabled }: { content: ReactNode; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left'; disabled?: boolean }) {
  if (disabled) return <>{children}</>;
  return (
    <RT.Root delayDuration={250}>
      <RT.Trigger asChild>{children}</RT.Trigger>
      <RT.Portal>
        <RT.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-[70] max-w-xs rounded-md bg-gray-900 px-2.5 py-1.5 text-xs leading-snug text-white shadow-menu animate-fade-in"
        >
          {content}
          <RT.Arrow className="fill-gray-900" />
        </RT.Content>
      </RT.Portal>
    </RT.Root>
  );
}

/* ---------------- Dropdown menu ---------------- */
export type MenuItem =
  | { type?: 'item'; label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean; hint?: string }
  | { type: 'separator' }
  | { type: 'label'; label: string };

export interface DropdownMenuProps {
  trigger: ReactNode;
  items: MenuItem[];
  align?: 'start' | 'center' | 'end';
  className?: string;
}

export function DropdownMenu({ trigger, items, align = 'end', className }: DropdownMenuProps) {
  return (
    <RD.Root modal={false}>
      <RD.Trigger asChild>{trigger}</RD.Trigger>
      <RD.Portal>
        <RD.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className={cn('z-[60] min-w-[180px] rounded-lg border border-line bg-white p-1 shadow-menu animate-fade-in', className)}
        >
          {items.map((item, i) => {
            if (item.type === 'separator') return <RD.Separator key={i} className="my-1 h-px bg-line-subtle" />;
            if (item.type === 'label')
              return (
                <RD.Label key={i} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  {item.label}
                </RD.Label>
              );
            return (
              <RD.Item
                key={i}
                disabled={item.disabled}
                onSelect={item.onSelect}
                className={cn(
                  'flex h-9 cursor-pointer select-none items-center gap-2.5 rounded-md px-3 text-sm outline-none',
                  'data-[highlighted]:bg-gray-100 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50',
                  item.danger ? 'text-danger-ink' : 'text-ink',
                )}
              >
                {item.icon && <span className="inline-flex [&>svg]:h-4 [&>svg]:w-4">{item.icon}</span>}
                <span className="flex-1">{item.label}</span>
                {item.hint && <span className="text-xs text-ink-muted">{item.hint}</span>}
              </RD.Item>
            );
          })}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}
