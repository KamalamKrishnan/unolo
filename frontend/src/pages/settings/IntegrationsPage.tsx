import { useEffect, useState } from 'react';
import { Check, Copy, MoreVertical, Pencil, Plug, Plus, RefreshCw, RotateCcw, Send, Trash2 } from 'lucide-react';
import {
  APP_EVENT_LABELS,
  APP_EVENTS,
  INTEGRATION_LOG_STATUS_LABELS,
  INTEGRATION_LOG_STATUSES,
  webhookInputSchema,
  type AppEvent,
  type IntegrationLogDTO,
  type IntegrationLogStatus,
  type WebhookDTO,
} from '@fieldops/shared';
import { Badge, Button, Card, Checkbox, ConfirmDialog, DataTable, DropdownMenu, ErrorState, IconButton, Modal, MultiSelect, SearchInput, SkeletonText, Switch, Tabs, TextField, useToast, type ColumnDef } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { formatDate } from '@/lib/format';
import { ApiError } from '@/services/api';
import { useCreateWebhook, useDeleteWebhook, useIntegrationLogs, useIntegrations, useReplayLog, useRotateWebhookSecret, useTestWebhook, useUpdateWebhook, useWebhooks } from '@/services/fieldSettings';
import { SettingsCard } from './AccountModulesPages';
import { Notice } from './Notice';

const STATUS_TONE: Record<IntegrationLogStatus, 'success' | 'danger' | 'warning'> = { succeeded: 'success', failed: 'danger', pending: 'warning' };
const eventLabel = (e: string) => APP_EVENT_LABELS[e as AppEvent] ?? (e === 'webhook.test' ? 'Test delivery' : e);

/* ================= Integrations catalogue ================= */

function Catalogue() {
  const q = useIntegrations();
  if (q.error) return <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />;
  if (q.isPending) return <SkeletonText lines={4} />;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {q.data.map((i) => (
        <Card key={i.key} className="flex flex-col gap-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="flex items-center gap-2 font-medium">
              <Plug className="h-4 w-4 text-ink-muted" aria-hidden />
              {i.name}
            </h3>
            <Badge tone="neutral">Not configured</Badge>
          </div>
          <p className="text-sm text-ink-muted">{i.description}</p>
          <p className="text-xs text-ink-muted">{i.reason}</p>
          <div>
            <Button variant="outline" size="sm" disabled title="No provider is configured on this server">
              Connect
            </Button>
          </div>
        </Card>
      ))}
    </div>
  );
}

/* ================= Webhooks ================= */

function SecretModal({ secret, onClose }: { secret: string | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [secret]);
  return (
    <Modal
      open={!!secret}
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Copy the signing secret"
      description="This is the only time the full secret is shown. Use it to check the X-FieldOps-Signature header of each delivery (the header name is kept for compatibility)."
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className="flex gap-2">
        <input readOnly value={secret ?? ''} aria-label="Signing secret" onFocus={(e) => e.currentTarget.select()} className="h-9 min-w-0 flex-1 rounded-md border border-line-input bg-gray-50 px-3 font-mono text-xs" />
        <Button
          variant="outline"
          leftIcon={copied ? <Check /> : <Copy />}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(secret ?? '');
              setCopied(true);
            } catch {
              /* clipboard blocked: the secret is selectable */
            }
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p className="mt-3 text-xs text-ink-muted">
        The header looks like <code className="rounded bg-gray-100 px-1">t=1700000000,v1=&lt;hex&gt;</code>; v1 is the HMAC-SHA256 of <code className="rounded bg-gray-100 px-1">t.&lt;raw body&gt;</code> keyed by this secret.
      </p>
    </Modal>
  );
}

function WebhookModal({ hook, open, onClose, onSecret }: { hook: WebhookDTO | null; open: boolean; onClose: () => void; onSecret: (s: string) => void }) {
  const create = useCreateWebhook();
  const update = useUpdateWebhook();
  const toast = useToast();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<AppEvent[]>([]);
  const [active, setActive] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const pending = create.isPending || update.isPending;
  useEffect(() => {
    if (!open) return;
    setName(hook?.name ?? '');
    setUrl(hook?.url ?? '');
    setEvents(hook?.events ?? []);
    setActive(hook?.active ?? true);
    setErrors({});
    setFormError(null);
  }, [open, hook]);

  const submit = async () => {
    setFormError(null);
    const input = { name, url, events, active };
    const parsed = webhookInputSchema.safeParse(input);
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({});
    try {
      if (hook) {
        await update.mutateAsync({ id: hook.id, input });
        toast.success('Webhook updated', name);
        onClose();
      } else {
        const r = await create.mutateAsync(input);
        toast.success('Webhook added', name);
        onClose();
        onSecret(r.secret);
      }
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !pending && onClose()}
      size="lg"
      title={hook ? 'Edit Webhook' : 'Add Webhook'}
      description="Trackora sends a signed JSON POST to this URL when a chosen event happens. Failed deliveries are retried up to 5 times."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={pending}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {formError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <TextField label="Name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} placeholder="e.g. ERP sync" />
        <TextField label="Endpoint URL" required maxLength={500} value={url} onChange={(e) => setUrl(e.target.value)} error={errors.url} placeholder="https://example.com/hooks/fieldops" hint="Must be https and publicly reachable in production." />
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Events</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {APP_EVENTS.map((e) => (
              <Checkbox key={e} label={APP_EVENT_LABELS[e]} checked={events.includes(e)} onChange={(ev) => setEvents(ev.target.checked ? [...events, e] : events.filter((x) => x !== e))} />
            ))}
          </div>
          {errors.events && <p className="mt-1 text-xs text-danger-ink">{errors.events}</p>}
        </fieldset>
        <Switch label="Active" checked={active} onCheckedChange={setActive} />
      </div>
    </Modal>
  );
}

function Webhooks({ canEdit, adding, onAddDone }: { canEdit: boolean; adding: boolean; onAddDone: () => void }) {
  const q = useWebhooks();
  const update = useUpdateWebhook();
  const rotate = useRotateWebhookSecret();
  const test = useTestWebhook();
  const del = useDeleteWebhook();
  const toast = useToast();
  const [editing, setEditing] = useState<WebhookDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<WebhookDTO | null>(null);
  const [rotating, setRotating] = useState<WebhookDTO | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  useEffect(() => {
    if (adding) {
      setEditing(null);
      onAddDone();
    }
  }, [adding, onAddDone]);

  const runTest = async (w: WebhookDTO) => {
    try {
      const r = await test.mutateAsync(w.id);
      if (r.status === 'succeeded') toast.success('Test delivered', `${w.name} answered HTTP ${r.responseStatus}`);
      else toast.error('Test failed', r.error ?? undefined);
    } catch (e) {
      toast.error('Could not send the test', e instanceof ApiError ? e.message : undefined);
    }
  };
  const setActive = async (w: WebhookDTO, active: boolean) => {
    try {
      await update.mutateAsync({ id: w.id, input: { name: w.name, url: w.url, events: w.events, active } });
    } catch (e) {
      toast.error('Could not update the webhook', e instanceof ApiError ? e.message : undefined);
    }
  };

  const columns: ColumnDef<WebhookDTO>[] = [
    { id: 'name', header: 'Name', enableSorting: false, cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}<span className="block break-all text-xs font-normal text-ink-muted">{row.original.url}</span></span> },
    { id: 'events', header: 'Events', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2">{row.original.events.map((e) => APP_EVENT_LABELS[e]).join(', ')}</span> },
    { id: 'secret', header: 'Secret', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">••••{row.original.secretHint}</span> },
    {
      id: 'last',
      header: 'Last Delivery',
      enableSorting: false,
      cell: ({ row }) =>
        row.original.lastDelivery ? (
          <span>
            <Badge tone={STATUS_TONE[row.original.lastDelivery.status]}>{INTEGRATION_LOG_STATUS_LABELS[row.original.lastDelivery.status]}</Badge>
            <span className="mt-0.5 block text-xs text-ink-muted">{formatDate(row.original.lastDelivery.at, 'dd-MM-yyyy HH:mm')}</span>
          </span>
        ) : (
          'Never'
        ),
    },
    { id: 'active', header: 'Active', enableSorting: false, cell: ({ row }) => <Switch ariaLabel={`${row.original.name} active`} checked={row.original.active} disabled={!canEdit} onCheckedChange={(v) => void setActive(row.original, v)} /> },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      cell: ({ row }) =>
        canEdit ? (
          <DropdownMenu
            trigger={<IconButton label={`Actions for ${row.original.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
            items={[
              { label: 'Send test', icon: <Send />, onSelect: () => void runTest(row.original) },
              { label: 'Edit', icon: <Pencil />, onSelect: () => setEditing(row.original) },
              { label: 'Rotate secret', icon: <RefreshCw />, onSelect: () => setRotating(row.original) },
              { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(row.original) },
            ]}
          />
        ) : null,
    },
  ];

  return (
    <>
      <DataTable
        caption="Webhooks"
        columns={columns}
        data={q.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        pageSize={50}
        emptyTitle="No webhooks yet"
        emptyDescription="Add a webhook to send events such as approved leaves or placed orders to your own system."
      />
      <WebhookModal hook={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} onSecret={setSecret} />
      <SecretModal secret={secret} onClose={() => setSecret(null)} />
      <ConfirmDialog
        open={!!rotating}
        onOpenChange={(o) => !o && setRotating(null)}
        title={`Rotate the secret of “${rotating?.name ?? ''}”?`}
        message="Deliveries are signed with the new secret from now on. Update your endpoint with it straight away."
        confirmLabel="Rotate"
        onConfirm={async () => {
          const r = await rotate.mutateAsync(rotating!.id);
          setSecret(r.secret);
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="Deliveries stop, including retries still pending. Its log entries are kept."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Webhook deleted');
        }}
      />
    </>
  );
}

/* ================= Logs ================= */

function Logs({ canEdit }: { canEdit: boolean }) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string[]>([]);
  const q = useIntegrationLogs({ page, pageSize, search, status });
  const replay = useReplayLog();
  const toast = useToast();

  const doReplay = async (l: IntegrationLogDTO) => {
    try {
      const r = await replay.mutateAsync(l.id);
      if (r.status === 'succeeded') toast.success('Replayed', `Delivered to ${r.integration}`);
      else toast.error('Replay not delivered yet', r.error ?? 'It will be retried.');
    } catch (e) {
      toast.error('Could not replay', e instanceof ApiError ? e.message : undefined);
    }
  };

  const columns: ColumnDef<IntegrationLogDTO>[] = [
    { id: 'at', header: 'Time', enableSorting: false, cell: ({ row }) => formatDate(row.original.occurredAt, 'dd-MM-yyyy HH:mm:ss') },
    { id: 'event', header: 'Event', enableSorting: false, cell: ({ row }) => <span>{eventLabel(row.original.event)}{row.original.replayed && <Badge tone="violet" className="ml-1">Replay</Badge>}</span> },
    { id: 'integration', header: 'Webhook', enableSorting: false, cell: ({ row }) => row.original.integration },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row }) => (
        <span>
          <Badge tone={STATUS_TONE[row.original.status]}>{INTEGRATION_LOG_STATUS_LABELS[row.original.status]}</Badge>
          {row.original.error && <span className="mt-0.5 block text-xs text-ink-muted">{row.original.error}</span>}
          {row.original.status === 'pending' && row.original.nextAttemptAt && <span className="mt-0.5 block text-xs text-ink-muted">Next try {formatDate(row.original.nextAttemptAt, 'HH:mm:ss')}</span>}
        </span>
      ),
    },
    { id: 'attempts', header: 'Attempts', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.attempts}{row.original.responseStatus ? ` · HTTP ${row.original.responseStatus}` : ''}</span> },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      cell: ({ row }) =>
        canEdit && row.original.canReplay ? (
          <Button variant="outline" size="sm" leftIcon={<RotateCcw />} onClick={() => void doReplay(row.original)} disabled={replay.isPending}>
            Replay
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <SearchInput value={search} onChange={(v) => (setSearch(v), setPage(0))} placeholder="Search event or webhook" className="max-w-xs" />
        <MultiSelect label="Status" value={status} onChange={(v) => (setStatus(v), setPage(0))} options={INTEGRATION_LOG_STATUSES.map((s) => ({ value: s, label: INTEGRATION_LOG_STATUS_LABELS[s] }))} placeholder="All" searchable={false} className="w-44" />
      </div>
      <DataTable
        caption="Integration logs"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isFetching && !q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page, pageSize, total: q.data?.total ?? 0, onPageChange: setPage, onPageSizeChange: (n) => (setPageSize(n), setPage(0)) }}
        emptyTitle="No deliveries yet"
        emptyDescription="Each webhook delivery and its retries appear here."
      />
    </div>
  );
}

/* ================= Page ================= */

type Tab = 'integrations' | 'webhooks' | 'logs';

export default function IntegrationsSettingsPage() {
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const [tab, setTab] = useState<Tab>('integrations');
  const [adding, setAdding] = useState(false);
  return (
    <SettingsCard
      title="Integrations"
      description="Connect Trackora to other systems. Webhooks send events to your own endpoint; packaged connectors need a provider configured on the server."
      actions={
        canEdit &&
        tab === 'webhooks' && (
          <Button leftIcon={<Plus />} onClick={() => setAdding(true)}>
            Add Webhook
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-3 px-5 pt-3">
        {tab === 'integrations' && (
          <Notice tone="info" title="No connectors are configured">
            Packaged connectors are listed for reference and stay disabled until a provider is set up on the server. Use Webhooks to integrate today.
          </Notice>
        )}
        <Tabs<Tab>
          ariaLabel="Integration sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'integrations', label: 'Integrations' },
            { value: 'webhooks', label: 'Webhooks' },
            { value: 'logs', label: 'Logs' },
          ]}
        />
      </div>
      <div className="p-4">
        {tab === 'integrations' ? <Catalogue /> : tab === 'webhooks' ? <Webhooks canEdit={canEdit} adding={adding} onAddDone={() => setAdding(false)} /> : <Logs canEdit={canEdit} />}
      </div>
    </SettingsCard>
  );
}
