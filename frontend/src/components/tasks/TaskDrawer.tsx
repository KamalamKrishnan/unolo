import { useEffect, useState, type ReactNode } from 'react';
import { CheckCircle2, Pencil, Play, Smartphone, Trash2 } from 'lucide-react';
import { TASK_ASSIGNEE_LABELS, TASK_SOURCE_LABELS, type TaskDetailDTO } from '@fieldops/shared';
import { Button, Drawer, ErrorState, Modal, SkeletonText, useToast } from '@/components/ui';
import { MapView, type MapMarker } from '@/components/map';
import { addDaysKey, keyLabel } from '@/components/attendance';
import { OrderStatusBadge, useMoney } from '@/components/orders';
import { useTaskOrders } from '@/services/orders';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { useSimulateTask, useTask, useTaskConfig } from '@/services/tasks';
import { draftToValues, minutesLabel, scheduleLabel, TaskStatusBadge, TaskValuesForm, TaskValuesView, time12 } from './index';

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-1.5 text-sm">
    <dt className="text-ink-muted">{label}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </div>
);
const moment = (m: { date: string; time: string } | null) => (m ? `${keyLabel(m.date)}, ${time12(m.time)}` : '—');

/** Orders placed from this task in the field app (within 30 days of the task). */
function TaskOrders({ task }: { task: TaskDetailDTO }) {
  const money = useMoney();
  const q = useTaskOrders(task.id, { from: task.date, to: addDaysKey(task.date, 30) }, true);
  const orders = q.data?.data ?? [];
  if (q.isPending || q.error || !orders.length) return null;
  return (
    <section aria-label="Orders from this task">
      <h3 className="mb-2 text-sm font-medium">Orders ({orders.length})</h3>
      <ul className="flex flex-col divide-y divide-line-subtle rounded-lg border border-line">
        {orders.map((o) => (
          <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="font-medium">{o.invoiceNumber}</span>
              <span className="block truncate text-xs text-ink-muted">
                {o.client.name} · {o.skuCount} SKU{o.skuCount === 1 ? '' : 's'}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="tabular-nums">{money(o.total)}</span>
              <OrderStatusBadge status={o.status} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Development stand-in for the mobile app: fills the task's form and completes it. */
function CompleteModal({ task, open, onClose }: { task: TaskDetailDTO; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const simulate = useSimulateTask();
  const [draft, setDraft] = useState<Record<string, string | string[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setDraft({});
    setErrors({});
    setError(null);
  }, [open]);

  const submit = async () => {
    setError(null);
    try {
      await simulate.mutateAsync({
        id: task.id,
        input: {
          action: 'complete',
          values: draftToValues(task.sections, draft),
        },
      });
      toast.success('Task completed');
      onClose();
    } catch (e) {
      const fields = e instanceof ApiError ? (e.fields ?? {}) : {};
      setErrors(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.replace(/^values\./, ''), v])));
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Complete task (device simulator)"
      description="Submits the task’s form now, as the mobile app would. Available in development only."
      icon={<Smartphone />}
      size="lg"
      dismissible={!simulate.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={simulate.isPending}>
            Complete Task
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {error}
          </p>
        )}
        {task.sections.length ? (
          <TaskValuesForm sections={task.sections} draft={draft} onChange={setDraft} errors={errors} />
        ) : (
          <p className="text-sm text-ink-muted">This is a default task with no form.</p>
        )}
      </div>
    </Modal>
  );
}

export function TaskDrawer({ id, onClose, onEdit, onDelete }: { id: string | null; onClose: () => void; onEdit: (t: TaskDetailDTO) => void; onDelete: (t: TaskDetailDTO) => void }) {
  const q = useTask(id ?? undefined);
  const { can } = usePermissions();
  const config = useTaskConfig();
  const simulate = useSimulateTask();
  const toast = useToast();
  const [completing, setCompleting] = useState(false);
  const t = q.data;
  const sim = !!config.data?.deviceSimulator && can('tasks:create');

  const start = async () => {
    if (!t) return;
    try {
      await simulate.mutateAsync({ id: t.id, input: { action: 'start' } });
      toast.success('Task started');
    } catch (e) {
      toast.error('Could not start the task', e instanceof ApiError ? e.message : undefined);
    }
  };

  const markers: MapMarker[] =
    t?.lat != null && t.lng != null
      ? [
          {
            id: 'task',
            position: [t.lat, t.lng],
            label: t.address ?? 'Task location',
            tone: 'info',
          },
        ]
      : [];

  return (
    <>
      <Drawer
        open={!!id}
        onOpenChange={(o) => !o && onClose()}
        title={t ? (t.template?.name ?? 'Default task') : 'Task'}
        description={t ? scheduleLabel(t) : undefined}
        width={520}
        footer={
          t && (
            <div className="flex flex-wrap justify-end gap-2">
              {sim && t.status !== 'completed' && t.status !== 'in_progress' && (
                <Button variant="outline" leftIcon={<Play />} onClick={() => void start()} loading={simulate.isPending}>
                  Simulate start
                </Button>
              )}
              {sim && t.status === 'in_progress' && (
                <Button variant="outline" leftIcon={<CheckCircle2 />} onClick={() => setCompleting(true)}>
                  Simulate completion
                </Button>
              )}
              {can('tasks:delete') && (
                <Button variant="outline" leftIcon={<Trash2 />} onClick={() => onDelete(t)}>
                  Delete
                </Button>
              )}
              {can('tasks:edit') && t.editable && (
                <Button leftIcon={<Pencil />} onClick={() => onEdit(t)}>
                  Edit
                </Button>
              )}
            </div>
          )
        }
      >
        <div className="px-5 py-4">
          {q.isPending ? (
            <SkeletonText lines={8} />
          ) : q.error || !t ? (
            <ErrorState description={q.error?.message} onRetry={() => void q.refetch()} />
          ) : (
            <div className="flex flex-col gap-5">
              <dl className="divide-y divide-line-subtle">
                <Row label="Status">
                  <TaskStatusBadge status={t.status} />
                </Row>
                <Row label="Assigned to">
                  {t.employee ? `${t.employee.name} (${t.employee.code})` : t.team ? `${t.team.name} team (open to anyone in the team)` : '—'}
                  <span className="block text-xs text-ink-muted">{TASK_ASSIGNEE_LABELS[t.assigneeType]}</span>
                </Row>
                {t.employee && <Row label="Team">{t.team?.name ?? '—'}</Row>}
                <Row label="Started">{moment(t.startedAt)}</Row>
                <Row label="Completed">{moment(t.completedAt)}</Row>
                <Row label="Start delayed by">{minutesLabel(t.startDelayMinutes)}</Row>
                <Row label="Duration">{minutesLabel(t.durationMinutes)}</Row>
                <Row label="Client">{t.client?.name ?? '—'}</Row>
                <Row label="Address">{t.address ?? '—'}</Row>
                <Row label="Internal Task ID">{t.internalId ?? '—'}</Row>
                <Row label="Notes">{t.notes ?? '—'}</Row>
                <Row label="Assignment source">{TASK_SOURCE_LABELS[t.source]}</Row>
                <Row label="Created">
                  {t.createdBy ?? '—'}
                  <span className="block text-xs text-ink-muted">{new Date(t.createdAt).toLocaleString()}</span>
                </Row>
              </dl>
              {markers.length > 0 && <MapView ariaLabel={`Task location: ${t.address ?? `${t.lat}, ${t.lng}`}`} markers={markers} zoom={15} height={200} className="border border-line" />}
              {can('orders:view') && <TaskOrders task={t} />}
              {t.sections.length > 0 && (
                <div>
                  <h3 className="mb-2 text-sm font-medium">
                    Form
                    {t.status === 'completed' ? '' : ' (filled in when the task is completed)'}
                  </h3>
                  <TaskValuesView sections={t.sections} values={t.values} files={t.files} />
                </div>
              )}
            </div>
          )}
        </div>
      </Drawer>
      {t && <CompleteModal task={t} open={completing} onClose={() => setCompleting(false)} />}
    </>
  );
}
