import { useMemo, useState } from 'react';
import { Download, Filter, List, Package, RefreshCw, Smartphone } from 'lucide-react';
import { ORDER_STATUS_LABELS, ORDER_STATUSES, type OrderDTO, type OrderSkuRowDTO, type OrderStatus } from '@fieldops/shared';
import { activeFilterCount, Button, DataTable, FilterDrawer, IconButton, SearchInput, SegmentedControl, useToast, type ColumnDef, type FilterValues } from '@/components/ui';
import { addDaysKey, EmployeeCell, RangeControl, Toolbar, useRangeParam } from '@/components/attendance';
import { OrderStatusBadge, stamp, useMoney } from '@/components/orders';
import { OrderDrawer, SimulateOrderModal } from '@/components/orders/OrderDrawer';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { useOpenParam } from '@/hooks/useOpenParam';
import { ApiError } from '@/services/api';
import { downloadOrdersCsv, downloadOrderSkusCsv, useOrderConfig, useOrderOptions, useOrders, useOrderSkus } from '@/services/orders';

const MAX_DAYS = 93;
const FILTER_KEYS = ['status', 'teamId', 'employeeId', 'view'] as const;
type View = 'orders' | 'sku';

export default function OrdersPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const money = useMoney();
  const ls = useListState({ defaultSort: 'orderedAt:desc', filterKeys: FILTER_KEYS });
  const view: View = ls.filters.view[0] === 'sku' ? 'sku' : 'orders';
  const range = useRangeParam((t) => ({ from: addDaysKey(t, -1), to: t }), MAX_DAYS);
  const status = ls.filters.status.filter((s): s is OrderStatus => (ORDER_STATUSES as readonly string[]).includes(s));
  const filters = { search: ls.search, from: range.from, to: range.to, status, teamId: ls.filters.teamId, employeeId: ls.filters.employeeId };
  const params = { ...filters, page: ls.page, pageSize: ls.pageSize, sort: ls.sort };
  const orders = useOrders(params, view === 'orders');
  const skus = useOrderSkus(params, view === 'sku');
  const q = view === 'orders' ? orders : skus;
  const options = useOrderOptions();
  const config = useOrderConfig();

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [openId, setOpenId] = useOpenParam();
  const [simulating, setSimulating] = useState(false);
  const [exporting, setExporting] = useState(false);

  const filterValue: FilterValues = { status, teamId: ls.filters.teamId, employeeId: ls.filters.employeeId };
  const nFilters = activeFilterCount(filterValue);

  const exportCsv = async () => {
    setExporting(true);
    try {
      await (view === 'orders' ? downloadOrdersCsv : downloadOrderSkusCsv)({ ...filters, sort: ls.sort });
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const date = (iso: string) => <span className="whitespace-nowrap tabular-nums">{stamp(iso)}</span>;
  const amount = (v: string) => <span className="whitespace-nowrap tabular-nums">{money(v)}</span>;
  const orderColumns = useMemo<ColumnDef<OrderDTO>[]>(
    () => [
      { id: 'orderedAt', accessorFn: (r) => r.orderedAt, header: 'Date', cell: ({ row }) => date(row.original.orderedAt) },
      { id: 'invoiceNumber', accessorFn: (r) => r.invoiceNumber, header: 'Order Invoice Number', cell: ({ row }) => <span className="whitespace-nowrap font-medium">{row.original.invoiceNumber}</span> },
      { id: 'employee', accessorFn: (r) => r.employee.name, header: 'Employee Name', minSize: 180, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'client', accessorFn: (r) => r.client.name, header: 'Client Name', minSize: 160, cell: ({ row }) => row.original.client.name },
      { id: 'team', accessorFn: (r) => r.team?.name, header: 'Team Name', cell: ({ row }) => row.original.team?.name ?? '—' },
      { id: 'skuCount', accessorFn: (r) => r.skuCount, header: 'Number of SKUs', cell: ({ row }) => <span className="tabular-nums">{row.original.skuCount}</span> },
      { id: 'quantity', accessorFn: (r) => r.quantity, header: 'Quantity', cell: ({ row }) => <span className="tabular-nums">{row.original.quantity}</span> },
      { id: 'total', accessorFn: (r) => r.total, header: 'Total Order Amount', cell: ({ row }) => amount(row.original.total) },
      { id: 'collected', accessorFn: (r) => r.collected, header: 'Collection Amount', cell: ({ row }) => amount(row.original.collected) },
      { id: 'status', accessorFn: (r) => r.status, header: 'Order Status', cell: ({ row }) => <OrderStatusBadge status={row.original.status} /> },
    ],
    [money],
  );
  const skuColumns = useMemo<ColumnDef<OrderSkuRowDTO>[]>(
    () => [
      { id: 'orderedAt', accessorFn: (r) => r.orderedAt, header: 'Date', cell: ({ row }) => date(row.original.orderedAt) },
      { id: 'invoiceNumber', accessorFn: (r) => r.invoiceNumber, header: 'Order Invoice Number', cell: ({ row }) => <span className="whitespace-nowrap font-medium">{row.original.invoiceNumber}</span> },
      { id: 'employee', header: 'Employee Name', enableSorting: false, minSize: 180, cell: ({ row }) => <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> },
      { id: 'client', header: 'Client Name', enableSorting: false, minSize: 160, cell: ({ row }) => row.original.client.name },
      { id: 'product', accessorFn: (r) => r.name, header: 'SKU Name', minSize: 180, cell: ({ row }) => row.original.name },
      { id: 'code', accessorFn: (r) => r.code, header: 'SKU ID', cell: ({ row }) => <span className="whitespace-nowrap">{row.original.code}</span> },
      { id: 'quantity', accessorFn: (r) => r.quantity, header: 'Quantity', cell: ({ row }) => <span className="tabular-nums">{row.original.quantity}</span> },
      { id: 'listPrice', header: 'List Price', enableSorting: false, cell: ({ row }) => amount(row.original.listPrice) },
      { id: 'sellingPrice', header: 'Selling Price', enableSorting: false, cell: ({ row }) => amount(row.original.sellingPrice) },
      { id: 'discount', header: 'Discount', enableSorting: false, cell: ({ row }) => amount(row.original.discount) },
      { id: 'tax', header: 'Tax', enableSorting: false, cell: ({ row }) => amount(row.original.tax) },
      { id: 'amount', accessorFn: (r) => r.amount, header: 'Amount', cell: ({ row }) => amount(row.original.amount) },
      { id: 'status', header: 'Order Status', enableSorting: false, cell: ({ row }) => <OrderStatusBadge status={row.original.status} /> },
    ],
    [money],
  );

  const filtered = !!ls.search || nFilters > 0;
  const totals = q.data?.totals;
  const common = {
    loading: q.isPending,
    refreshing: q.isPlaceholderData,
    error: q.error,
    onRetry: () => void q.refetch(),
    pagination: { page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize },
    sorting: ls.sorting,
    onSortingChange: ls.setSorting,
    columnToggle: true,
    emptyTitle: filtered ? 'No orders match' : 'No orders in this period',
    emptyDescription: filtered ? 'Try another search or clear the filters.' : 'Orders placed from the mobile app appear here. Choose another date range to look further back.',
    emptyAction: filtered ? (
      <Button variant="outline" size="sm" onClick={ls.clearAll}>
        Clear search and filters
      </Button>
    ) : undefined,
  };

  return (
    <>
      <Toolbar title="Orders" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here..." label="Search orders by invoice number, client, employee or team" className="w-full sm:w-56" />
        <SegmentedControl<View>
          ariaLabel="View"
          value={view}
          onChange={(v) => ls.setFilters({ view: v === 'sku' ? ['sku'] : [] })}
          options={[
            { value: 'orders', label: 'Orders', icon: List },
            { value: 'sku', label: 'SKU Details', icon: Package },
          ]}
        />
        <RangeControl from={range.from} to={range.to} today={range.today} maxDays={MAX_DAYS} onChange={range.setRange} />
        <IconButton label={nFilters ? `Filter orders (${nFilters} active)` : 'Filter orders'} icon={<Filter />} active={nFilters > 0} badge={nFilters || undefined} onClick={() => setFiltersOpen(true)} />
        <Can permission="orders:export">
          <IconButton label={view === 'orders' ? 'Download orders as CSV' : 'Download SKU details as CSV'} icon={<Download />} onClick={() => void exportCsv()} disabled={exporting} />
        </Can>
        <IconButton label="Refresh orders" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        {config.data?.deviceSimulator && can('orders:create') && (
          <Button variant="outline" leftIcon={<Smartphone />} onClick={() => setSimulating(true)}>
            Simulate order
          </Button>
        )}
      </Toolbar>

      {view === 'orders' ? (
        <DataTable caption="Orders" columns={orderColumns} data={orders.data?.data ?? []} getRowId={(r) => r.id} onRowClick={(r) => setOpenId(r.id)} {...common} />
      ) : (
        <DataTable caption="SKU details" columns={skuColumns} data={skus.data?.data ?? []} getRowId={(r) => r.id} onRowClick={(r) => setOpenId(r.orderId)} {...common} />
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-10 gap-y-1 rounded-card border border-line bg-white px-4 py-2">
        <p className="mr-auto text-xs text-ink-muted">Totals cover every order matching the filters, except rejected and cancelled ones.</p>
        <div className="flex flex-wrap gap-x-10 gap-y-1 text-lg" aria-live="polite">
          <p>
            <span className="text-ink-muted">Total Quantity</span> <span className="font-semibold tabular-nums">{totals ? totals.quantity : '—'}</span>
          </p>
          <p>
            <span className="text-ink-muted">Total Value</span> <span className="font-semibold tabular-nums">{totals ? money(totals.value) : '—'}</span>
          </p>
        </div>
      </div>

      <FilterDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filter orders"
        value={filterValue}
        onApply={(v) => ls.setFilters({ status: (v.status as string[]) ?? [], teamId: (v.teamId as string[]) ?? [], employeeId: (v.employeeId as string[]) ?? [] })}
        fields={[
          { key: 'status', label: 'Order Status', type: 'multi', options: ORDER_STATUSES.map((s) => ({ value: s, label: ORDER_STATUS_LABELS[s] })) },
          { key: 'teamId', label: 'Team', type: 'multi', options: (options.data?.teams ?? []).map((t) => ({ value: t.id, label: t.name })) },
          { key: 'employeeId', label: 'Employee', type: 'multi', options: (options.data?.employees ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})` })) },
        ]}
      />
      <OrderDrawer id={openId} onClose={() => setOpenId(null)} />
      <SimulateOrderModal open={simulating} onClose={() => setSimulating(false)} onPlaced={(o) => setOpenId(o.id)} />
    </>
  );
}
