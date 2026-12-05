import { useEffect, useState, type ReactNode } from 'react';
import { Copy, UsersRound } from 'lucide-react';
import type { OrderSettingsInput, TeamOrderSettingsDTO } from '@fieldops/shared';
import { Button, Card, EmptyState, ErrorState, Modal, MultiSelect, Select, SkeletonText, useToast } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { useCopyOrderSettings, useOrderSettings, useSaveOrderSettings } from '@/services/orders';

type OnOff = 'enable' | 'disable';
const ON_OFF = [
  { value: 'enable' as const, label: 'Enable' },
  { value: 'disable' as const, label: 'Disable' },
];

function Setting({ title, description, children, note }: { title: string; description: string; children: ReactNode; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="text-xs text-ink-muted">{description}</p>
      {children}
      {note && <p className="text-xs text-ink-muted">{note}</p>}
    </div>
  );
}

function CopyModal({ from, teams, open, onClose }: { from: TeamOrderSettingsDTO; teams: TeamOrderSettingsDTO[]; open: boolean; onClose: () => void }) {
  const copy = useCopyOrderSettings();
  const toast = useToast();
  const [to, setTo] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setTo([]);
    setError(null);
  }, [open]);
  const submit = async () => {
    setError(null);
    if (!to.length) return setError('Choose at least one team');
    try {
      const r = await copy.mutateAsync({ fromTeamId: from.team.id, toTeamIds: to });
      toast.success(`Settings copied to ${r.copied} team${r.copied === 1 ? '' : 's'}`, `From ${from.team.name}`);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? (e.fields?.toTeamIds ?? e.message) : 'Something went wrong. Please try again.');
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !copy.isPending && onClose()}
      title="Copy Team Settings"
      description={`Copies ${from.team.name}’s order settings to the teams you choose, replacing theirs.`}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={copy.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={copy.isPending}>
            Copy Settings
          </Button>
        </>
      }
    >
      <MultiSelect label="Copy to" value={to} onChange={setTo} options={teams.filter((t) => t.team.id !== from.team.id).map((t) => ({ value: t.team.id, label: t.team.name }))} placeholder="Choose teams" />
      {error && (
        <p role="alert" className="mt-1 text-xs text-danger-ink">
          {error}
        </p>
      )}
    </Modal>
  );
}

/** Settings → Orders: per-team options that the order API enforces. Changes save at once. */
export default function OrdersSettingsPage() {
  const q = useOrderSettings();
  const save = useSaveOrderSettings();
  const toast = useToast();
  const { can } = usePermissions();
  const editable = can('settings:edit');
  const [teamId, setTeamId] = useState('');
  const [copying, setCopying] = useState(false);
  const teams = q.data ?? [];
  const current = teams.find((t) => t.team.id === teamId) ?? teams[0];

  const set = async (key: keyof OrderSettingsInput, on: boolean) => {
    if (!current) return;
    const input = { collectionEnabled: current.collectionEnabled, discountAllowed: current.discountAllowed, onlyFromTasks: current.onlyFromTasks, [key]: on };
    try {
      await save.mutateAsync({ teamId: current.team.id, input });
      toast.success('Order settings saved', current.team.name);
    } catch (e) {
      toast.error('Could not save the settings', e instanceof ApiError ? e.message : undefined);
    }
  };
  const onOff = (key: keyof OrderSettingsInput, label: string) => (
    <Select<OnOff>
      ariaLabel={label}
      value={current?.[key] ? 'enable' : 'disable'}
      onValueChange={(v) => void set(key, v === 'enable')}
      options={ON_OFF}
      disabled={!editable || save.isPending}
    />
  );
  const unavailable = (label: string) => <Select<OnOff> ariaLabel={label} value="disable" onValueChange={() => undefined} options={ON_OFF} disabled />;

  return (
    <Card className="flex flex-col gap-5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <h2 className="flex items-center gap-2 text-base font-medium">
          <UsersRound className="h-5 w-5" aria-hidden />
          Team Level Settings
        </h2>
        {editable && teams.length > 1 && current && (
          <Button leftIcon={<Copy />} onClick={() => setCopying(true)}>
            Copy Team Settings
          </Button>
        )}
      </div>
      {q.error ? (
        <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
      ) : q.isPending ? (
        <SkeletonText lines={6} />
      ) : !current ? (
        <EmptyState title="No teams yet" description="Order settings are set per team. Create teams in Organization → Teams; employees without a team use the defaults." />
      ) : (
        <>
          <Select label="Assigning To" value={current.team.id} onValueChange={setTeamId} options={teams.map((t) => ({ value: t.team.id, label: t.team.name }))} className="max-w-xs" />
          {!current.saved && <p className="-mt-3 text-xs text-ink-muted">This team uses the default settings until one is changed.</p>}
          <div className="grid grid-cols-1 gap-x-4 gap-y-5 md:grid-cols-2 xl:grid-cols-3">
            <Setting title="OTP Enable/Disable" description="Enable / Disable OTP verification while placing the orders." note="Unavailable: OTP needs SMS, which isn’t configured.">
              {unavailable('OTP verification')}
            </Setting>
            <Setting title="Collection Module" description="Allow employees to record collection details while placing an order.">
              {onOff('collectionEnabled', 'Collection module')}
            </Setting>
            <Setting title="Discount Allowed" description="Allow employees to sell at a discount while placing orders.">
              {onOff('discountAllowed', 'Discount allowed')}
            </Setting>
            <Setting title="Custom recipients" description="Allow employees to send invoices to customer emails" note="Unavailable: emailing invoices to customers isn’t set up.">
              {unavailable('Custom recipients')}
            </Setting>
            <Setting title="Do not allow to create order outside task" description="When enabled, employees can only create orders from tasks. When disabled, they can create orders without tasks.">
              {onOff('onlyFromTasks', 'Only allow orders from tasks')}
            </Setting>
          </div>
        </>
      )}
      {current && <CopyModal from={current} teams={teams} open={copying} onClose={() => setCopying(false)} />}
    </Card>
  );
}
