import { useEffect, useState } from 'react';
import { Check, Undo2, X } from 'lucide-react';
import type { LeaveDecision, RequestStatus } from '@fieldops/shared';
import { Badge, Button, ConfirmDialog, IconButton, Modal, SegmentedControl, TextareaField, Tooltip, useToast, type BadgeTone } from '@/components/ui';
import { keyLabel } from '@/components/attendance';
import { ApiError } from '@/services/api';

export type StatusFilter = RequestStatus | 'all';

const STATUS_TONE: Record<RequestStatus, BadgeTone> = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral' };
const STATUS_LABEL: Record<RequestStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

export const RequestStatusBadge = ({ status }: { status: RequestStatus }) => (
  <Badge tone={STATUS_TONE[status]} dot>
    {STATUS_LABEL[status]}
  </Badge>
);

export function StatusTabs({ value, onChange }: { value: StatusFilter; onChange: (v: StatusFilter) => void }) {
  return (
    <SegmentedControl<StatusFilter>
      ariaLabel="Request status"
      size="sm"
      value={value}
      onChange={onChange}
      options={[
        { value: 'pending', label: 'Pending' },
        { value: 'approved', label: 'Approved' },
        { value: 'rejected', label: 'Rejected' },
        { value: 'cancelled', label: 'Cancelled' },
        { value: 'all', label: 'All' },
      ]}
    />
  );
}

/** "12 Mar 2026" or "12 Mar 2026 – 14 Mar 2026". */
export const dateSpanLabel = (from: string, to: string) => (from === to ? keyLabel(from) : `${keyLabel(from)} – ${keyLabel(to)}`);
/** "1 day", "0.5 day", "3 days". */
export const daysLabel = (n: number) => `${n} ${n > 1 ? 'days' : 'day'}`;

/** Who must act next, or who decided. */
export const pendingWithLabel = (r: { status: RequestStatus; pendingWith: string | null; decidedBy: string | null }) =>
  r.status === 'pending' ? (r.pendingWith ?? '—') : r.decidedBy ? `${STATUS_LABEL[r.status]} by ${r.decidedBy}` : '—';

/** A request the reject modal / action cell can act on. */
export interface DecidableRow {
  id: string;
  employee: { name: string };
  canDecide: boolean;
  canCancel: boolean;
}

type Decide = { mutateAsync: (v: { id: string; decision: LeaveDecision }) => Promise<unknown>; isPending: boolean };

export function RejectModal<T extends DecidableRow>({ request, describe, decide, onClose }: { request: T | null; describe: (r: T) => string; decide: Decide; onClose: () => void }) {
  const toast = useToast();
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setRemarks('');
    setError(null);
  }, [request]);
  const submit = async () => {
    if (remarks.trim().length < 3) {
      setError('Give a reason for rejecting (at least 3 characters)');
      return;
    }
    try {
      await decide.mutateAsync({ id: request!.id, decision: { decision: 'reject', remarks: remarks.trim() } });
      toast.success('Request rejected');
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };
  return (
    <Modal
      open={!!request}
      onOpenChange={(o) => !o && onClose()}
      title="Reject request?"
      description={request ? describe(request) : undefined}
      dismissible={!decide.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void submit()} loading={decide.isPending}>
            Reject
          </Button>
        </>
      }
    >
      <TextareaField label="Remarks" required rows={3} maxLength={255} showCount value={remarks} onChange={(e) => setRemarks(e.target.value)} error={error ?? undefined} autoFocus />
    </Modal>
  );
}

/** Approve / reject / cancel buttons for one row. `what` names the request in accessible labels. */
export function DecisionActions<T extends DecidableRow>({ row, what, onApprove, onReject, onCancel, busy }: { row: T; what: string; onApprove: (r: T) => void; onReject: (r: T) => void; onCancel: (r: T) => void; busy: boolean }) {
  if (!row.canDecide && !row.canCancel) return null;
  return (
    <div className="flex items-center gap-1">
      {row.canDecide && (
        <>
          <Tooltip content="Approve">
            <IconButton label={`Approve ${what}`} icon={<Check className="text-success-ink" />} size="sm" onClick={() => onApprove(row)} disabled={busy} />
          </Tooltip>
          <Tooltip content="Reject">
            <IconButton label={`Reject ${what}`} icon={<X className="text-danger-ink" />} size="sm" onClick={() => onReject(row)} />
          </Tooltip>
        </>
      )}
      {row.canCancel && (
        <Tooltip content="Cancel request">
          <IconButton label={`Cancel ${what}`} icon={<Undo2 />} size="sm" onClick={() => onCancel(row)} />
        </Tooltip>
      )}
    </div>
  );
}

export function CancelRequestDialog<T extends DecidableRow>({ request, describe, cancel, onClose }: { request: T | null; describe: (r: T) => string; cancel: { mutateAsync: (id: string) => Promise<unknown> }; onClose: () => void }) {
  const toast = useToast();
  return (
    <ConfirmDialog
      open={!!request}
      onOpenChange={(o) => !o && onClose()}
      title="Cancel this request?"
      message={request ? `${describe(request)} will be withdrawn.` : ''}
      confirmLabel="Cancel request"
      cancelLabel="Keep"
      tone="warning"
      onConfirm={async () => {
        try {
          await cancel.mutateAsync(request!.id);
          toast.success('Request cancelled');
        } catch (e) {
          toast.error('Could not cancel', e instanceof ApiError ? e.message : undefined);
        }
      }}
    />
  );
}

/** Approves a request with a toast either way. A two-step flow may leave it pending with the next approver. */
export function useApprove(decide: Decide) {
  const toast = useToast();
  return async (r: DecidableRow, done: string) => {
    try {
      const res = (await decide.mutateAsync({ id: r.id, decision: { decision: 'approve' } })) as { status: RequestStatus; pendingWith: string | null };
      if (res.status === 'pending') toast.success('Approved at your step', `Now pending with ${res.pendingWith ?? 'the next approver'}.`);
      else toast.success('Request approved', done);
    } catch (e) {
      toast.error('Could not approve', e instanceof ApiError ? e.message : undefined);
    }
  };
}
