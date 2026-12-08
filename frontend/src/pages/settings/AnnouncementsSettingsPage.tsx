import { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { announcementInputSchema, type AnnouncementDTO, type AnnouncementState } from '@fieldops/shared';
import { Badge, Button, ConfirmDialog, DataTable, IconButton, Modal, Switch, TextareaField, TextField, useToast, type BadgeTone, type ColumnDef } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { useAnnouncements, useDeleteAnnouncement, useSaveAnnouncement } from '@/services/announcements';
import { SettingsCard } from './AccountModulesPages';

const STATE: Record<AnnouncementState, { label: string; tone: BadgeTone }> = {
  live: { label: 'Showing', tone: 'success' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  ended: { label: 'Ended', tone: 'neutral' },
  off: { label: 'Off', tone: 'neutral' },
};
const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
/** ISO → value for <input type="datetime-local"> in the browser's timezone. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : '');

/** Settings → Announcements: messages shown to every signed-in user as a modal. */
export function AnnouncementsSettingsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const q = useAnnouncements();
  const remove = useDeleteAnnouncement();
  const [form, setForm] = useState<{ item: AnnouncementDTO | null } | null>(null);
  const [deleting, setDeleting] = useState<AnnouncementDTO | null>(null);

  const columns: ColumnDef<AnnouncementDTO>[] = [
    {
      id: 'title',
      header: 'Announcement',
      enableSorting: false,
      minSize: 240,
      cell: ({ row }) => (
        <span>
          <span className="font-medium">{row.original.title}</span>
          <span className="block max-w-[420px] truncate text-xs text-ink-muted">{row.original.body}</span>
        </span>
      ),
    },
    { id: 'state', header: 'Status', enableSorting: false, cell: ({ row }) => <Badge tone={STATE[row.original.state].tone}>{STATE[row.original.state].label}</Badge> },
    { id: 'window', header: 'Shown', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap text-sm">{stamp(row.original.startsAt)} – {row.original.endsAt ? stamp(row.original.endsAt) : 'until turned off'}</span> },
    { id: 'dismissed', header: '“Don’t show again”', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.dismissedCount}</span> },
    { id: 'created', header: 'Created', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap text-sm">{stamp(row.original.createdAt)}{row.original.createdBy && <span className="block text-xs text-ink-muted">by {row.original.createdBy}</span>}</span> },
    ...(canEdit
      ? [
          {
            id: 'actions',
            header: '',
            enableSorting: false,
            size: 90,
            cell: ({ row }: { row: { original: AnnouncementDTO } }) => (
              <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                <IconButton label={`Edit ${row.original.title}`} icon={<Pencil />} size="sm" variant="ghost" onClick={() => setForm({ item: row.original })} />
                <IconButton label={`Delete ${row.original.title}`} icon={<Trash2 />} size="sm" variant="ghost" onClick={() => setDeleting(row.original)} />
              </div>
            ),
          } satisfies ColumnDef<AnnouncementDTO>,
        ]
      : []),
  ];

  return (
    <SettingsCard
      title="Announcements"
      description="Shown as a pop-up to everyone in your company when they use the web panel, between the start and end time. People can close it for the session or choose “Don’t show again”."
      actions={
        canEdit && (
          <Button leftIcon={<Plus />} onClick={() => setForm({ item: null })}>
            New Announcement
          </Button>
        )
      }
    >
      <div className="p-4">
        <DataTable
          caption="Announcements"
          columns={columns}
          data={q.data ?? []}
          getRowId={(r) => r.id}
          loading={q.isPending}
          error={q.error}
          onRetry={() => void q.refetch()}
          onRowClick={canEdit ? (r) => setForm({ item: r }) : undefined}
          emptyTitle="No announcements"
          emptyDescription="Create one to tell everyone about a change, a holiday or planned downtime."
        />
      </div>
      <AnnouncementForm open={!!form} item={form?.item ?? null} onClose={() => setForm(null)} />
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDeleting(null)}
          title={`Delete “${deleting.title}”?`}
          message="It stops showing straight away."
          confirmLabel="Delete"
          tone="danger"
          onConfirm={async () => {
            try {
              await remove.mutateAsync(deleting.id);
              toast.success('Announcement deleted');
            } catch (e) {
              toast.error('Delete failed', e instanceof ApiError ? e.message : undefined);
            }
          }}
        />
      )}
    </SettingsCard>
  );
}

function AnnouncementForm({ open, item, onClose }: { open: boolean; item: AnnouncementDTO | null; onClose: () => void }) {
  const toast = useToast();
  const save = useSaveAnnouncement();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [active, setActive] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(item?.title ?? '');
    setBody(item?.body ?? '');
    setStartsAt(toLocalInput(item?.startsAt ?? new Date().toISOString()));
    setEndsAt(item?.endsAt ? toLocalInput(item.endsAt) : '');
    setActive(item?.active ?? true);
    setErrors({});
    setFormError(null);
  }, [open, item]);

  const submit = async () => {
    const input = { title, body, startsAt: fromLocalInput(startsAt), endsAt: endsAt ? fromLocalInput(endsAt) : null, active };
    const parsed = announcementInputSchema.safeParse(input);
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({});
    setFormError(null);
    try {
      await save.mutateAsync({ id: item?.id, input });
      toast.success(item ? 'Announcement updated' : 'Announcement created');
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={item ? 'Edit Announcement' : 'New Announcement'}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending}>
            {item ? 'Save' : 'Create'}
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
        <TextField label="Title" required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} error={errors.title} />
        <TextareaField label="Message" required maxLength={2000} rows={5} value={body} onChange={(e) => setBody(e.target.value)} error={errors.body} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="Show from" type="datetime-local" required value={startsAt} onChange={(e) => setStartsAt(e.target.value)} error={errors.startsAt} hint="Your browser’s time zone." />
          <TextField label="Show until" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} error={errors.endsAt} hint="Optional. Empty = until turned off." />
        </div>
        <Switch checked={active} onCheckedChange={setActive} label="On" />
      </div>
    </Modal>
  );
}
