import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, SlidersHorizontal } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Checkbox } from './Choice';
import { Pagination } from './Pagination';
import { Skeleton, EmptyState, ErrorState } from './Feedback';
import { Popover } from './Overlay';
import { IconButton } from './IconButton';

export type { ColumnDef, SortingState };

export interface ServerPagination {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
}

export interface DataTableProps<T> {
  columns: ColumnDef<T, any>[];
  data: T[];
  getRowId: (row: T) => string;
  loading?: boolean;
  /** Showing previous rows while new ones load (e.g. after a filter change). */
  refreshing?: boolean;
  error?: unknown;
  onRetry?: () => void;
  /** Server-side pagination. Omit for client-side pagination over `data`. */
  pagination?: ServerPagination;
  /** Client-side page size when `pagination` is omitted. */
  pageSize?: number;
  /** Controlled sorting → server-side sorting. Omit for client-side sorting. */
  sorting?: SortingState;
  onSortingChange?: (s: SortingState) => void;
  selectable?: boolean;
  selection?: RowSelectionState;
  onSelectionChange?: (s: RowSelectionState) => void;
  /** Rendered in a bar above the table when rows are selected. Receives selected row ids. */
  bulkActions?: (selectedIds: string[], clear: () => void) => ReactNode;
  onRowClick?: (row: T) => void;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  /** Show the column-visibility control. */
  columnToggle?: boolean;
  /** Accessible table caption (visually hidden). */
  caption: string;
  className?: string;
  /** Max height before the body scrolls (header stays sticky). */
  maxHeight?: number | string;
}

/**
 * The one table used across the app (reference: MUI DataGrid look).
 * Handles sorting, selection, pagination, column visibility, loading/empty/error states.
 * Wide tables scroll horizontally inside their container, never the page.
 */
/**
 * Width of the visible part of a horizontally scrolling element, so full-row messages (empty, error)
 * can stay in view instead of centring across a table wider than the screen.
 */
function useVisibleWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | undefined>();
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

export function DataTable<T>({
  columns,
  data,
  getRowId,
  loading,
  refreshing,
  error,
  onRetry,
  pagination,
  pageSize: clientPageSize = 10,
  sorting: controlledSorting,
  onSortingChange,
  selectable,
  selection: controlledSelection,
  onSelectionChange,
  bulkActions,
  onRowClick,
  emptyTitle,
  emptyDescription,
  emptyAction,
  columnToggle,
  caption,
  className,
  maxHeight,
}: DataTableProps<T>) {
  const visible = useVisibleWidth();
  const [innerSorting, setInnerSorting] = useState<SortingState>([]);
  const [innerSelection, setInnerSelection] = useState<RowSelectionState>({});
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const [clientPage, setClientPage] = useState({ pageIndex: 0, pageSize: clientPageSize });

  const sorting = controlledSorting ?? innerSorting;
  const selection = controlledSelection ?? innerSelection;
  const manualSort = controlledSorting !== undefined;

  const allColumns = useMemo<ColumnDef<T, any>[]>(() => {
    if (!selectable) return columns;
    const select: ColumnDef<T, any> = {
      id: '__select',
      size: 48,
      enableSorting: false,
      enableHiding: false,
      header: ({ table }) => (
        <Checkbox
          aria-label="Select all rows on this page"
          checked={table.getIsAllPageRowsSelected()}
          indeterminate={table.getIsSomePageRowsSelected()}
          onChange={table.getToggleAllPageRowsSelectedHandler()}
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          aria-label="Select row"
          checked={row.getIsSelected()}
          onClick={(e) => e.stopPropagation()}
          onChange={row.getToggleSelectedHandler()}
        />
      ),
    };
    return [select, ...columns];
  }, [columns, selectable]);

  const table = useReactTable({
    data,
    columns: allColumns,
    getRowId,
    state: {
      sorting,
      rowSelection: selection,
      columnVisibility: visibility,
      ...(pagination ? {} : { pagination: clientPage }),
    },
    enableRowSelection: !!selectable,
    manualSorting: manualSort,
    manualPagination: !!pagination,
    onSortingChange: (u) => {
      const next = typeof u === 'function' ? u(sorting) : u;
      if (onSortingChange) onSortingChange(next);
      if (!controlledSorting) setInnerSorting(next);
      if (!pagination) setClientPage((p) => ({ ...p, pageIndex: 0 }));
    },
    onRowSelectionChange: (u) => {
      const next = typeof u === 'function' ? u(selection) : u;
      if (onSelectionChange) onSelectionChange(next);
      if (!controlledSelection) setInnerSelection(next);
    },
    onColumnVisibilityChange: setVisibility,
    onPaginationChange: (u) => setClientPage((p) => (typeof u === 'function' ? u(p) : u)),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: manualSort ? undefined : getSortedRowModel(),
    getPaginationRowModel: pagination ? undefined : getPaginationRowModel(),
  });

  // In client mode, ignore selections for rows that no longer exist (e.g. after a delete).
  const presentIds = useMemo(() => (pagination ? null : new Set(data.map(getRowId))), [data, getRowId, pagination]);
  const selectedIds = Object.keys(selection).filter((k) => selection[k] && (!presentIds || presentIds.has(k)));
  const clearSelection = () => table.resetRowSelection();
  const visibleColCount = table.getVisibleLeafColumns().length;
  const rows = table.getRowModel().rows;
  const total = pagination ? pagination.total : data.length;

  return (
    <div className={cn('flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-white', className)}>
      {(columnToggle || (bulkActions && selectedIds.length > 0)) && (
        <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-line-subtle px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-2" aria-live="polite">
            {bulkActions && selectedIds.length > 0 && (
              <>
                <span className="text-sm font-medium text-ink">{selectedIds.length} selected</span>
                {bulkActions(selectedIds, clearSelection)}
              </>
            )}
          </div>
          {columnToggle && (
            <Popover
              align="end"
              ariaLabel="Show or hide columns"
              className="w-56 p-2"
              trigger={<IconButton label="Show or hide columns" icon={<SlidersHorizontal />} variant="ghost" size="sm" />}
            >
              <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">Columns</p>
              <ul className="scrollbar-thin max-h-64 overflow-auto">
                {table
                  .getAllLeafColumns()
                  .filter((c) => c.getCanHide())
                  .map((c) => (
                    <li key={c.id}>
                      <label className="flex h-8 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-gray-50">
                        <Checkbox checked={c.getIsVisible()} onChange={c.getToggleVisibilityHandler()} />
                        {typeof c.columnDef.header === 'string' ? c.columnDef.header : c.id}
                      </label>
                    </li>
                  ))}
              </ul>
            </Popover>
          )}
        </div>
      )}

      <div ref={visible.ref} role="region" aria-label={`${caption} (scrollable)`} tabIndex={0} className="scrollbar-thin relative min-w-0 overflow-auto" style={{ maxHeight }}>
        <table aria-busy={loading || refreshing || undefined} className={cn('w-full border-collapse text-left transition-opacity', refreshing && !loading && 'opacity-60')}>
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 z-10 bg-white">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id} className="border-b border-line">
                {hg.headers.map((h) => {
                  const canSort = h.column.getCanSort();
                  const dir = h.column.getIsSorted();
                  const label = flexRender(h.column.columnDef.header, h.getContext());
                  return (
                    <th
                      key={h.id}
                      scope="col"
                      aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                      style={{ width: h.column.columnDef.size, minWidth: h.column.columnDef.minSize }}
                      className={cn('h-14 whitespace-nowrap px-2.5 text-table-head text-ink-table', h.column.id === '__select' && 'w-12 px-3')}
                    >
                      {h.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          // Not while loading: with no rows yet, the table can't tell a text column from a number
                          // column, so a click would clear the sort instead of reversing it.
                          disabled={loading}
                          onClick={h.column.getToggleSortingHandler()}
                          className="group inline-flex items-center gap-1 rounded hover:text-ink disabled:cursor-default"
                        >
                          {label}
                          {dir === 'asc' ? (
                            <ArrowUp aria-hidden className="h-3.5 w-3.5" />
                          ) : dir === 'desc' ? (
                            <ArrowDown aria-hidden className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowUpDown aria-hidden className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-50" />
                          )}
                        </button>
                      ) : (
                        label
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: Math.min(pagination?.pageSize ?? clientPage.pageSize, 8) }, (_, i) => (
                <tr key={`sk-${i}`} className="border-b border-line-subtle">
                  {table.getVisibleLeafColumns().map((c) => (
                    <td key={c.id} className="h-[60px] px-2.5">
                      <Skeleton className={cn('h-3.5', c.id === '__select' ? 'w-4' : 'w-3/4')} />
                    </td>
                  ))}
                </tr>
              ))
            ) : error ? (
              <tr>
                <td colSpan={visibleColCount}>
                  <div className="sticky left-0" style={{ width: visible.width }}>
                    <ErrorState compact onRetry={onRetry} description={error instanceof Error ? error.message : undefined} />
                  </div>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={visibleColCount}>
                  <div className="sticky left-0" style={{ width: visible.width }}>
                    <EmptyState compact title={emptyTitle} description={emptyDescription} action={emptyAction} />
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  data-state={row.getIsSelected() ? 'selected' : undefined}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  className={cn(
                    'border-b border-line-subtle transition-colors last:border-b-0',
                    row.getIsSelected() ? 'bg-primary/5' : 'hover:bg-gray-50',
                    onRowClick && 'cursor-pointer',
                  )}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className={cn('h-[60px] px-2.5 py-2 align-middle text-table-cell text-ink-table', cell.column.id === '__select' && 'px-3')}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {total > 0 && !error && (
        <div className="border-t border-line-subtle">
          {pagination ? (
            <Pagination {...pagination} />
          ) : (
            <Pagination
              page={clientPage.pageIndex}
              pageSize={clientPage.pageSize}
              total={total}
              onPageChange={(p) => setClientPage((s) => ({ ...s, pageIndex: p }))}
              onPageSizeChange={(n) => setClientPage({ pageIndex: 0, pageSize: n })}
            />
          )}
        </div>
      )}
    </div>
  );
}
