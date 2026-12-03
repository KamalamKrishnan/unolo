import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Lock, Trash2, UploadCloud } from 'lucide-react';
import { LOGO_MAX_BYTES, LOGO_MAX_PX, MODULE_INFO, MODULE_LABELS, MODULES, passwordPolicy, type ModuleKey } from '@fieldops/shared';
import { Button, Card, Combobox, ConfirmDialog, DataTable, ErrorState, Modal, PasswordField, Select, Skeleton, Switch, useToast, type ColumnDef } from '@/components/ui';
import { useAuth } from '@/contexts/SessionContext';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { ApiError } from '@/services/api';
import { useAccountSettings, useChangePassword, useDeleteLogo, useUpdateAccount, useUpdateModules, useUploadLogo } from '@/services/settings';

export function SettingsCard({ title, description, actions, children, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-subtle px-5 py-4">
        <div className="min-w-0">
          <h1 className="text-lg font-medium">{title}</h1>
          {description && <p className="mt-0.5 max-w-2xl text-sm text-ink-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </Card>
  );
}

/* ================= Account ================= */

/** Browsers' built-in lists still use some legacy names; show the current ones. */
const MODERN_TZ: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Europe/Kiev': 'Europe/Kyiv',
  'America/Godthab': 'America/Nuuk',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
};
const TIMEZONES = (() => {
  let list: string[];
  try {
    list = [...Intl.supportedValuesOf('timeZone'), 'UTC'];
  } catch {
    list = ['Asia/Kolkata', 'UTC'];
  }
  return [...new Set(list.map((z) => MODERN_TZ[z] ?? z))].sort();
})();
const CURRENCIES = (() => {
  const names = new Intl.DisplayNames(['en'], { type: 'currency' });
  try {
    return Intl.supportedValuesOf('currency').map((c) => ({ value: c, label: `${c} - ${names.of(c) ?? c}` }));
  } catch {
    return [{ value: 'INR', label: 'INR - Indian Rupee' }];
  }
})();

function readImage(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => resolve({ dataUrl, width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('This file is not a valid image.'));
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function LogoUploader({ logoUrl, canEdit }: { logoUrl: string | null; canEdit: boolean }) {
  const toast = useToast();
  const upload = useUploadLogo();
  const remove = useDeleteLogo();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const onFile = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    // Checked here for quick feedback and again on the server.
    if (!['image/png', 'image/jpeg'].includes(file.type)) return setError('Use a PNG or JPG image.');
    if (file.size > LOGO_MAX_BYTES) return setError(`The file is ${Math.round(file.size / 1024)} KB. The limit is 250 KB.`);
    try {
      const { dataUrl, width, height } = await readImage(file);
      if (width > LOGO_MAX_PX || height > LOGO_MAX_PX) return setError(`The image is ${width}×${height}. Use ${LOGO_MAX_PX}×${LOGO_MAX_PX} pixels or smaller.`);
      await upload.mutateAsync(dataUrl);
      toast.success('Logo updated');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.');
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div>
      <h2 className="text-sm font-medium">Update company logo</h2>
      <p className="mb-3 mt-1 max-w-xs text-xs text-ink-muted">Note: Ideal logo size is up to 500 x 500 pixels and max size is 250kb. Supported image types are PNG, JPG.</p>
      <div className="flex items-end gap-3">
        <button
          type="button"
          disabled={!canEdit || upload.isPending}
          onClick={() => input.current?.click()}
          className="flex h-[100px] w-[100px] flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border-2 border-dashed border-line-input bg-white text-xs text-ink-muted transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:hover:border-line-input disabled:hover:text-ink-muted"
          // Accessible names start with the visible text ("Click to Upload" / the logo's alt text).
          aria-label={logoUrl ? 'Current company logo, click to replace' : 'Click to Upload company logo'}
        >
          {logoUrl ? (
            <img src={logoUrl} alt="Current company logo" className="h-full w-full object-contain p-1" />
          ) : (
            <>
              <UploadCloud aria-hidden className="h-5 w-5" />
              {upload.isPending ? 'Uploading…' : 'Click to Upload'}
            </>
          )}
        </button>
        {logoUrl && canEdit && (
          <Button variant="outline" size="sm" leftIcon={<Trash2 />} onClick={() => setConfirmRemove(true)}>
            Remove
          </Button>
        )}
        <input ref={input} type="file" accept="image/png,image/jpeg" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-danger-ink">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Remove the company logo?"
        message="The sidebar will show the default mark instead."
        confirmLabel="Remove"
        onConfirm={async () => {
          await remove.mutateAsync();
          toast.success('Logo removed');
        }}
      />
    </div>
  );
}

const changePasswordForm = z
  .object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: passwordPolicy, confirm: z.string().min(1, 'Confirm your new password') })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'New password must be different' });
type ChangePasswordForm = z.infer<typeof changePasswordForm>;

function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const change = useChangePassword();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, reset, setError, formState } = useForm<ChangePasswordForm>({ resolver: zodResolver(changePasswordForm) });
  useEffect(() => {
    if (open) {
      reset({ currentPassword: '', newPassword: '', confirm: '' });
      setFormError(null);
    }
  }, [open, reset]);
  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await change.mutateAsync({ currentPassword: v.currentPassword, newPassword: v.newPassword });
      toast.success('Password changed', 'You stay signed in here; other devices were signed out.');
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['currentPassword', 'newPassword']));
    }
  });
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title="Change Password"
      description="Use at least 8 characters with a letter and a number."
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="change-password" loading={formState.isSubmitting}>
            Change Password
          </Button>
        </>
      }
    >
      <form id="change-password" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
        {formError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
            {formError}
          </p>
        )}
        <PasswordField label="Current password" autoComplete="current-password" error={formState.errors.currentPassword?.message} {...register('currentPassword')} />
        <PasswordField label="New password" autoComplete="new-password" error={formState.errors.newPassword?.message} {...register('newPassword')} />
        <PasswordField label="Confirm new password" autoComplete="new-password" error={formState.errors.confirm?.message} {...register('confirm')} />
      </form>
    </Modal>
  );
}

export function AccountSettingsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const q = useAccountSettings();
  const update = useUpdateAccount();
  const [draft, setDraft] = useState<{ timezone: string; currency: string; displayInCompanyTz: boolean } | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (q.data && !draft) setDraft({ timezone: q.data.timezone, currency: q.data.currency, displayInCompanyTz: q.data.displayInCompanyTz });
  }, [q.data, draft]);

  // Always include the saved value, even if this browser's list doesn't know it.
  const tzOptions = useMemo(() => [...new Set([...(draft ? [draft.timezone] : []), ...TIMEZONES])].sort().map((z) => ({ value: z, label: z.replace(/_/g, ' ') })), [draft]);
  const dirty = !!q.data && !!draft && (draft.timezone !== q.data.timezone || draft.currency !== q.data.currency || draft.displayInCompanyTz !== q.data.displayInCompanyTz);

  if (q.isPending || !draft) return <Skeleton className="h-64 w-full rounded-card" />;
  if (q.error) return <Card><ErrorState onRetry={() => void q.refetch()} /></Card>;

  const saveChanges = async () => {
    setFieldErrors({});
    try {
      await update.mutateAsync(draft);
      toast.success('Account settings saved');
    } catch (e) {
      if (e instanceof ApiError && e.fields) setFieldErrors(e.fields);
      toast.error('Could not save', e instanceof Error ? e.message : undefined);
    }
  };

  return (
    <Card className="p-5">
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        <div>
          <h2 className="text-sm font-medium">Timezone</h2>
          <p className="mb-2 mt-1 text-xs text-ink-muted">Choose default company timezone.</p>
          <Combobox ariaLabel="Timezone" value={draft.timezone} onChange={(v) => setDraft({ ...draft, timezone: v })} options={tzOptions} disabled={!canEdit} error={fieldErrors.timezone} searchPlaceholder="Search timezones" />
        </div>
        <div>
          <h2 className="text-sm font-medium">Currency</h2>
          <p className="mb-2 mt-1 text-xs text-ink-muted">Please choose an appropriate currency.</p>
          <Combobox ariaLabel="Currency" value={draft.currency} onChange={(v) => setDraft({ ...draft, currency: v })} options={CURRENCIES} disabled={!canEdit} error={fieldErrors.currency} searchPlaceholder="Search currencies" />
        </div>
        <div>
          <h2 className="text-sm font-medium">Display User Data Timezone</h2>
          <p className="mb-2 mt-1 text-xs text-ink-muted">Display user data in company timezone.</p>
          <Select
            ariaLabel="Display user data in company timezone"
            value={draft.displayInCompanyTz ? 'on' : 'off'}
            onValueChange={(v) => setDraft({ ...draft, displayInCompanyTz: v === 'on' })}
            options={[
              { value: 'off', label: 'Disabled' },
              { value: 'on', label: 'Enabled' },
            ]}
            disabled={!canEdit}
          />
        </div>
      </div>
      {canEdit && (
        <div className="mt-4 flex items-center gap-2">
          <Button onClick={saveChanges} disabled={!dirty} loading={update.isPending}>
            Save changes
          </Button>
          {dirty && (
            <Button variant="ghost" onClick={() => setDraft({ timezone: q.data.timezone, currency: q.data.currency, displayInCompanyTz: q.data.displayInCompanyTz })}>
              Discard
            </Button>
          )}
        </div>
      )}

      <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        <LogoUploader logoUrl={q.data.logoUrl} canEdit={canEdit} />
        <div>
          <h2 className="text-sm font-medium">Change Password</h2>
          <p className="mb-3 mt-1 max-w-xs text-xs text-ink-muted">Please enter your current password and new password to change your password.</p>
          <Button onClick={() => setPwOpen(true)}>Change Password</Button>
        </div>
      </div>
      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
    </Card>
  );
}

/* ================= Modules ================= */

interface ModuleRow {
  key: ModuleKey;
  label: string;
  description: string;
  required: boolean;
  enabled: boolean;
}

export function ModulesSettingsPage() {
  const toast = useToast();
  const { session } = useAuth();
  const { can } = usePermissions();
  const update = useUpdateModules();
  const [pendingOff, setPendingOff] = useState<ModuleRow | null>(null);
  const enabled = session?.company.enabledModules ?? [];

  const rows: ModuleRow[] = MODULES.map((m) => ({ key: m, label: MODULE_LABELS[m], description: MODULE_INFO[m].description, required: !!MODULE_INFO[m].required, enabled: enabled.includes(m) }));

  const setModule = async (m: ModuleKey, on: boolean) => {
    const next = on ? [...new Set([...enabled, m])] : enabled.filter((x) => x !== m);
    try {
      await update.mutateAsync(next);
      toast.success(`${MODULE_LABELS[m]} ${on ? 'turned on' : 'turned off'}`, on ? 'It now appears in the sidebar for people with access.' : 'It is hidden and its data is no longer reachable until turned back on.');
    } catch (e) {
      toast.error('Could not update modules', e instanceof Error ? e.message : undefined);
    }
  };

  const columns: ColumnDef<ModuleRow>[] = [
    { accessorKey: 'label', header: 'Module', enableSorting: false, cell: ({ row }) => <span className="font-medium text-ink">{row.original.label}</span> },
    { accessorKey: 'description', header: 'Description', enableSorting: false },
    {
      id: 'action',
      header: 'Action',
      enableSorting: false,
      cell: ({ row }) =>
        row.original.required ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
            <Lock aria-hidden className="h-3.5 w-3.5" /> Always on
          </span>
        ) : (
          <Switch
            ariaLabel={`${row.original.label} module`}
            checked={row.original.enabled}
            disabled={!can('settings:edit') || update.isPending}
            onCheckedChange={(on) => (on ? void setModule(row.original.key, true) : setPendingOff(row.original))}
          />
        ),
    },
  ];

  return (
    <>
      <SettingsCard title="Modules" description="Turn modules on or off for the whole company. A module that is off disappears from the sidebar and its data cannot be opened, but nothing is deleted.">
        <div className="p-2">
          <DataTable caption="Modules" columns={columns} data={rows} getRowId={(r) => r.key} pageSize={20} />
        </div>
      </SettingsCard>
      <ConfirmDialog
        open={!!pendingOff}
        onOpenChange={(o) => !o && setPendingOff(null)}
        title={`Turn off ${pendingOff?.label ?? ''}?`}
        tone="warning"
        message="It will be hidden for everyone, including API access tokens. Existing data is kept and comes back when you turn it on again."
        confirmLabel="Turn off"
        onConfirm={() => setModule(pendingOff!.key, false)}
      />
    </>
  );
}
