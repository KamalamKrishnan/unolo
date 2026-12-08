import { useEffect, useState } from 'react';
import { MoreVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  APP_EVENT_LABELS,
  APP_EVENTS,
  COMMUNICATION_CHANNEL_LABELS,
  COMMUNICATION_CHANNELS,
  COMMUNICATION_RECIPIENT_LABELS,
  COMMUNICATION_RECIPIENTS,
  communicationRuleInputSchema,
  UNAVAILABLE_CHANNELS,
  type AppEvent,
  type CommunicationChannel,
  type CommunicationLogDTO,
  type CommunicationRecipient,
  type CommunicationRuleDTO,
} from '@fieldops/shared';
import { Badge, Button, ConfirmDialog, DataTable, DropdownMenu, IconButton, Modal, MultiSelect, RadioGroup, SearchInput, Select, Switch, Tabs, TextField, useToast, type ColumnDef } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { formatDate } from '@/lib/format';
import { ApiError } from '@/services/api';
import { useCommunicationLogs, useCommunicationSettings, useDeleteCommunicationRule, useSaveCommunicationRule } from '@/services/fieldSettings';
import { useTeams } from '@/services/organization';
import { SettingsCard } from './AccountModulesPages';
import { Notice } from './Notice';

interface Draft {
  recipient: CommunicationRecipient;
  contact: string;
  event: AppEvent;
  channel: CommunicationChannel;
  teamIds: string[];
  active: boolean;
}
const blank: Draft = { recipient: 'employee', contact: '', event: 'leave.approved', channel: 'email', teamIds: [], active: true };

function RuleModal({ rule, open, onClose }: { rule: CommunicationRuleDTO | null; open: boolean; onClose: () => void }) {
  const save = useSaveCommunicationRule();
  const toast = useToast();
  const teamsQ = useTeams();
  const [d, setD] = useState<Draft>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setD(rule ? { recipient: rule.recipient, contact: rule.contact ?? '', event: rule.event, channel: rule.channel, teamIds: rule.teams.map((t) => t.id), active: rule.active } : blank);
    setErrors({});
    setFormError(null);
  }, [open, rule]);

  const submit = async () => {
    setFormError(null);
    const parsed = communicationRuleInputSchema.safeParse(d);
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
    setErrors({});
    try {
      await save.mutateAsync({ id: rule?.id, input: d });
      toast.success(rule ? 'Rule updated' : 'Rule added');
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={rule ? 'Edit Communication Rule' : 'Add Communication Rule'}
      description="Send a message when something happens for an employee of the chosen teams."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending}>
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
        <Select<AppEvent> label="When" required value={d.event} onValueChange={(v) => setD({ ...d, event: v })} options={APP_EVENTS.map((e) => ({ value: e, label: APP_EVENT_LABELS[e] }))} error={errors.event} />
        <RadioGroup<CommunicationRecipient>
          name="recipient"
          label="Send to"
          value={d.recipient}
          onChange={(v) => setD({ ...d, recipient: v })}
          options={COMMUNICATION_RECIPIENTS.map((r) => ({ value: r, label: COMMUNICATION_RECIPIENT_LABELS[r] }))}
        />
        {d.recipient === 'custom' && <TextField label="Email address" required type="email" maxLength={60} value={d.contact} onChange={(e) => setD({ ...d, contact: e.target.value })} error={errors.contact} />}
        <RadioGroup<CommunicationChannel>
          name="channel"
          label="Channel"
          value={d.channel}
          onChange={(v) => setD({ ...d, channel: v })}
          options={COMMUNICATION_CHANNELS.map((c) => ({ value: c, label: UNAVAILABLE_CHANNELS.includes(c) ? `${COMMUNICATION_CHANNEL_LABELS[c]} (not configured)` : COMMUNICATION_CHANNEL_LABELS[c], disabled: UNAVAILABLE_CHANNELS.includes(c) }))}
        />
        {errors.channel && <p className="-mt-3 text-xs text-danger-ink">{errors.channel}</p>}
        <div>
          <MultiSelect label="For employees of" value={d.teamIds} onChange={(v) => setD({ ...d, teamIds: v })} options={(teamsQ.data ?? []).map((t) => ({ value: t.id, label: t.name }))} placeholder="All teams" />
          <p className="mt-1 text-xs text-ink-muted">Leave empty for every team.</p>
        </div>
        <Switch label="Active" checked={d.active} onCheckedChange={(v) => setD({ ...d, active: v })} />
      </div>
    </Modal>
  );
}

function DeliveryLog() {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [search, setSearch] = useState('');
  const q = useCommunicationLogs({ page, pageSize, search });
  const columns: ColumnDef<CommunicationLogDTO>[] = [
    { id: 'at', header: 'Time', enableSorting: false, cell: ({ row }) => formatDate(row.original.createdAt, 'dd-MM-yyyy HH:mm') },
    { id: 'event', header: 'Event', enableSorting: false, cell: ({ row }) => APP_EVENT_LABELS[row.original.event] ?? row.original.event },
    { id: 'to', header: 'To', enableSorting: false, cell: ({ row }) => row.original.to ?? '—' },
    { id: 'subject', header: 'Subject', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2">{row.original.subject}</span> },
    {
      id: 'status',
      header: 'Result',
      enableSorting: false,
      cell: ({ row }) => (
        <span>
          <Badge tone={row.original.status === 'logged' ? 'info' : 'neutral'}>{row.original.status === 'logged' ? 'Logged (dev)' : 'Not sent'}</Badge>
          {row.original.detail && <span className="mt-0.5 block text-xs text-ink-muted">{row.original.detail}</span>}
        </span>
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-2">
      <SearchInput value={search} onChange={(v) => (setSearch(v), setPage(0))} placeholder="Search recipient or subject" className="max-w-xs" />
      <DataTable
        caption="Communication delivery log"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isFetching && !q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page, pageSize, total: q.data?.total ?? 0, onPageChange: setPage, onPageSizeChange: (n) => (setPageSize(n), setPage(0)) }}
        emptyTitle="Nothing yet"
        emptyDescription="Each message a rule produces is listed here with what happened to it."
      />
    </div>
  );
}

type Tab = 'rules' | 'log';

export default function CommunicationRulesSettingsPage() {
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const toast = useToast();
  const q = useCommunicationSettings();
  const save = useSaveCommunicationRule();
  const del = useDeleteCommunicationRule();
  const [tab, setTab] = useState<Tab>('rules');
  const [editing, setEditing] = useState<CommunicationRuleDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<CommunicationRuleDTO | null>(null);

  const setActive = async (r: CommunicationRuleDTO, active: boolean) => {
    try {
      await save.mutateAsync({ id: r.id, input: { recipient: r.recipient, contact: r.contact, event: r.event, channel: r.channel, teamIds: r.teams.map((t) => t.id), active } });
    } catch (e) {
      toast.error('Could not update the rule', e instanceof ApiError ? e.message : undefined);
    }
  };

  const columns: ColumnDef<CommunicationRuleDTO>[] = [
    { id: 'event', header: 'When', enableSorting: false, cell: ({ row }) => <span className="font-medium text-ink">{APP_EVENT_LABELS[row.original.event]}</span> },
    { id: 'to', header: 'Send to', enableSorting: false, cell: ({ row }) => (row.original.recipient === 'custom' ? row.original.contact : COMMUNICATION_RECIPIENT_LABELS[row.original.recipient]) },
    { id: 'channel', header: 'Channel', enableSorting: false, cell: ({ row }) => COMMUNICATION_CHANNEL_LABELS[row.original.channel] },
    { id: 'teams', header: 'Teams', enableSorting: false, cell: ({ row }) => (row.original.teams.length ? row.original.teams.map((t) => t.name).join(', ') : <Badge tone="neutral">All teams</Badge>) },
    { id: 'active', header: 'Active', enableSorting: false, cell: ({ row }) => <Switch ariaLabel={`Rule ${APP_EVENT_LABELS[row.original.event]} active`} checked={row.original.active} disabled={!canEdit} onCheckedChange={(v) => void setActive(row.original, v)} /> },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      cell: ({ row }) =>
        canEdit ? (
          <DropdownMenu
            trigger={<IconButton label={`Actions for rule ${APP_EVENT_LABELS[row.original.event]}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
            items={[
              { label: 'Edit', icon: <Pencil />, onSelect: () => setEditing(row.original) },
              { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(row.original) },
            ]}
          />
        ) : null,
    },
  ];

  return (
    <>
      <SettingsCard
        title="Communication Rules"
        description="Automatic messages when requests are submitted or decided, orders are placed and tasks are assigned."
        actions={
          canEdit &&
          tab === 'rules' && (
            <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
              Add Rule
            </Button>
          )
        }
      >
        <div className="flex flex-col gap-3 px-5 pt-3">
          {q.data && q.data.emailTransport === 'none' && (
            <Notice tone="warning" title="Email delivery is not configured">
              No mail provider is connected to this server, so rules are recorded in the delivery log as not sent. SMS and WhatsApp are not available.
            </Notice>
          )}
          {q.data && q.data.emailTransport === 'log' && (
            <Notice tone="info" title="Development mail log">
              Emails are written to the server log instead of being sent (development transport). SMS and WhatsApp are not available.
            </Notice>
          )}
          <Tabs<Tab>
            ariaLabel="Communication sections"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'rules', label: 'Rules' },
              { value: 'log', label: 'Delivery Log' },
            ]}
          />
        </div>
        <div className="p-2">
          {tab === 'rules' ? (
            <DataTable
              caption="Communication rules"
              columns={columns}
              data={q.data?.rules ?? []}
              getRowId={(r) => r.id}
              loading={q.isPending}
              error={q.error}
              onRetry={() => void q.refetch()}
              pageSize={50}
              emptyTitle="No rules yet"
              emptyDescription="For example: email the reporting manager when a leave is requested."
            />
          ) : (
            <DeliveryLog />
          )}
        </div>
      </SettingsCard>
      <RuleModal rule={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this rule?"
        message="No more messages are produced by it. Its past entries stay in the delivery log."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Rule deleted');
        }}
      />
    </>
  );
}
