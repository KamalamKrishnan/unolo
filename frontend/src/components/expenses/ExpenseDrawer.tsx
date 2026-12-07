import { useEffect, useState, type ReactNode } from 'react';
import { Banknote, Check, Smartphone, X } from 'lucide-react';
import { EXPENSE_ACTION_LABELS, PENDING_WITH_ADMIN, type ExpenseDetailDTO } from '@fieldops/shared';
import { Button, DatePicker, Drawer, ErrorState, Modal, Select, SkeletonText, TextareaField, TextField, useToast } from '@/components/ui';
import { dateToKey, keyToDate, useCompanyToday } from '@/components/attendance';
import { stamp, useMoney } from '@/components/orders';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { useDecideExpense, useExpense, useExpenseOptions, usePayExpense, useSimulateExpense } from '@/services/expenses';
import { dayLabel, ExpenseStatusBadge, km, OverdueBadge, ReceiptList } from './index';

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-1.5 text-sm">
    <dt className="text-ink-muted">{label}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </div>
);

const errorOf = (e: unknown) => (e instanceof ApiError ? e : null);

/* ------------------------------------------------------------------ */
/* Approve (full or partial)                                           */
/* ------------------------------------------------------------------ */

function ApproveModal({ claim, open, onClose }: { claim: ExpenseDetailDTO; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const money = useMoney();
  const { scope } = usePermissions();
  const decide = useDecideExpense();
  const [amount, setAmount] = useState('');
  const [comment, setComment] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setAmount(claim.maxApprovable);
    setComment('');
    setErrors({});
  }, [open, claim.maxApprovable]);
  const partial = amount !== '' && Number(amount) < Number(claim.maxApprovable);
  const submit = async () => {
    setErrors({});
    try {
      const r = await decide.mutateAsync({ id: claim.id, input: { decision: 'approve', amount, comment: comment || null } });
      toast.success(r.status === 'approved' ? 'Claim approved' : 'Approved and sent to an admin', `${claim.employee.name} · ${money(r.lastApproved)}`);
      onClose();
    } catch (e) {
      const err = errorOf(e);
      setErrors(err?.fields ?? { form: err?.message ?? 'Something went wrong. Please try again.' });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !decide.isPending && onClose()}
      title="Approve claim"
      description={scope === 'all' ? 'Your approval is final. The claim then waits for payment.' : 'After your approval the claim goes to an admin for the final decision.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={decide.isPending}>
            Back
          </Button>
          <Button onClick={() => void submit()} loading={decide.isPending}>
            Approve
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {errors.form && (
          <p role="alert" className="text-sm text-danger-ink">
            {errors.form}
          </p>
        )}
        <TextField
          label="Approved amount"
          required
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
          hint={`At most ${money(claim.maxApprovable)}${claim.lastApproved && claim.lastApproved !== claim.claimed ? ' (the previous approval)' : ' (the claimed amount)'}.`}
          error={errors.amount}
        />
        <TextareaField label={partial ? 'Comment' : 'Comment (optional)'} required={partial} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} hint={partial ? 'Explain why less than requested is approved. The employee sees this.' : undefined} error={errors.comment} />
      </div>
    </Modal>
  );
}

function RejectModal({ claim, open, onClose }: { claim: ExpenseDetailDTO; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const decide = useDecideExpense();
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setComment('');
    setError(null);
  }, [open]);
  const submit = async () => {
    setError(null);
    try {
      await decide.mutateAsync({ id: claim.id, input: { decision: 'reject', comment } });
      toast.success('Claim rejected', claim.employee.name);
      onClose();
    } catch (e) {
      const err = errorOf(e);
      setError(err?.fields?.comment ?? err?.message ?? 'Something went wrong. Please try again.');
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !decide.isPending && onClose()}
      title="Reject claim?"
      description="The employee sees the reason in the app. Rejected claims no longer count towards totals or limits."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={decide.isPending}>
            Back
          </Button>
          <Button variant="danger" onClick={() => void submit()} loading={decide.isPending}>
            Reject Claim
          </Button>
        </>
      }
    >
      <TextareaField label="Reason" required maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} error={error ?? undefined} />
    </Modal>
  );
}

function PayModal({ claim, open, onClose }: { claim: ExpenseDetailDTO; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const money = useMoney();
  const today = useCompanyToday();
  const pay = usePayExpense();
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setPaidOn(today);
    setReference('');
    setErrors({});
  }, [open, today]);
  const submit = async () => {
    setErrors({});
    if (!paidOn) return setErrors({ paidOn: 'Choose the payment date' });
    try {
      await pay.mutateAsync({ id: claim.id, input: { paidOn, reference: reference || null } });
      toast.success('Marked as paid', `${claim.employee.name} · ${money(claim.approved)}`);
      onClose();
    } catch (e) {
      const err = errorOf(e);
      setErrors(err?.fields ?? { form: err?.message ?? 'Something went wrong. Please try again.' });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !pay.isPending && onClose()}
      title="Mark as paid"
      description={`Records that ${money(claim.approved)} was reimbursed to ${claim.employee.name}. No money is moved by this app.`}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={pay.isPending}>
            Back
          </Button>
          <Button onClick={() => void submit()} loading={pay.isPending}>
            Mark as Paid
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {errors.form && (
          <p role="alert" className="text-sm text-danger-ink">
            {errors.form}
          </p>
        )}
        <DatePicker label="Payment date" required value={paidOn ? keyToDate(paidOn) : undefined} onChange={(d) => setPaidOn(d ? dateToKey(d) : '')} maxDate={keyToDate(today)} error={errors.paidOn} />
        <TextField label="Payment reference (optional)" maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} hint="For example a bank transfer or voucher number." error={errors.reference} />
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Drawer                                                              */
/* ------------------------------------------------------------------ */

export function ExpenseDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useExpense(id ?? undefined);
  const money = useMoney();
  const [modal, setModal] = useState<'approve' | 'reject' | 'pay' | null>(null);
  const c = q.data;

  return (
    <>
      <Drawer
        open={!!id}
        onOpenChange={(open) => !open && onClose()}
        title={c ? `${c.category.name} · ${money(c.claimed)}` : 'Expense claim'}
        description={c ? `${c.employee.name} · ${dayLabel(c.expenseDate)}` : undefined}
        width={600}
        footer={
          c &&
          (c.canDecide || c.canPay) && (
            <div className="flex flex-wrap justify-end gap-2">
              {c.canDecide && (
                <>
                  <Button variant="outline" leftIcon={<X />} onClick={() => setModal('reject')}>
                    Reject
                  </Button>
                  <Button leftIcon={<Check />} onClick={() => setModal('approve')}>
                    Approve
                  </Button>
                </>
              )}
              {c.canPay && (
                <Button leftIcon={<Banknote />} onClick={() => setModal('pay')}>
                  Mark as Paid
                </Button>
              )}
            </div>
          )
        }
      >
        <div className="px-5 py-4">
          {q.isPending ? (
            <SkeletonText lines={10} />
          ) : q.error || !c ? (
            <ErrorState description={q.error?.message} onRetry={() => void q.refetch()} />
          ) : (
            <div className="flex flex-col gap-5">
              <dl className="divide-y divide-line-subtle">
                <Row label="Status">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <ExpenseStatusBadge status={c.status} />
                    {c.overdue && <OverdueBadge />}
                  </span>
                </Row>
                {c.pendingWith && <Row label="Pending With">{c.pendingWith === PENDING_WITH_ADMIN ? 'Admin (any approver)' : c.pendingWith}</Row>}
                <Row label="Employee">
                  {c.employee.name} ({c.employee.code})
                  {c.designation && <span className="block text-xs text-ink-muted">{c.designation}</span>}
                </Row>
                <Row label="Team">{c.team?.name ?? '—'}</Row>
                <Row label="Category">{c.category.name}</Row>
                <Row label="Expense Date">{dayLabel(c.expenseDate)}</Row>
                <Row label="Submitted">{stamp(c.submittedAt)}</Row>
                <Row label="Description">{c.description}</Row>
                {c.distanceKm && (
                  <Row label="Distance Travelled">
                    {km(c.distanceKm)}
                    {c.ratePerKm && <span className="block text-xs text-ink-muted">at {money(c.ratePerKm)} per km</span>}
                  </Row>
                )}
                <Row label="Claimed Amount">
                  <span className="font-medium tabular-nums">{money(c.claimed)}</span>
                </Row>
                <Row label="Last Approved Amount">
                  <span className="tabular-nums">{money(c.lastApproved)}</span>
                </Row>
                {c.approved && (
                  <Row label="Approved Amount">
                    <span className="font-medium tabular-nums">{money(c.approved)}</span>
                  </Row>
                )}
                <Row label="Comment">{c.comment ?? '—'}</Row>
                {c.status === 'paid' && (
                  <Row label="Paid">
                    {c.paidOn ? dayLabel(c.paidOn) : '—'}
                    {c.paidReference && <span className="block text-xs text-ink-muted">Reference {c.paidReference}</span>}
                    {c.paidBy && <span className="block text-xs text-ink-muted">by {c.paidBy}</span>}
                  </Row>
                )}
              </dl>

              <section aria-label="Receipts">
                <h3 className="mb-2 text-sm font-medium">Receipts ({c.attachments.length})</h3>
                <ReceiptList attachments={c.attachments} />
              </section>

              <section aria-label="History">
                <h3 className="mb-2 text-sm font-medium">History</h3>
                <ol className="flex flex-col gap-3 border-l border-line pl-4">
                  {c.history.map((h) => (
                    <li key={h.id} className="relative text-sm">
                      <span aria-hidden className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-primary" />
                      <p>
                        <span className="font-medium">{EXPENSE_ACTION_LABELS[h.action]}</span>
                        {h.amount && h.action !== 'withdraw' && <span className="tabular-nums"> · {money(h.amount)}</span>}
                        {h.actor && <span className="text-ink-muted"> by {h.actor}</span>}
                      </p>
                      <p className="text-xs text-ink-muted">{stamp(h.at)}</p>
                      {h.comment && <p className="mt-0.5 text-ink-table">“{h.comment}”</p>}
                    </li>
                  ))}
                </ol>
              </section>
            </div>
          )}
        </div>
      </Drawer>
      {c && <ApproveModal claim={c} open={modal === 'approve'} onClose={() => setModal(null)} />}
      {c && <RejectModal claim={c} open={modal === 'reject'} onClose={() => setModal(null)} />}
      {c && <PayModal claim={c} open={modal === 'pay'} onClose={() => setModal(null)} />}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Development simulator                                               */
/* ------------------------------------------------------------------ */

/** Development stand-in for the mobile app: submits a claim for an employee within the category limits. */
export function SimulateExpenseModal({ open, onClose, onSubmitted }: { open: boolean; onClose: () => void; onSubmitted: (c: ExpenseDetailDTO) => void }) {
  const { scope } = usePermissions();
  const all = scope === 'all';
  const options = useExpenseOptions();
  const simulate = useSimulateExpense();
  const toast = useToast();
  const money = useMoney();
  const [employeeId, setEmployeeId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setEmployeeId('');
    setCategoryId('');
    setError(null);
  }, [open]);
  const submit = async () => {
    setError(null);
    if (all && !employeeId) return setError('Choose an employee');
    try {
      const c = await simulate.mutateAsync({ employeeId: all ? employeeId : null, categoryId: categoryId || null });
      toast.success('Claim submitted', `${c.employee.name} · ${c.category.name} · ${money(c.claimed)}`);
      onSubmitted(c);
      onClose();
    } catch (e) {
      const err = errorOf(e);
      setError(err?.fields?.employeeId ?? err?.fields?.categoryId ?? err?.message ?? 'Something went wrong. Please try again.');
    }
  };
  const categories = (options.data?.categories ?? []).filter((c) => c.active);
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !simulate.isPending && onClose()}
      title="Simulate claim (device simulator)"
      description="Submits a claim as the mobile app would: an amount within the category’s per-claim and monthly limits, and a sample PDF receipt when the category requires one. Available in development only."
      icon={<Smartphone />}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={simulate.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={simulate.isPending}>
            Submit Claim
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {all ? (
          <Select label="Employee" value={employeeId} onValueChange={setEmployeeId} placeholder="Select an employee" options={(options.data?.employees ?? []).filter((e) => e.active).map((e) => ({ value: e.id, label: `${e.name} (${e.code})` }))} />
        ) : (
          <p className="text-sm">The claim is submitted as you.</p>
        )}
        <Select label="Category (optional)" value={categoryId} onValueChange={setCategoryId} placeholder="Any active category" options={categories.map((c) => ({ value: c.id, label: c.name }))} />
        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
