import { Thumb } from '@/components/files';
import { ImportCsvModal } from '@/components/imports';
import { useMemo, useState } from 'react';
import { Download, Filter, MoreVertical, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { ProductDTO } from '@fieldops/shared';
import { activeFilterCount, Badge, Button, ConfirmDialog, DataTable, DropdownMenu, FilterDrawer, IconButton, SearchInput, useToast, type ColumnDef, type FilterValues } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { pct, ProductFormDrawer, useMoney } from '@/components/orders';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { ApiError } from '@/services/api';
import { downloadProductsCsv, useDeleteProducts, useProduct, useProductOptions, useProducts } from '@/services/orders';

const FILTER_KEYS = ['category', 'tax', 'discount'] as const;
type YesNo = 'all' | 'yes' | 'no';
/** Both or neither ticked means no filter. */
const yesNo = (v: string[]): YesNo => (v.length === 1 && (v[0] === 'yes' || v[0] === 'no') ? v[0] : 'all');
const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

export default function ProductsPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const money = useMoney();
  const ls = useListState({ defaultSort: 'name:asc', filterKeys: FILTER_KEYS });
  const filters = { search: ls.search, category: ls.filters.category, tax: yesNo(ls.filters.tax), discount: yesNo(ls.filters.discount) };
  const q = useProducts({ ...filters, page: ls.page, pageSize: ls.pageSize, sort: ls.sort });
  const options = useProductOptions();
  const remove = useDeleteProducts();

  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [form, setForm] = useState<{ id: string | null } | null>(null);
  const [deleting, setDeleting] = useState<string[] | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const listed = q.data?.data.find((p) => p.id === form?.id);
  const fetched = useProduct(form?.id && !listed ? form.id : undefined);
  const editing = form?.id ? (listed ?? fetched.data ?? null) : null;

  const filterValue: FilterValues = { category: ls.filters.category, tax: filters.tax === 'all' ? [] : [filters.tax], discount: filters.discount === 'all' ? [] : [filters.discount] };
  const nFilters = activeFilterCount(filterValue);

  const runDelete = async () => {
    if (!deleting) return;
    const r = await remove.mutateAsync(deleting);
    toast.success(r.deleted === 1 ? 'Product deleted' : `${r.deleted} products deleted`, r.skipped ? `${r.skipped} were already deleted.` : undefined);
    setSelection({});
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadProductsCsv({ ...filters, sort: ls.sort });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const yes = (b: boolean) => <Badge tone={b ? 'success' : 'neutral'}>{b ? 'Yes' : 'No'}</Badge>;
  const columns = useMemo<ColumnDef<ProductDTO>[]>(
    () => [
      {
        id: 'name',
        accessorFn: (r) => r.name,
        header: 'SKU Name',
        minSize: 200,
        cell: ({ row }) => (
          <span className="flex items-center gap-2 font-medium">
            <Thumb url={row.original.imageUrl} alt={row.original.name} />
            {row.original.name}
          </span>
        ),
      },
      { id: 'code', accessorFn: (r) => r.code, header: 'SKU ID', cell: ({ row }) => <span className="whitespace-nowrap">{row.original.code}</span> },
      { id: 'description', header: 'SKU Description', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 block min-w-[180px] max-w-[260px]">{row.original.description ?? '—'}</span> },
      { id: 'category', accessorFn: (r) => r.category, header: 'Category', cell: ({ row }) => (row.original.category ? <Badge tone="neutral">{row.original.category}</Badge> : '—') },
      { id: 'listPrice', accessorFn: (r) => r.listPrice, header: 'List Price', cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{money(row.original.listPrice)}</span> },
      { id: 'taxApplicable', header: 'Tax Applicable', enableSorting: false, cell: ({ row }) => yes(row.original.taxApplicable) },
      { id: 'taxPct', accessorFn: (r) => r.taxPct, header: 'Tax %', cell: ({ row }) => <span className="tabular-nums">{row.original.taxApplicable ? pct(row.original.taxPct) : '—'}</span> },
      { id: 'discountApplicable', header: 'Discount Applicable', enableSorting: false, cell: ({ row }) => yes(row.original.discountApplicable) },
      { id: 'maxDiscountPct', accessorFn: (r) => r.maxDiscountPct, header: 'Max Discount Rate %', cell: ({ row }) => <span className="tabular-nums">{row.original.discountApplicable ? pct(row.original.maxDiscountPct) : '—'}</span> },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const p = row.original;
          if (!can('orders:edit') && !can('orders:delete')) return null;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${p.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  ...(can('orders:edit') ? [{ label: 'Edit', icon: <Pencil />, onSelect: () => setForm({ id: p.id }) }] : []),
                  ...(can('orders:delete') ? [{ label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting([p.id]) }] : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    [can, money],
  );

  const filtered = !!ls.search || nFilters > 0;
  return (
    <>
      <Toolbar title="Products" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search products by name, SKU ID, description or category" className="w-full sm:w-56" />
        <IconButton label={nFilters ? `Filter products (${nFilters} active)` : 'Filter products'} icon={<Filter />} active={nFilters > 0} badge={nFilters || undefined} onClick={() => setFiltersOpen(true)} />
        <Can permission="orders:export">
          <IconButton label="Download products as CSV" icon={<Download />} onClick={() => void exportCsv()} disabled={exporting} />
        </Can>
        <IconButton label="Refresh products" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="orders:edit">
          <IconButton label="Import products from CSV" icon={<Upload />} onClick={() => setImporting(true)} />
          <Button leftIcon={<Plus />} onClick={() => setForm({ id: null })}>
            Add
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="Products"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        sorting={ls.sorting}
        onSortingChange={ls.setSorting}
        selectable={can('orders:delete')}
        selection={selection}
        onSelectionChange={setSelection}
        onRowClick={(r) => setForm({ id: r.id })}
        columnToggle
        emptyTitle={filtered ? 'No products match' : 'No products yet'}
        emptyDescription={filtered ? 'Try another search or clear the filters.' : 'Add the products your field team sells.'}
        emptyAction={
          filtered ? (
            <Button variant="outline" size="sm" onClick={ls.clearAll}>
              Clear search and filters
            </Button>
          ) : undefined
        }
        bulkActions={(ids) => (
          <Can permission="orders:delete">
            <Button variant="outline" size="sm" leftIcon={<Trash2 />} onClick={() => setDeleting(ids)} className="text-danger-ink">
              Delete
            </Button>
          </Can>
        )}
      />
      <FilterDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filter products"
        value={filterValue}
        onApply={(v) => ls.setFilters({ category: (v.category as string[]) ?? [], tax: (v.tax as string[]) ?? [], discount: (v.discount as string[]) ?? [] })}
        fields={[
          { key: 'category', label: 'Category', type: 'multi', options: (options.data?.categories ?? []).map((c) => ({ value: c, label: c })) },
          { key: 'tax', label: 'Tax Applicable', type: 'multi', options: YES_NO },
          { key: 'discount', label: 'Discount Applicable', type: 'multi', options: YES_NO },
        ]}
      />
      <ProductFormDrawer open={!!form && (!form.id || !!editing)} product={editing} onClose={() => setForm(null)} />
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDeleting(null)}
          title={deleting.length === 1 ? 'Delete this product?' : `Delete ${deleting.length} products?`}
          message="Deleted products can’t be ordered any more. Past orders keep their product names and prices."
          confirmLabel="Delete"
          tone="danger"
          onConfirm={runDelete}
        />
      )}
      <ImportCsvModal kind="products" open={importing} onClose={() => setImporting(false)} invalidate={[['orders']]} />
    </>
  );
}
