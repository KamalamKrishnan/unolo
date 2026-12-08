import { useEffect, useState, type ReactNode } from 'react';
import { Copy, UsersRound } from 'lucide-react';
import {
  attendanceSettingsSchema,
  COMPLIANCE_LIMIT_DEFAULT,
  complianceSettingsSchema,
  locationSettingsSchema,
  ODOMETER_UNITS,
  odometerSettingsSchema,
  TRACKING_INTERVALS_SEC,
  type AttendanceSettings,
  type LocationSettings,
  type OdometerSettings,
  type OdometerUnit,
  type TeamSettingSection,
  type TeamSettingsRow,
} from '@fieldops/shared';
import type { z } from 'zod';
import { Button, Card, EmptyState, ErrorState, Modal, MultiSelect, Select, SkeletonText, Switch, TextField, useToast } from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import { useComplianceSettings, useCopyTeamSettings, useSaveComplianceSettings, useSaveTeamSettings, useTeamSettings, type SectionSettings } from '@/services/fieldSettings';
import { SettingsCard } from './AccountModulesPages';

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

function CopyModal({ section, label, from, teams, open, onClose }: { section: TeamSettingSection; label: string; from: TeamSettingsRow<unknown>; teams: TeamSettingsRow<unknown>[]; open: boolean; onClose: () => void }) {
  const copy = useCopyTeamSettings(section);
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
      description={`Copies ${from.team.name}’s ${label.toLowerCase()} settings to the teams you choose, replacing theirs.`}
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

type EditorProps<S extends TeamSettingSection> = { value: SectionSettings[S]; onChange: (v: SectionSettings[S]) => void; disabled: boolean; errors: Record<string, string> };

/**
 * A per-team settings card: team picker, the section's fields, Save, and copy to other teams.
 * Values are validated with the same schema the API uses.
 */
function TeamSettingsCard<S extends TeamSettingSection>({
  section,
  title,
  description,
  schema,
  Editor,
}: {
  section: S;
  title: string;
  description: string;
  schema: z.ZodType<SectionSettings[S]>;
  Editor: (p: EditorProps<S>) => ReactNode;
}) {
  const q = useTeamSettings(section);
  const save = useSaveTeamSettings(section);
  const toast = useToast();
  const { can } = usePermissions();
  const editable = can('settings:edit');
  const [teamId, setTeamId] = useState('');
  const [copying, setCopying] = useState(false);
  const teams = q.data ?? [];
  const current = teams.find((t) => t.team.id === teamId) ?? teams[0];
  const [draft, setDraft] = useState<SectionSettings[S] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    setDraft(current ? current.settings : null);
    setErrors({});
  }, [current]);
  const dirty = !!current && !!draft && JSON.stringify(draft) !== JSON.stringify(current.settings);

  const submit = async () => {
    if (!current || !draft) return;
    const parsed = schema.safeParse(draft);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? 'form'), i.message])));
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync({ teamId: current.team.id, input: parsed.data });
      toast.success(`${title} saved`, current.team.name);
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      toast.error('Could not save the settings', e instanceof ApiError ? e.message : undefined);
    }
  };

  return (
    <Card className="flex flex-col gap-5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-lg font-medium">
            <UsersRound className="h-5 w-5" aria-hidden />
            {title}
          </h1>
          <p className="mt-0.5 max-w-2xl text-sm text-ink-muted">{description}</p>
        </div>
        {editable && teams.length > 1 && current && (
          <Button variant="outline" leftIcon={<Copy />} onClick={() => setCopying(true)}>
            Copy Team Settings
          </Button>
        )}
      </div>
      {q.error ? (
        <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
      ) : q.isPending ? (
        <SkeletonText lines={6} />
      ) : !current || !draft ? (
        <EmptyState title="No teams yet" description="These settings are set per team. Create teams in Organization → Teams; employees without a team use the defaults." />
      ) : (
        <>
          <Select label="Team" value={current.team.id} onValueChange={setTeamId} options={teams.map((t) => ({ value: t.team.id, label: t.team.name }))} className="max-w-xs" />
          {!current.saved && <p className="-mt-3 text-xs text-ink-muted">This team uses the default settings until they are saved.</p>}
          <Editor value={draft} onChange={setDraft} disabled={!editable || save.isPending} errors={errors} />
          {errors.form && (
            <p role="alert" className="text-xs text-danger-ink">
              {errors.form}
            </p>
          )}
          {editable && (
            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <Button variant="outline" disabled={!dirty || save.isPending} onClick={() => setDraft(current.settings)}>
                Discard
              </Button>
              <Button disabled={!dirty} loading={save.isPending} onClick={() => void submit()}>
                Save
              </Button>
            </div>
          )}
        </>
      )}
      {current && <CopyModal section={section} label={title} from={current} teams={teams} open={copying} onClose={() => setCopying(false)} />}
    </Card>
  );
}

const toggle = (label: string, checked: boolean, onChange: (v: boolean) => void, disabled: boolean) => <Switch ariaLabel={label} checked={checked} onCheckedChange={onChange} disabled={disabled} />;

/* ================= Attendance rules ================= */

function AttendanceEditor({ value: v, onChange, disabled, errors }: EditorProps<'attendance'>) {
  const set = (patch: Partial<AttendanceSettings>) => onChange({ ...v, ...patch });
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
      <Setting title="Punch only inside a geofence" description="Employees can punch in and out only inside a restriction geofence (Clients & Sites → Geofences). Their location is required." note="With no restriction geofences defined, punches are not limited.">
        {toggle('Punch only inside a geofence', v.punchInsideGeofence, (x) => set({ punchInsideGeofence: x }), disabled)}
      </Setting>
      <Setting title="Require location to punch" description="Punches without a GPS location are refused.">
        {toggle('Require location to punch', v.requireLocation, (x) => set({ requireLocation: x }), disabled)}
      </Setting>
      <Setting title="Block punch out before shift end" description="Employees cannot punch out before their scheduled shift ends. Days without a shift are not limited.">
        {toggle('Block punch out before shift end', v.blockEarlyPunchOut, (x) => set({ blockEarlyPunchOut: x }), disabled)}
      </Setting>
      <Setting title="Automatic punch out" description="Closes a punch-in left open for this many hours by adding a punch out (marked “auto”). Checked every 15 minutes.">
        <div className="flex items-center gap-3">
          {toggle('Automatic punch out', v.autoPunchOutHours !== null, (x) => set({ autoPunchOutHours: x ? 12 : null }), disabled)}
          {v.autoPunchOutHours !== null && (
            <TextField
              aria-label="Hours after punch in"
              type="number"
              min={1}
              max={24}
              value={v.autoPunchOutHours}
              onChange={(e) => set({ autoPunchOutHours: e.target.value === '' ? 1 : Math.trunc(Number(e.target.value)) })}
              disabled={disabled}
              error={errors.autoPunchOutHours}
              containerClassName="w-28"
              rightSlot={<span className="pr-2 text-xs text-ink-muted">hours</span>}
            />
          )}
        </div>
      </Setting>
      <Setting
        title="Half day if late"
        description="A punch-in later than the shift start plus its grace period (Attendance → Shifts) by more than this many minutes makes the day a half day."
        note="Days without a shift are not affected."
      >
        <div className="flex items-center gap-3">
          {toggle('Half day if late', v.halfDayIfLateByMinutes !== null, (x) => set({ halfDayIfLateByMinutes: x ? 60 : null }), disabled)}
          {v.halfDayIfLateByMinutes !== null && (
            <TextField
              aria-label="Minutes late"
              type="number"
              min={1}
              max={600}
              value={v.halfDayIfLateByMinutes}
              onChange={(e) => set({ halfDayIfLateByMinutes: e.target.value === '' ? 1 : Math.trunc(Number(e.target.value)) })}
              disabled={disabled}
              error={errors.halfDayIfLateByMinutes}
              containerClassName="w-32"
              rightSlot={<span className="pr-2 text-xs text-ink-muted">minutes</span>}
            />
          )}
        </div>
      </Setting>
      <Setting title="Automatic punch out after shift end" description="Closes a punch-in still open this many minutes after the scheduled shift ends by adding a punch out (marked “auto”). Checked every 15 minutes." note="Days without a shift are not closed by this rule.">
        <div className="flex items-center gap-3">
          {toggle('Automatic punch out after shift end', v.autoPunchOutAfterShiftMinutes !== null, (x) => set({ autoPunchOutAfterShiftMinutes: x ? 30 : null }), disabled)}
          {v.autoPunchOutAfterShiftMinutes !== null && (
            <TextField
              aria-label="Minutes after shift end"
              type="number"
              min={0}
              max={720}
              value={v.autoPunchOutAfterShiftMinutes}
              onChange={(e) => set({ autoPunchOutAfterShiftMinutes: e.target.value === '' ? 0 : Math.trunc(Number(e.target.value)) })}
              disabled={disabled}
              error={errors.autoPunchOutAfterShiftMinutes}
              containerClassName="w-32"
              rightSlot={<span className="pr-2 text-xs text-ink-muted">minutes</span>}
            />
          )}
        </div>
      </Setting>
    </div>
  );
}

export function AttendanceRulesSettingsPage() {
  return <TeamSettingsCard section="attendance" title="Attendance Rules" description="Rules applied when employees punch in and out from the field app." schema={attendanceSettingsSchema} Editor={AttendanceEditor} />;
}

/* ================= Location tracking ================= */

const intervalLabel = (s: number) => (s < 60 ? `Every ${s} seconds` : `Every ${s / 60} minute${s === 60 ? '' : 's'}`);

function LocationEditor({ value: v, onChange, disabled, errors }: EditorProps<'location'>) {
  const set = (patch: Partial<LocationSettings>) => onChange({ ...v, ...patch });
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
      <Setting title="Location tracking" description="When off, the field app does not record the route and the server refuses location samples for this team.">
        {toggle('Location tracking', v.trackingEnabled, (x) => set({ trackingEnabled: x }), disabled)}
      </Setting>
      <Setting title="Only while punched in" description="Record location only between punch in and punch out.">
        {toggle('Only while punched in', v.onlyWhilePunchedIn, (x) => set({ onlyWhilePunchedIn: x }), disabled || !v.trackingEnabled)}
      </Setting>
      <Setting title="Recording interval" description="How often the field app records a location sample.">
        <Select
          ariaLabel="Recording interval"
          value={String(v.intervalSec)}
          onValueChange={(x) => set({ intervalSec: Number(x) })}
          options={TRACKING_INTERVALS_SEC.map((s) => ({ value: String(s), label: intervalLabel(s) }))}
          disabled={disabled || !v.trackingEnabled}
          error={errors.intervalSec}
          className="max-w-xs"
        />
      </Setting>
      <Setting title="Minimum movement" description="Skip a sample when the employee has moved less than this distance since the last one (0 records every sample).">
        <TextField
          aria-label="Minimum movement in metres"
          type="number"
          min={0}
          max={500}
          value={v.minDistanceM}
          onChange={(e) => set({ minDistanceM: e.target.value === '' ? 0 : Math.trunc(Number(e.target.value)) })}
          disabled={disabled || !v.trackingEnabled}
          error={errors.minDistanceM}
          containerClassName="w-32"
          rightSlot={<span className="pr-2 text-xs text-ink-muted">m</span>}
        />
      </Setting>
    </div>
  );
}

export function LocationTrackingSettingsPage() {
  return (
    <TeamSettingsCard
      section="location"
      title="Location Tracking"
      description="How the field app records location for each team. The app reads these settings when it syncs."
      schema={locationSettingsSchema}
      Editor={LocationEditor}
    />
  );
}

/* ================= Odometer ================= */

function OdometerEditor({ value: v, onChange, disabled, errors }: EditorProps<'odometer'>) {
  const set = (patch: Partial<OdometerSettings>) => onChange({ ...v, ...patch });
  const off = disabled || !v.enabled;
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
      <Setting title="Odometer readings" description="Ask employees for their vehicle’s odometer reading in the field app.">
        {toggle('Odometer readings', v.enabled, (x) => set({ enabled: x }), disabled)}
      </Setting>
      <Setting title="Photo of the odometer" description="Require a photo with each reading.">
        {toggle('Photo of the odometer', v.photoRequired, (x) => set({ photoRequired: x }), off)}
      </Setting>
      <Setting title="Reading at punch in" description="Ask for a reading when the employee punches in.">
        {toggle('Reading at punch in', v.readingAtPunchIn, (x) => set({ readingAtPunchIn: x }), off)}
      </Setting>
      <Setting title="Reading at punch out" description="Ask for a reading when the employee punches out.">
        {toggle('Reading at punch out', v.readingAtPunchOut, (x) => set({ readingAtPunchOut: x }), off)}
      </Setting>
      <Setting title="Distance unit" description="Unit of the readings.">
        <Select<OdometerUnit> ariaLabel="Distance unit" value={v.unit} onValueChange={(x) => set({ unit: x })} options={ODOMETER_UNITS.map((u) => ({ value: u, label: u === 'km' ? 'Kilometres' : 'Miles' }))} disabled={off} className="max-w-xs" />
      </Setting>
      <Setting title="Maximum daily distance" description="The field app flags a day whose readings add up to more than this as a likely mistake.">
        <TextField
          aria-label="Maximum daily distance"
          type="number"
          min={1}
          max={2000}
          value={v.maxDailyDistance}
          onChange={(e) => set({ maxDailyDistance: e.target.value === '' ? 1 : Math.trunc(Number(e.target.value)) })}
          disabled={off}
          error={errors.maxDailyDistance}
          containerClassName="w-32"
          rightSlot={<span className="pr-2 text-xs text-ink-muted">{v.unit}</span>}
        />
      </Setting>
      {errors.readingAtPunchIn && (
        <p role="alert" className="text-xs text-danger-ink md:col-span-2">
          {errors.readingAtPunchIn}
        </p>
      )}
    </div>
  );
}

export function OdometerSettingsPage() {
  return (
    <TeamSettingsCard
      section="odometer"
      title="Odometer"
      description="Odometer readings the field app asks for, per team. The app reads these settings when it syncs; this panel does not record readings itself."
      schema={odometerSettingsSchema}
      Editor={OdometerEditor}
    />
  );
}

/* ================= Compliance ================= */

export function ComplianceSettingsPage() {
  const q = useComplianceSettings();
  const save = useSaveComplianceSettings();
  const toast = useToast();
  const { can } = usePermissions();
  const editable = can('settings:edit');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    if (q.data) setValue(String(q.data.badDaysLimit));
  }, [q.data]);

  const submit = async () => {
    const parsed = complianceSettingsSchema.safeParse({ badDaysLimit: value === '' ? NaN : Number(value) });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    setError(undefined);
    try {
      await save.mutateAsync(parsed.data);
      toast.success('Compliance settings saved');
    } catch (e) {
      setError(e instanceof ApiError ? (e.fields?.badDaysLimit ?? e.message) : 'Something went wrong. Please try again.');
    }
  };

  return (
    <SettingsCard title="Compliance" description="When employees’ phones stop FieldOps from tracking reliably (app or location settings), the Dashboard → Compliance page lists them. This sets when someone is flagged.">
      <div className="flex flex-col gap-4 p-5">
        {q.error ? (
          <ErrorState description={q.error.message} onRetry={() => void q.refetch()} />
        ) : q.isPending ? (
          <SkeletonText lines={3} />
        ) : (
          <>
            <Setting title="Flag after bad days" description="An employee is flagged on the Compliance page when this many days in the selected window had bad app or location settings.">
              <TextField
                aria-label="Bad days before flagging"
                type="number"
                min={1}
                max={30}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                disabled={!editable || save.isPending}
                error={error}
                containerClassName="w-32"
                rightSlot={<span className="pr-2 text-xs text-ink-muted">days</span>}
              />
            </Setting>
            <p className="text-xs text-ink-muted">Default: {COMPLIANCE_LIMIT_DEFAULT} days.</p>
            {editable && (
              <div className="flex justify-end border-t border-line pt-4">
                <Button disabled={value === String(q.data.badDaysLimit)} loading={save.isPending} onClick={() => void submit()}>
                  Save
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </SettingsCard>
  );
}
