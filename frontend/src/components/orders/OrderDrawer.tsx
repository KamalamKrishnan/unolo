import { useEffect, useState, type ReactNode } from 'react';
import { Ban, Check, Printer, Receipt, Smartphone, X } from 'lucide-react';
import type { OrderDetailDTO } from '@fieldops/shared';
import { Button, Drawer, ErrorState, Modal, Select, SkeletonText, TextareaField, useToast } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { useCancelOrder, useDecideOrder, useOrder, useOrderOptions, useReceiptTemplate, useSimulateOrder } from '@/services/orders';
import { OrderStatusBadge, pct, ReceiptView, stamp, useMoney } from './index';

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-1.5 text-sm">
    <dt className="text-ink-muted">{label}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </div>
);

/** Reject (reason required) or cancel (reason optional). */
function ReasonModal({ order, action, onClose }: { order: OrderDetailDTO; action: 'reject' | 'cancel' | null; onClose: () => void }) {
  const toast = useToast();
  const decide = useDecideOrder();
  const cancel = useCancelOrder();
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!action) return;
    setRemarks('');
    setError(null);
  }, [action]);
  const busy = decide.isPending || cancel.isPending;
  const submit = async () => {
    setError(null);
    try {
      if (action === 'reject') await decide.mutateAsync({ id: order.id, input: { decision: 'reject', remarks } });
      else await cancel.mutateAsync({ id: order.id, remarks: remarks || undefined });
      toast.success(action === 'reject' ? 'Order rejected' : 'Order cancelled', order.invoiceNumber);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? (e.fields?.remarks ?? e.message) : 'Something went wrong. Please try again.');
    }
  };
  return (
    <Modal
      open={!!action}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={action === 'reject' ? `Reject ${order.invoiceNumber}?` : `Cancel ${order.invoiceNumber}?`}
      description={action === 'reject' ? 'The employee sees the reason in the app.' : 'Cancelled orders stay in the list but no longer count in totals.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button variant="danger" onClick={() => void submit()} loading={busy}>
            {action === 'reject' ? 'Reject Order' : 'Cancel Order'}
          </Button>
        </>
      }
    >
      <TextareaField
        label={action === 'reject' ? 'Reason' : 'Reason (optional)'}
        required={action === 'reject'}
        maxLength={255}
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        error={error ?? undefined}
      />
    </Modal>
  );
}

/** Prints only the receipt (see the print styles in index.css). */
function printReceipt() {
  const html = document.documentElement;
  html.classList.add('printing-receipt');
  const done = () => {
    html.classList.remove('printing-receipt');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}

export function ReceiptModal({ order, open, onClose }: { order: OrderDetailDTO; open: boolean; onClose: () => void }) {
  const template = useReceiptTemplate();
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Receipt ${order.invoiceNumber}`}
      size="xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button leftIcon={<Printer />} onClick={printReceipt} disabled={!template.data}>
            Print
          </Button>
        </>
      }
    >
      {template.data ? <ReceiptView template={template.data} order={order} /> : template.error ? <ErrorState description={template.error.message} onRetry={() => void template.refetch()} /> : <SkeletonText lines={10} />}
    </Modal>
  );
}

export function OrderDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useOrder(id ?? undefined);
  const decide = useDecideOrder();
  const toast = useToast();
  const money = useMoney();
  const [reason, setReason] = useState<'reject' | 'cancel' | null>(null);
  const [receipt, setReceipt] = useState(false);
  const o = q.data;

  const approve = async () => {
    if (!o) return;
    try {
      await decide.mutateAsync({ id: o.id, input: { decision: 'approve' } });
      toast.success('Order approved', o.invoiceNumber);
    } catch (e) {
      toast.error('Could not approve the order', e instanceof ApiError ? e.message : undefined);
    }
  };

  return (
    <>
      <Drawer
        open={!!id}
        onOpenChange={(open) => !open && onClose()}
        title={o ? o.invoiceNumber : 'Order'}
        description={o ? `${o.client.name} · ${stamp(o.orderedAt)}` : undefined}
        width={620}
        footer={
          o && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" leftIcon={<Receipt />} onClick={() => setReceipt(true)}>
                View Receipt
              </Button>
              {o.canCancel && (
                <Button variant="outline" leftIcon={<Ban />} onClick={() => setReason('cancel')}>
                  Cancel Order
                </Button>
              )}
              {o.canDecide && (
                <>
                  <Button variant="outline" leftIcon={<X />} onClick={() => setReason('reject')}>
                    Reject
                  </Button>
                  <Button leftIcon={<Check />} onClick={() => void approve()} loading={decide.isPending}>
                    Approve
                  </Button>
                </>
              )}
            </div>
          )
        }
      >
        <div className="px-5 py-4">
          {q.isPending ? (
            <SkeletonText lines={10} />
          ) : q.error || !o ? (
            <ErrorState description={q.error?.message} onRetry={() => void q.refetch()} />
          ) : (
            <div className="flex flex-col gap-5">
              <dl className="divide-y divide-line-subtle">
                <Row label="Status">
                  <OrderStatusBadge status={o.status} />
                  {o.decidedBy && (
                    <span className="block text-xs text-ink-muted">
                      by {o.decidedBy}
                      {o.decidedAt ? `, ${stamp(o.decidedAt)}` : ''}
                    </span>
                  )}
                </Row>
                {o.remarks && <Row label="Remarks">{o.remarks}</Row>}
                <Row label="Employee">
                  {o.employee.name} ({o.employee.code})
                </Row>
                <Row label="Team">{o.team?.name ?? '—'}</Row>
                <Row label="Client">
                  {o.client.name}
                  {o.clientDetails.address && <span className="block text-xs text-ink-muted">{o.clientDetails.address}</span>}
                </Row>
                <Row label="Task">{o.task?.name ?? '—'}</Row>
                <Row label="Notes">{o.notes ?? '—'}</Row>
              </dl>

              <section aria-label="Products">
                <h3 className="mb-2 text-sm font-medium">
                  Products ({o.skuCount}) · {o.quantity} units
                </h3>
                <ul className="flex flex-col divide-y divide-line-subtle rounded-lg border border-line">
                  {o.items.map((i) => (
                    <li key={i.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">{i.name}</p>
                        <p className="text-xs text-ink-muted">
                          {i.code} · {i.quantity} × {money(i.sellingPrice)}
                          {i.discountPct !== '0.00' ? ` (list ${money(i.listPrice)}, ${pct(i.discountPct)} off)` : ''}
                          {i.taxPct !== '0.00' ? ` · tax ${pct(i.taxPct)}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 tabular-nums">{money(i.amount)}</span>
                    </li>
                  ))}
                </ul>
                <dl className="ml-auto mt-3 grid max-w-xs grid-cols-2 gap-y-1 text-sm">
                  <dt className="text-ink-muted">Discount</dt>
                  <dd className="text-right tabular-nums">{money(o.discount)}</dd>
                  <dt className="text-ink-muted">Sub Total</dt>
                  <dd className="text-right tabular-nums">{money(o.subtotal)}</dd>
                  <dt className="text-ink-muted">Tax</dt>
                  <dd className="text-right tabular-nums">{money(o.tax)}</dd>
                  <dt className="font-semibold">Total</dt>
                  <dd className="text-right font-semibold tabular-nums">{money(o.total)}</dd>
                </dl>
              </section>

              <section aria-label="Collections">
                <h3 className="mb-2 text-sm font-medium">Collections</h3>
                {o.payments.length ? (
                  <ul className="flex flex-col gap-1 text-sm">
                    {o.payments.map((p) => (
                      <li key={p.id} className="flex justify-between gap-3">
                        <span>
                          {stamp(p.paidAt)}
                          {p.mode ? ` · ${p.mode}` : ''}
                          {p.reference ? ` · ${p.reference}` : ''}
                        </span>
                        <span className="tabular-nums">{money(p.amount)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-ink-muted">No collections recorded.</p>
                )}
                <dl className="ml-auto mt-2 grid max-w-xs grid-cols-2 gap-y-1 text-sm">
                  <dt className="text-ink-muted">Collected</dt>
                  <dd className="text-right tabular-nums">{money(o.collected)}</dd>
                  <dt className="font-semibold">Balance Due</dt>
                  <dd className="text-right font-semibold tabular-nums">{money(o.balance)}</dd>
                </dl>
              </section>
            </div>
          )}
        </div>
      </Drawer>
      {o && <ReasonModal order={o} action={reason} onClose={() => setReason(null)} />}
      {o && <ReceiptModal order={o} open={receipt} onClose={() => setReceipt(false)} />}
    </>
  );
}

/** Development stand-in for the mobile app: places an order for an employee with a random visible client and products. */
export function SimulateOrderModal({ open, onClose, onPlaced }: { open: boolean; onClose: () => void; onPlaced: (o: OrderDetailDTO) => void }) {
  const { scope } = usePermissions();
  const all = scope === 'all';
  const options = useOrderOptions();
  const simulate = useSimulateOrder();
  const toast = useToast();
  const [employeeId, setEmployeeId] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setEmployeeId('');
    setError(null);
  }, [open]);
  const submit = async () => {
    setError(null);
    if (all && !employeeId) return setError('Choose an employee');
    try {
      const o = await simulate.mutateAsync({ employeeId: all ? employeeId : null });
      toast.success('Order placed', `${o.invoiceNumber} · ${o.client.name}`);
      onPlaced(o);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? (e.fields?.employeeId ?? e.message) : 'Something went wrong. Please try again.');
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !simulate.isPending && onClose()}
      title="Simulate order (device simulator)"
      description="Places an order as the mobile app would: a client the employee can see, a few products, discounts within their limits, and sometimes a collection, following the team’s order settings. Available in development only."
      icon={<Smartphone />}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={simulate.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={simulate.isPending}>
            Place Order
          </Button>
        </>
      }
    >
      {all ? (
        <Select
          label="Employee"
          value={employeeId}
          onValueChange={setEmployeeId}
          placeholder="Select an employee"
          options={(options.data?.employees ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})` }))}
          error={error ?? undefined}
        />
      ) : (
        <>
          <p className="text-sm">The order is placed as you.</p>
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger-ink">
              {error}
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
