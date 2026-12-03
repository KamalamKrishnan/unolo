import { type ReactNode } from 'react';
import * as RD from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  side?: 'right' | 'left';
  /** Width in px on screens ≥ sm; full-width on phones. */
  width?: number;
  /** Replace the default title bar (e.g. the account drawer's dark header). */
  header?: ReactNode;
  className?: string;
}

export function Drawer({ open, onOpenChange, title, description, children, footer, side = 'right', width = 480, header, className }: DrawerProps) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-50 bg-black/40 animate-fade-in" />
        <RD.Content
          style={{ ['--drawer-w' as string]: `${width}px` }}
          className={cn(
            'fixed inset-y-0 z-50 flex w-full flex-col bg-white shadow-overlay outline-none sm:w-[min(var(--drawer-w),100vw)]',
            side === 'right' ? 'right-0 animate-slide-in-right' : 'left-0 animate-slide-in-left',
            className,
          )}
        >
          {header ? (
            <>
              <RD.Title className="sr-only">{title}</RD.Title>
              <RD.Description className="sr-only">{description ?? (typeof title === 'string' ? title : 'Panel')}</RD.Description>
              {header}
            </>
          ) : (
            <div className="flex items-center gap-3 border-b border-line-subtle px-5 py-4">
              <div className="min-w-0 flex-1">
                <RD.Title className="text-base font-medium text-ink">{title}</RD.Title>
                {description ? (
                  <RD.Description className="mt-0.5 text-sm text-ink-muted">{description}</RD.Description>
                ) : (
                  <RD.Description className="sr-only">{typeof title === 'string' ? title : 'Panel'}</RD.Description>
                )}
              </div>
              <RD.Close asChild>
                <button type="button" aria-label="Close" className="rounded-md p-1 text-ink-muted hover:bg-gray-100 hover:text-ink">
                  <X className="h-5 w-5" />
                </button>
              </RD.Close>
            </div>
          )}
          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">{children}</div>
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-subtle px-5 py-3">{footer}</div>}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}

export const DrawerClose = RD.Close;
