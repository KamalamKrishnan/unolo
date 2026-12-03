import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Select } from './Select';

export interface PaginationProps {
  /** 0-based page index. */
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  className?: string;
}

/** Reference footer: "Rows per page: 20 ▾   1–16 of 16   (‹) (›)". */
export function Pagination({ page, pageSize, total, onPageChange, onPageSizeChange, pageSizeOptions = [10, 20, 50, 100], className }: PaginationProps) {
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  const btn =
    'inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors enabled:hover:bg-gray-100 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-ink-faint';

  return (
    <nav aria-label="Pagination" className={cn('flex flex-wrap items-center justify-end gap-x-6 gap-y-2 px-4 py-2.5 text-sm text-ink', className)}>
      {onPageSizeChange && (
        <div className="flex items-center gap-2">
          <span id="rows-per-page">Rows per page:</span>
          <Select
            ariaLabel="Rows per page"
            value={String(pageSize)}
            onValueChange={(v) => onPageSizeChange(Number(v))}
            options={pageSizeOptions.map((n) => ({ value: String(n), label: String(n) }))}
            className="h-8 w-[72px] border-0 px-2 hover:bg-gray-50"
          />
        </div>
      )}
      <span className="tabular-nums" aria-live="polite">
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <button type="button" className={btn} aria-label="Go to previous page" disabled={page <= 0} onClick={() => onPageChange(page - 1)}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button type="button" className={btn} aria-label="Go to next page" disabled={page >= lastPage} onClick={() => onPageChange(page + 1)}>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );
}
