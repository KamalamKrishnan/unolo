import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  OrderDecision,
  OrderDetailDTO,
  OrderKpisDTO,
  OrderListDTO,
  OrderMetric,
  OrderOptionsDTO,
  OrderPeriod,
  OrderSettingsCopyInput,
  OrderSettingsInput,
  OrderSimulateInput,
  OrderSkuListDTO,
  OrderStatsDTO,
  OrderStatus,
  OrderSummaryRowDTO,
  OrderTrendDTO,
  Paginated,
  ProductDTO,
  ProductInput,
  ProductOptionsDTO,
  ReceiptTemplateDTO,
  ReceiptTemplateInput,
  TeamOrderSettingsDTO,
  TopProductDTO,
} from '@fieldops/shared';
import { api, ApiError, downloadFile } from './api';
import { toQuery } from './organization';

/** One cache root for the module: placing, approving or cancelling an order changes lists, totals and the overview at once. */
export const orderKeys = { all: ['orders'] as const, settings: ['orders-settings'] as const };
const key = (...parts: unknown[]) => ['orders', ...parts] as const;
const q = (p: object) => toQuery(p as Record<string, string | number | string[] | undefined>);

export interface ProductFilters {
  search: string;
  category: string[];
  tax: 'all' | 'yes' | 'no';
  discount: 'all' | 'yes' | 'no';
}
export type ProductListParams = ProductFilters & { page: number; pageSize: number; sort?: string };

export interface OrderFilters {
  search: string;
  from: string;
  to: string;
  status: OrderStatus[];
  teamId: string[];
  employeeId: string[];
  taskId?: string;
}
export type OrderListParams = OrderFilters & { page: number; pageSize: number; sort?: string };

/* ---------------- Queries ---------------- */
const useList = <T,>(path: string, p: object, enabled = true) =>
  useQuery({ queryKey: key(path, p), queryFn: ({ signal }) => api.get<T>(path + q(p), signal), placeholderData: keepPreviousData, enabled });

export const useProducts = (p: ProductListParams) => useList<Paginated<ProductDTO>>('/products', p);
export const useProductOptions = () => useQuery({ queryKey: key('products', 'options'), queryFn: ({ signal }) => api.get<ProductOptionsDTO>('/products/options', signal), staleTime: 30_000 });
export const useProduct = (id: string | undefined) => useQuery({ queryKey: key('products', 'detail', id), queryFn: ({ signal }) => api.get<ProductDTO>(`/products/${id}`, signal), enabled: !!id });

export const useOrders = (p: OrderListParams, enabled = true) => useList<OrderListDTO>('/orders', p, enabled);
export const useOrderSkus = (p: OrderListParams, enabled = true) => useList<OrderSkuListDTO>('/orders/sku', p, enabled);
export const useOrder = (id: string | undefined) => useQuery({ queryKey: key('detail', id), queryFn: ({ signal }) => api.get<OrderDetailDTO>(`/orders/${id}`, signal), enabled: !!id });
export const useOrderOptions = () => useQuery({ queryKey: key('options'), queryFn: ({ signal }) => api.get<OrderOptionsDTO>('/orders/options', signal), staleTime: 30_000 });
export const useOrderConfig = () => useQuery({ queryKey: key('config'), queryFn: ({ signal }) => api.get<{ deviceSimulator: boolean }>('/orders/config', signal), staleTime: Infinity });
/** Orders placed from a task (task drawer). */
export const useTaskOrders = (taskId: string | undefined, range: { from: string; to: string }, enabled: boolean) =>
  useList<OrderListDTO>('/orders', { taskId, ...range, page: 0, pageSize: 20, sort: 'orderedAt:asc' }, enabled && !!taskId);

export const useOrderKpis = () => useQuery({ queryKey: key('overview', 'kpis'), queryFn: ({ signal }) => api.get<OrderKpisDTO>('/orders/overview/kpis', signal) });
export const useOrderTrend = (p: { period: OrderPeriod; metric: OrderMetric }) => useList<OrderTrendDTO>('/orders/overview/trend', p);
export const useOrderStats = (p: { period: OrderPeriod; metric: OrderMetric }) => useList<OrderStatsDTO>('/orders/overview/stats', p);
export const useTopProducts = (p: { period: OrderPeriod; search: string }) => useList<TopProductDTO[]>('/orders/overview/top-products', p);
export const useOrderSummary = (p: { from: string; to: string; search: string; page: number; pageSize: number; sort?: string }) => useList<Paginated<OrderSummaryRowDTO>>('/orders/overview/summary', p);

export const useReceiptTemplate = () => useQuery({ queryKey: key('receipt-template'), queryFn: ({ signal }) => api.get<ReceiptTemplateDTO>('/orders/receipt-template', signal) });
export const useOrderSettings = () => useQuery({ queryKey: orderKeys.settings, queryFn: ({ signal }) => api.get<TeamOrderSettingsDTO[]>('/settings/orders', signal) });

/* ---------------- Mutations ---------------- */
function useOrderMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>, root: readonly unknown[] = orderKeys.all) {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: fn,
    // Cancel fetches in flight first: invalidating joins a query's first fetch instead of restarting it,
    // and that fetch may have read the data before this write.
    onSuccess: async () => {
      await qc.cancelQueries({ queryKey: root });
      await qc.invalidateQueries({ queryKey: root });
    },
  });
}

export const useSaveProduct = () => useOrderMutation(({ id, input }: { id?: string; input: ProductInput }) => (id ? api.put<ProductDTO>(`/products/${id}`, input) : api.post<ProductDTO>('/products', input)));
export const useDeleteProducts = () => useOrderMutation((ids: string[]) => api.post<{ deleted: number; skipped: number }>('/products/bulk/delete', { ids }));
export const useDecideOrder = () => useOrderMutation(({ id, input }: { id: string; input: OrderDecision }) => api.post<OrderDetailDTO>(`/orders/${id}/decision`, input));
export const useCancelOrder = () => useOrderMutation(({ id, remarks }: { id: string; remarks?: string }) => api.post<OrderDetailDTO>(`/orders/${id}/cancel`, { remarks }));
export const useSimulateOrder = () => useOrderMutation((input: OrderSimulateInput) => api.post<OrderDetailDTO>('/orders/simulate', input));
export const useSaveReceiptTemplate = () => useOrderMutation((input: ReceiptTemplateInput) => api.put<ReceiptTemplateDTO>('/orders/receipt-template', input));
export const useResetReceiptTemplate = () => useOrderMutation(() => api.post<ReceiptTemplateDTO>('/orders/receipt-template/reset'));
export const useSaveOrderSettings = () => useOrderMutation(({ teamId, input }: { teamId: string; input: OrderSettingsInput }) => api.put<TeamOrderSettingsDTO>(`/settings/orders/${teamId}`, input), orderKeys.settings);
export const useCopyOrderSettings = () => useOrderMutation((input: OrderSettingsCopyInput) => api.post<{ copied: number }>('/settings/orders/copy', input), orderKeys.settings);

/* ---------------- Export ---------------- */
const today = () => new Date().toISOString().slice(0, 10);
export const downloadProductsCsv = (p: ProductFilters & { sort?: string }) => downloadFile(`/products.csv${q(p)}`, `products-${today()}.csv`);
export const downloadOrdersCsv = (p: OrderFilters & { sort?: string }) => downloadFile(`/orders.csv${q(p)}`, `orders-${p.from}-to-${p.to}.csv`);
export const downloadOrderSkusCsv = (p: OrderFilters & { sort?: string }) => downloadFile(`/orders/sku.csv${q(p)}`, `order-skus-${p.from}-to-${p.to}.csv`);
export const downloadOrderSummaryCsv = (p: { from: string; to: string; search: string; sort?: string }) => downloadFile(`/orders/overview/summary.csv${q(p)}`, `orders-summary-${p.from}-to-${p.to}.csv`);
