import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { ArrowDown, ArrowUp, Check, Copy, KeyRound, MoreVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  API_KEY_MODULES,
  CUSTOM_FIELD_TYPE_LABELS,
  CUSTOM_FIELD_TYPES,
  MODULE_LABELS,
  apiKeyInputSchema,
  customFieldInputSchema,
  expenseCategoryInputSchema,
  siteTypeInputSchema,
  type ApiKeyDTO,
  type CustomFieldDTO,
  type ExpenseCategoryDTO,
  type ModuleKey,
  type SiteTypeDTO,
} from '@fieldops/shared';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DropdownMenu,
  IconButton,
  Modal,
  OptionsEditor,
  Select,
  Switch,
  Tabs,
  TextField,
  Tooltip,
  useToast,
  type ColumnDef,
} from '@/components/ui';
import { useAuth } from '@/contexts/SessionContext';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { formatCurrency, formatDate } from '@/lib/format';
import {
  useApiKeys,
  useCreateApiKey,
  useCustomFields,
  useDeleteCustomField,
  useDeleteExpenseCategory,
  useDeleteSiteType,
  useExpenseCategories,
  usePatchExpenseCategory,
  useReorderCustomFields,
  useRevokeApiKey,
  useSaveCustomField,
  useSaveExpenseCategory,
  useSaveSiteType,
  useSiteTypes,
} from '@/services/settings';
import { SettingsCard } from './AccountModulesPages';
import { ExpenseAdditionalSettings } from './ExpenseAdditionalSettings';

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
      {message}
    </p>
  );
}

function RowMenu({ name, onEdit, onDelete }: { name: string; onEdit?: () => void; onDelete?: () => void }) {
  const items = [...(onEdit ? [{ label: 'Edit', icon: <Pencil />, onSelect: onEdit }] : []), ...(onDelete ? [{ label: 'Delete', icon: <Trash2 />, danger: true, onSelect: onDelete }] : [])];
  if (!items.length) return null;
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu trigger={<IconButton label={`Actions for ${name}`} icon={<MoreVertical />} variant="ghost" size="sm" />} items={items} />
    </div>
  );
}

/* ================= Custom fields ================= */

type CfIn = z.input<typeof customFieldInputSchema>;
type CfOut = z.output<typeof customFieldInputSchema>;

function CustomFieldModal({ field, open, onClose }: { field: CustomFieldDTO | null; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const save = useSaveCustomField();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<CfIn, unknown, CfOut>({ resolver: zodResolver(customFieldInputSchema) });
  const type = useWatch({ control, name: 'type' });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset(field ? { name: field.name, type: field.type, options: field.options, active: field.active, required: field.required } : { name: '', type: 'text', options: [], active: true, required: false });
  }, [open, field, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: field?.id, input: v });
      toast.success(field ? 'Field updated' : 'Field added', v.name);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'type', 'options']));
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={field ? 'Edit Custom Field (Employees)' : 'Add Custom Field (Employees)'}
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="cf-form" loading={formState.isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form id="cf-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <FormError message={formError} />
        <TextField label="Field name" required autoFocus maxLength={60} showCount error={formState.errors.name?.message} {...register('name')} />
        <div className="flex gap-6">
          <Controller control={control} name="active" render={({ field: f }) => <Checkbox label="Active" checked={!!f.value} onChange={(e) => f.onChange(e.target.checked)} />} />
          <Controller control={control} name="required" render={({ field: f }) => <Checkbox label="Required" checked={!!f.value} onChange={(e) => f.onChange(e.target.checked)} />} />
        </div>
        <Controller
          control={control}
          name="type"
          render={({ field: f }) => (
            <Select
              label="Input type"
              value={f.value}
              onValueChange={f.onChange}
              options={CUSTOM_FIELD_TYPES.map((t) => ({ value: t, label: CUSTOM_FIELD_TYPE_LABELS[t] }))}
              disabled={!!field}
              hint={field ? 'The type cannot be changed after the field is created.' : undefined}
              error={formState.errors.type?.message}
            />
          )}
        />
        {type === 'dropdown' && (
          <Controller control={control} name="options" render={({ field: f }) => <OptionsEditor value={f.value ?? []} onChange={f.onChange} error={formState.errors.options?.message ?? formState.errors.options?.root?.message} />} />
        )}
      </form>
    </Modal>
  );
}

export function CustomFieldsSettingsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const q = useCustomFields();
  const save = useSaveCustomField();
  const reorder = useReorderCustomFields();
  const del = useDeleteCustomField();
  const [editing, setEditing] = useState<CustomFieldDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<CustomFieldDTO | null>(null);
  const rows = q.data ?? [];

  const move = async (index: number, dir: -1 | 1) => {
    const ids = rows.map((r) => r.id);
    const j = index + dir;
    [ids[index], ids[j]] = [ids[j]!, ids[index]!];
    try {
      await reorder.mutateAsync(ids);
    } catch (e) {
      toast.error('Could not reorder', (e as Error).message);
    }
  };
  const toggle = async (f: CustomFieldDTO, patch: Partial<Pick<CustomFieldDTO, 'active' | 'required'>>) => {
    try {
      await save.mutateAsync({ id: f.id, input: { name: f.name, type: f.type, options: f.options, active: f.active, required: f.required, ...patch } });
    } catch (e) {
      toast.error('Could not update field', (e as Error).message);
    }
  };

  const columns: ColumnDef<CustomFieldDTO>[] = [
    {
      id: 'sequence',
      header: 'Sequence',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <span className="w-5 tabular-nums">{row.index + 1}</span>
          {canEdit && (
            <>
              <IconButton label={`Move ${row.original.name} up`} icon={<ArrowUp />} variant="ghost" size="sm" disabled={row.index === 0 || reorder.isPending} onClick={() => void move(row.index, -1)} />
              <IconButton label={`Move ${row.original.name} down`} icon={<ArrowDown />} variant="ghost" size="sm" disabled={row.index === rows.length - 1 || reorder.isPending} onClick={() => void move(row.index, 1)} />
            </>
          )}
        </div>
      ),
    },
    { accessorKey: 'name', header: 'Field Name', enableSorting: false, cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
    { id: 'type', header: 'Input Type', enableSorting: false, cell: ({ row }) => CUSTOM_FIELD_TYPE_LABELS[row.original.type] },
    { id: 'values', header: 'Input Value', enableSorting: false, cell: ({ row }) => (row.original.options.length ? <span className="line-clamp-2">{row.original.options.join(', ')}</span> : '—') },
    { id: 'active', header: 'Active', enableSorting: false, cell: ({ row }) => <Switch ariaLabel={`${row.original.name} active`} checked={row.original.active} disabled={!canEdit} onCheckedChange={(v) => void toggle(row.original, { active: v })} /> },
    { id: 'required', header: 'Required', enableSorting: false, cell: ({ row }) => <Switch ariaLabel={`${row.original.name} required`} checked={row.original.required} disabled={!canEdit} onCheckedChange={(v) => void toggle(row.original, { required: v })} /> },
    { id: 'action', header: 'Action', enableSorting: false, cell: ({ row }) => (canEdit ? <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> : null) },
  ];

  return (
    <>
      <SettingsCard
        title="Custom Fields"
        description="Extra details collected for every employee. Active fields appear in the employee form's Custom Fields section."
        actions={
          canEdit && (
            <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
              Add
            </Button>
          )
        }
      >
        <div className="p-2">
          <DataTable caption="Custom fields" columns={columns} data={rows} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} pageSize={50} emptyTitle="No custom fields yet" emptyDescription="Add fields such as blood group or vehicle number." />
        </div>
      </SettingsCard>
      <CustomFieldModal field={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="The field disappears from employee forms and its saved values are no longer shown. To keep the values, make the field inactive instead."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Field deleted');
        }}
      />
    </>
  );
}

/* ================= Site types ================= */

type StIn = z.input<typeof siteTypeInputSchema>;
type StOut = z.output<typeof siteTypeInputSchema>;

export function SiteTypesSettingsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const q = useSiteTypes();
  const save = useSaveSiteType();
  const del = useDeleteSiteType();
  const [editing, setEditing] = useState<SiteTypeDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<SiteTypeDTO | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, reset, setError, formState } = useForm<StIn, unknown, StOut>({ resolver: zodResolver(siteTypeInputSchema) });
  useEffect(() => {
    if (editing !== undefined) {
      setFormError(null);
      reset({ name: editing?.name ?? '' });
    }
  }, [editing, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: editing?.id, input: v });
      toast.success(editing ? 'Site type updated' : 'Site type added', v.name);
      setEditing(undefined);
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name']));
    }
  });

  const columns: ColumnDef<SiteTypeDTO>[] = [
    { accessorKey: 'name', header: 'Site Name', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
    { id: 'created', header: 'Created On', enableSorting: false, cell: ({ row }) => formatDate(row.original.createdAt) },
    { id: 'action', header: 'Action', enableSorting: false, cell: ({ row }) => (canEdit ? <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> : null) },
  ];

  return (
    <>
      <SettingsCard
        title="Site Types"
        description="Categories for sites, such as warehouse or retail store."
        actions={
          canEdit && (
            <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
              Add Site Type
            </Button>
          )
        }
      >
        <div className="p-2">
          <DataTable caption="Site types" pageSize={50} columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} emptyTitle="No site types yet" />
        </div>
      </SettingsCard>
      <Modal
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
        size="sm"
        title={editing ? 'Edit Site Type' : 'Add Site Type'}
        dismissible={!formState.isSubmitting}
        footer={
          <Button type="submit" form="st-form" loading={formState.isSubmitting}>
            Save
          </Button>
        }
      >
        <form id="st-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          <FormError message={formError} />
          <TextField label="Enter Site Type" required autoFocus maxLength={50} showCount hint="This must be between 3 and 50 characters" error={formState.errors.name?.message} {...register('name')} />
        </form>
      </Modal>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="This site type will no longer be available when adding sites."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Site type deleted');
        }}
      />
    </>
  );
}

/* ================= Expense categories ================= */

type EcIn = z.input<typeof expenseCategoryInputSchema>;
type EcOut = z.output<typeof expenseCategoryInputSchema>;

/** Amount input that maps "" ↔ null (no limit). */
function MoneyField({ label, value, onChange, error, currency, hint, placeholder = 'No limit' }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void; error?: string; currency: string; hint?: string; placeholder?: string }) {
  const [text, setText] = useState(value === null || value === undefined ? '' : String(value));
  useEffect(() => setText(value === null || value === undefined ? '' : String(value)), [value]);
  return (
    <TextField
      label={label}
      inputMode="decimal"
      value={text}
      placeholder={placeholder}
      hint={hint}
      leftIcon={<span className="text-xs font-semibold">{currency}</span>}
      error={error}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d.]/g, '');
        setText(t);
        onChange(t === '' ? null : Number(t));
      }}
    />
  );
}

function ExpenseCategoryModal({ category, open, onClose }: { category: ExpenseCategoryDTO | null; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { session } = useAuth();
  const currency = session?.company.currency ?? 'INR';
  const save = useSaveExpenseCategory();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<EcIn, unknown, EcOut>({ resolver: zodResolver(expenseCategoryInputSchema) });
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset(
      category
        ? { name: category.name, active: category.active, enableForAdvances: category.enableForAdvances, perClaimLimit: category.perClaimLimit, monthlyLimit: category.monthlyLimit, receiptRequired: category.receiptRequired, ratePerKm: category.ratePerKm }
        : { name: '', active: true, enableForAdvances: false, perClaimLimit: null, monthlyLimit: null, receiptRequired: false, ratePerKm: null },
    );
  }, [open, category, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: category?.id, input: v });
      toast.success(category ? 'Category updated' : 'Category created', v.name);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'perClaimLimit', 'monthlyLimit', 'ratePerKm']));
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={category ? 'Edit Category' : 'Create Category'}
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="ec-form" loading={formState.isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form id="ec-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <FormError message={formError} />
        <TextField label="Category name" required autoFocus maxLength={60} showCount error={formState.errors.name?.message} {...register('name')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Controller control={control} name="perClaimLimit" render={({ field }) => <MoneyField label="Limit per claim" currency={currency} value={field.value} onChange={field.onChange} error={formState.errors.perClaimLimit?.message} />} />
          <Controller control={control} name="monthlyLimit" render={({ field }) => <MoneyField label="Monthly limit per employee" currency={currency} value={field.value} onChange={field.onChange} error={formState.errors.monthlyLimit?.message} />} />
        </div>
        <Controller
          control={control}
          name="ratePerKm"
          render={({ field }) => (
            <MoneyField
              label="Rate per km"
              currency={currency}
              placeholder="Not paid per km"
              value={field.value}
              onChange={field.onChange}
              hint="Leave blank for claims with an amount. When set, employees enter the distance travelled and the amount is distance × rate."
              error={formState.errors.ratePerKm?.message}
            />
          )}
        />
        <div className="flex flex-col gap-3">
          <Controller control={control} name="receiptRequired" render={({ field }) => <Checkbox label="Receipt photo required" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} />} />
          <Controller control={control} name="enableForAdvances" render={({ field }) => <Checkbox label="Enable for advances" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} />} />
          <Controller control={control} name="active" render={({ field }) => <Checkbox label="Active (employees can claim in this category)" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} />} />
        </div>
      </form>
    </Modal>
  );
}

type ExpenseTab = 'expense' | 'additional';

export function ExpenseSettingsPage() {
  const toast = useToast();
  const { session } = useAuth();
  const currency = session?.company.currency ?? 'INR';
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const q = useExpenseCategories();
  const patch = usePatchExpenseCategory();
  const del = useDeleteExpenseCategory();
  const [editing, setEditing] = useState<ExpenseCategoryDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<ExpenseCategoryDTO | null>(null);
  const [tab, setTab] = useState<ExpenseTab>('expense');

  const setFlag = async (c: ExpenseCategoryDTO, p: { active?: boolean; enableForAdvances?: boolean }) => {
    try {
      await patch.mutateAsync({ id: c.id, patch: p });
    } catch (e) {
      toast.error('Could not update category', (e as Error).message);
    }
  };
  const limit = (n: number | null) => (n === null ? 'No limit' : formatCurrency(n, currency));

  const columns = useMemo<ColumnDef<ExpenseCategoryDTO>[]>(
    () => [
      { accessorKey: 'name', header: 'Category', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
      { id: 'limits', header: 'Limits', enableSorting: false, cell: ({ row }) => (
          <span className="whitespace-nowrap text-xs">
            {limit(row.original.perClaimLimit)} / claim · {limit(row.original.monthlyLimit)} / month
            {row.original.ratePerKm !== null && <span className="block text-ink-muted">{formatCurrency(row.original.ratePerKm, currency)} per km</span>}
          </span>
        ),
      },
      { id: 'created', accessorFn: (r) => r.createdAt, header: 'Created On', cell: ({ row }) => formatDate(row.original.createdAt) },
      { id: 'modified', accessorFn: (r) => r.updatedAt, header: 'Modified On', cell: ({ row }) => formatDate(row.original.updatedAt) },
      {
        id: 'advances',
        header: 'Enable For Advances',
        enableSorting: false,
        cell: ({ row }) => <Switch ariaLabel={`${row.original.name}: enable for advances`} checked={row.original.enableForAdvances} disabled={!canEdit} onCheckedChange={(v) => void setFlag(row.original, { enableForAdvances: v })} />,
      },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <Switch ariaLabel={`${row.original.name}: active`} checked={row.original.active} disabled={!canEdit} onCheckedChange={(v) => void setFlag(row.original, { active: v })} /> },
      { id: 'action', header: 'Action', enableSorting: false, cell: ({ row }) => (canEdit ? <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> : null) },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, currency],
  );

  return (
    <>
      <Card>
        <Tabs<ExpenseTab>
          ariaLabel="Expense settings"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'expense', label: 'Expense' },
            { value: 'additional', label: 'Additional Settings' },
          ]}
          className="px-2"
        />
      </Card>
      {tab === 'additional' ? (
        <ExpenseAdditionalSettings />
      ) : (
      <SettingsCard
        title="Categories & Limits"
        description="Expense categories employees can claim against, with optional per-claim and monthly limits."
        actions={
          canEdit && (
            <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
              Create Category
            </Button>
          )
        }
      >
        <div className="p-2">
          <DataTable caption="Expense categories" pageSize={50} columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} emptyTitle="No categories yet" />
        </div>
      </SettingsCard>
      )}
      <ExpenseCategoryModal category={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="Employees will no longer be able to claim in this category. To keep it for past records, turn its Status off instead."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Category deleted');
        }}
      />
    </>
  );
}

/* ================= API access tokens ================= */

type AkIn = z.input<typeof apiKeyInputSchema>;
type AkOut = z.output<typeof apiKeyInputSchema>;

function NewKeyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateApiKey();
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { register, control, handleSubmit, reset, setError, formState } = useForm<AkIn, unknown, AkOut>({ resolver: zodResolver(apiKeyInputSchema) });
  useEffect(() => {
    if (open) {
      reset({ name: '', modules: [] });
      setFormError(null);
      setCreated(null);
      setCopied(false);
    }
  }, [open, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      const r = await create.mutateAsync(v);
      setCreated(r.key);
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['name', 'modules']));
    }
  });

  if (created)
    return (
      <Modal
        open={open}
        onOpenChange={(o) => !o && onClose()}
        size="lg"
        title="Copy your new key"
        description="This is the only time the full key is shown. Store it somewhere safe. If it is lost, revoke it and create a new one."
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <div className="flex gap-2">
          <input readOnly value={created} aria-label="New API key" onFocus={(e) => e.currentTarget.select()} className="h-9 min-w-0 flex-1 rounded-md border border-line-input bg-gray-50 px-3 font-mono text-xs" />
          <Button
            variant="outline"
            leftIcon={copied ? <Check /> : <Copy />}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(created);
                setCopied(true);
              } catch {
                /* clipboard blocked: the key is selectable */
              }
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="mt-3 text-xs text-ink-muted">
          Use it as <code className="rounded bg-gray-100 px-1">Authorization: Bearer &lt;key&gt;</code>. Keys can read and export the chosen modules; they cannot change data.
        </p>
      </Modal>
    );

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Create New Key"
      description="Read-only access for integrations such as payroll or BI tools."
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="ak-form" loading={formState.isSubmitting}>
            Create key
          </Button>
        </>
      }
    >
      <form id="ak-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <FormError message={formError} />
        <TextField label="Key name" required autoFocus maxLength={60} placeholder="e.g. Payroll sync" error={formState.errors.name?.message} {...register('name')} />
        <Controller
          control={control}
          name="modules"
          render={({ field }) => {
            const value = (field.value ?? []) as ModuleKey[];
            return (
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Modules it can read</legend>
                <div className="grid grid-cols-2 gap-2">
                  {API_KEY_MODULES.map((m) => (
                    <Checkbox key={m} label={MODULE_LABELS[m]} checked={value.includes(m)} onChange={(e) => field.onChange(e.target.checked ? [...value, m] : value.filter((x) => x !== m))} />
                  ))}
                </div>
                {formState.errors.modules?.message && <p className="mt-1 text-xs text-danger-ink">{formState.errors.modules.message}</p>}
              </fieldset>
            );
          }}
        />
      </form>
    </Modal>
  );
}

export function ApiTokensSettingsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const q = useApiKeys();
  const revoke = useRevokeApiKey();
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyDTO | null>(null);

  const columns: ColumnDef<ApiKeyDTO>[] = [
    { accessorKey: 'name', header: 'Key Name', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span> },
    {
      id: 'permissions',
      header: 'Permissions',
      enableSorting: false,
      cell: ({ row }) => (
        <Tooltip content={row.original.modules.map((m) => MODULE_LABELS[m]).join(', ')}>
          <button type="button" className="rounded underline decoration-dotted underline-offset-2">
            {row.original.modules.length} module{row.original.modules.length === 1 ? '' : 's'} (read)
          </button>
        </Tooltip>
      ),
    },
    { id: 'token', header: 'Access Token', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.prefix}••••••••</span> },
    { id: 'created', header: 'Created On', enableSorting: false, cell: ({ row }) => <span>{formatDate(row.original.createdAt)}{row.original.createdBy && <span className="block text-xs text-ink-muted">by {row.original.createdBy}</span>}</span> },
    { id: 'used', header: 'Last Used', enableSorting: false, cell: ({ row }) => (row.original.lastUsedAt ? formatDate(row.original.lastUsedAt, 'dd-MM-yyyy HH:mm') : 'Never') },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      cell: ({ row }) =>
        row.original.revokedAt ? (
          <Badge tone="neutral">Revoked {formatDate(row.original.revokedAt)}</Badge>
        ) : canEdit ? (
          <Button variant="outline" size="sm" className="text-danger-ink" onClick={() => setRevoking(row.original)}>
            Revoke
          </Button>
        ) : (
          <Badge tone="success">Active</Badge>
        ),
    },
  ];

  return (
    <>
      <SettingsCard
        title="API Access Tokens"
        description="Keys let other systems read FieldOps data. They are read-only and limited to the modules you choose."
        actions={
          canEdit && (
            <Button leftIcon={<KeyRound />} onClick={() => setCreating(true)}>
              Create New Key
            </Button>
          )
        }
      >
        <div className="p-2">
          <DataTable pageSize={50} caption="API access tokens" columns={columns} data={q.data ?? []} getRowId={(r) => r.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()} emptyTitle="No keys yet" />
        </div>
      </SettingsCard>
      <NewKeyModal open={creating} onClose={() => setCreating(false)} />
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={`Revoke “${revoking?.name ?? ''}”?`}
        message="Anything using this key stops working immediately. This cannot be undone."
        confirmLabel="Revoke"
        onConfirm={async () => {
          await revoke.mutateAsync(revoking!.id);
          toast.success('Key revoked');
        }}
      />
    </>
  );
}
