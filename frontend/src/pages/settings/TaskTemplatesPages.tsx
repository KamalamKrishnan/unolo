import { useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate, useParams } from 'react-router-dom';
import { Controller, useFieldArray, useForm, useWatch, type Control, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Calendar,
  CheckSquare,
  Clock,
  Copy,
  FileUp,
  Hash,
  Image as ImageIcon,
  List,
  MapPin,
  MoreVertical,
  Pencil,
  Phone,
  Plus,
  Trash2,
  Navigation,
  type LucideIcon,
} from 'lucide-react';
import { TASK_FIELD_TYPE_LABELS, TASK_FIELD_TYPES, taskTemplateInputSchema, type TaskFieldType, type TaskTemplateDTO, type TaskTemplateSummaryDTO } from '@fieldops/shared';
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DropdownMenu,
  ErrorState,
  IconButton,
  MultiSelect,
  OptionsEditor,
  PageHeader,
  SearchInput,
  Skeleton,
  Switch,
  TextareaField,
  TextField,
  useToast,
  type ColumnDef,
} from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useOrgOptions } from '@/services/organization';
import { useDeleteTaskTemplate, useSaveTaskTemplate, useTaskTemplate, useTaskTemplates, useToggleTaskTemplate } from '@/services/settings';

const FIELD_ICONS: Record<TaskFieldType, LucideIcon> = {
  text: AlignLeft,
  number: Hash,
  date: Calendar,
  time: Clock,
  dropdown: List,
  checkbox: CheckSquare,
  contact: Phone,
  address: MapPin,
  image: ImageIcon,
  file: FileUp,
  location: Navigation,
};

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

/* ================= List ================= */

export function TaskTemplatesSettingsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const [search, setSearch] = useState('');
  const q = useTaskTemplates(search);
  const toggle = useToggleTaskTemplate();
  const del = useDeleteTaskTemplate();
  const [deleting, setDeleting] = useState<TaskTemplateSummaryDTO | null>(null);

  const columns = useMemo<ColumnDef<TaskTemplateSummaryDTO>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Name',
        cell: ({ row }) => (
          <div>
            <p className="font-medium text-ink">{row.original.name}</p>
            <p className="text-xs text-ink-muted">{row.original.fieldCount} field{row.original.fieldCount === 1 ? '' : 's'}</p>
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <Switch
              ariaLabel={`${row.original.name} active`}
              checked={row.original.active}
              disabled={!canEdit}
              onCheckedChange={async (active) => {
                try {
                  await toggle.mutateAsync({ id: row.original.id, active });
                } catch (e) {
                  toast.error('Could not update template', (e as Error).message);
                }
              }}
            />
          </div>
        ),
      },
      { id: 'teams', header: 'Team Visibility', enableSorting: false, cell: ({ row }) => (row.original.teams.length ? <span className="line-clamp-2">{row.original.teams.map((t) => t.name).join(', ')}</span> : 'All teams') },
      { id: 'created', accessorFn: (r) => r.createdAt, header: 'Created on', cell: ({ row }) => formatDate(row.original.createdAt) },
      { id: 'createdBy', header: 'Created By', enableSorting: false, cell: ({ row }) => row.original.createdBy ?? '—' },
      { id: 'updatedBy', header: 'Last Modified By', enableSorting: false, cell: ({ row }) => row.original.updatedBy ?? '—' },
      {
        id: 'action',
        header: 'Action',
        enableSorting: false,
        cell: ({ row }) =>
          canEdit ? (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${row.original.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  { label: 'Edit', icon: <Pencil />, onSelect: () => navigate(`/settings/tasks/${row.original.id}`) },
                  { label: 'Duplicate', icon: <Copy />, onSelect: () => navigate(`/settings/tasks/new?from=${row.original.id}`) },
                  { type: 'separator' },
                  { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(row.original) },
                ]}
              />
            </div>
          ) : null,
      },
    ],
    [canEdit, navigate, toast, toggle],
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-white px-4 py-2">
        <h1 className="text-lg font-medium">
          Task Templates <span className="tabular-nums">({q.data?.length ?? '…'})</span>
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Search Here.." label="Search task templates" className="w-full sm:w-64" />
          {canEdit && (
            <Button leftIcon={<Plus />} onClick={() => navigate('/settings/tasks/new')}>
              Create Task Template
            </Button>
          )}
        </div>
      </div>
      <DataTable
        pageSize={50}
        caption="Task templates"
        columns={columns}
        data={q.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        onRowClick={(r) => navigate(`/settings/tasks/${r.id}`)}
        emptyTitle={search ? 'No templates match' : 'No task templates yet'}
        emptyDescription={search ? undefined : 'Templates define the form employees fill in when they complete a task.'}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="Employees will no longer be able to use this form. To keep it for past tasks, switch its Status off instead."
        confirmLabel="Delete"
        onConfirm={async () => {
          await del.mutateAsync(deleting!.id);
          toast.success('Template deleted');
        }}
      />
    </>
  );
}

/* ================= Builder ================= */

type FormIn = z.input<typeof taskTemplateInputSchema>;
type FormOut = z.output<typeof taskTemplateInputSchema>;

const emptyTemplate = (): FormIn => ({ name: '', description: '', active: true, teamIds: [], sections: [{ id: newId(), title: 'Section 1', fields: [] }] });
const fromDTO = (t: TaskTemplateDTO, copy = false): FormIn => ({
  name: copy ? `${t.name} (copy)` : t.name,
  description: t.description ?? '',
  active: t.active,
  teamIds: t.teamIds,
  sections: t.sections.map((s) => ({ id: copy ? newId() : s.id, title: s.title, fields: s.fields.map((f) => ({ ...f, id: copy ? newId() : f.id })) })),
});

function SectionEditor({
  index,
  count,
  control,
  register,
  errors,
  selected,
  onSelect,
  onMove,
  onRemove,
  readOnly,
  registry,
}: {
  registry: AppendRegistry;
  index: number;
  count: number;
  control: Control<FormIn, unknown, FormOut>;
  register: UseFormRegister<FormIn>;
  errors: FieldErrors<FormIn>;
  selected: boolean;
  onSelect: () => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  readOnly: boolean;
}) {
  const fields = useFieldArray({ control, name: `sections.${index}.fields` });
  const watched = useWatch({ control, name: `sections.${index}.fields` });
  const sectionErr = errors.sections?.[index];

  return (
    <Card className={cn('p-4 transition-shadow', selected && 'ring-2 ring-primary/40')} onClick={onSelect}>
      <div className="mb-3 flex items-start gap-2">
        <TextField aria-label={`Section ${index + 1} name`} containerClassName="flex-1" maxLength={60} error={sectionErr?.title?.message} disabled={readOnly} {...register(`sections.${index}.title`)} />
        {!readOnly && (
          <>
            <IconButton label={`Move section ${index + 1} up`} icon={<ArrowUp />} variant="ghost" size="sm" disabled={index === 0} onClick={() => onMove(-1)} />
            <IconButton label={`Move section ${index + 1} down`} icon={<ArrowDown />} variant="ghost" size="sm" disabled={index === count - 1} onClick={() => onMove(1)} />
            <IconButton label={`Delete section ${index + 1}`} icon={<Trash2 />} variant="ghost" size="sm" disabled={count === 1} onClick={onRemove} />
          </>
        )}
      </div>
      {fields.fields.length === 0 && <p className="rounded-lg border border-dashed border-line-input px-4 py-6 text-center text-sm text-ink-muted">{selected ? 'Add fields from the list on the left.' : 'Select this section, then add fields from the list on the left.'}</p>}
      <ol className="flex flex-col gap-3">
        {fields.fields.map((f, fi) => {
          const type = (watched?.[fi]?.type ?? f.type) as TaskFieldType;
          const Icon = FIELD_ICONS[type];
          const fErr = sectionErr?.fields?.[fi];
          return (
            <li key={f.id} className="rounded-lg border border-line bg-gray-50/60 p-3">
              <div className="flex flex-wrap items-start gap-2">
                <span className="mt-2 inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-info-soft px-2.5 text-xs font-medium text-info-ink">
                  <Icon aria-hidden className="h-3.5 w-3.5" />
                  {TASK_FIELD_TYPE_LABELS[type]}
                </span>
                <TextField
                  aria-label={`Field ${fi + 1} name`}
                  placeholder="Enter Field Name *"
                  containerClassName="min-w-[180px] flex-1"
                  maxLength={60}
                  error={fErr?.label?.message}
                  disabled={readOnly}
                  {...register(`sections.${index}.fields.${fi}.label`)}
                />
                <Controller
                  control={control}
                  name={`sections.${index}.fields.${fi}.required`}
                  render={({ field }) => <Checkbox label="Required" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} disabled={readOnly} className="mt-2.5" />}
                />
                {!readOnly && (
                  <div className="flex">
                    <IconButton label={`Move field ${fi + 1} up`} icon={<ArrowUp />} variant="ghost" size="sm" disabled={fi === 0} onClick={() => fields.move(fi, fi - 1)} />
                    <IconButton label={`Move field ${fi + 1} down`} icon={<ArrowDown />} variant="ghost" size="sm" disabled={fi === fields.fields.length - 1} onClick={() => fields.move(fi, fi + 1)} />
                    <IconButton label={`Delete field ${fi + 1}`} icon={<Trash2 />} variant="ghost" size="sm" onClick={() => fields.remove(fi)} />
                  </div>
                )}
              </div>
              {(type === 'dropdown' || type === 'checkbox') && (
                <div className="mt-3 pl-1">
                  <Controller
                    control={control}
                    name={`sections.${index}.fields.${fi}.options`}
                    render={({ field }) => <OptionsEditor value={field.value ?? []} onChange={field.onChange} error={fErr?.options?.message ?? fErr?.options?.root?.message} disabled={readOnly} />}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {/* Exposed for the palette: appending goes through this hidden handle. */}
      <SectionAppendHandle index={index} registry={registry} append={(type) => fields.append({ id: newId(), label: '', type, required: false, options: type === 'dropdown' || type === 'checkbox' ? ['Option 1'] : [] })} />
    </Card>
  );
}

type AppendRegistry = Map<number, (type: TaskFieldType) => void>;

/** Lets the palette add a field to the selected section without lifting each section's nested field array. */
function SectionAppendHandle({ index, append, registry }: { index: number; append: (type: TaskFieldType) => void; registry: AppendRegistry }) {
  const ref = useRef(append);
  ref.current = append;
  useEffect(() => {
    registry.set(index, (t) => ref.current(t));
    return () => {
      registry.delete(index);
    };
  }, [index, registry]);
  return null;
}

export function TaskTemplateBuilderPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const sourceId = isNew ? new URLSearchParams(location.search).get('from') ?? undefined : undefined;
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = usePermissions();
  const readOnly = !can('settings:edit');
  const existing = useTaskTemplate(isNew ? sourceId : id);
  const options = useOrgOptions();
  const save = useSaveTaskTemplate();
  const [selected, setSelected] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const leaving = useRef(false);
  const appendRegistry = useRef<AppendRegistry>(new Map()).current;

  const form = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(taskTemplateInputSchema), defaultValues: emptyTemplate() });
  const { control, register, handleSubmit, reset, setError, formState } = form;
  const sections = useFieldArray({ control, name: 'sections' });

  const loaded = useRef<string | null>(null);
  useEffect(() => {
    if (existing.data && loaded.current !== existing.data.id) {
      loaded.current = existing.data.id;
      reset(fromDTO(existing.data, isNew));
    }
  }, [existing.data, isNew, reset]);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => formState.isDirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname);

  const onSubmit = handleSubmit(
    async (v) => {
      setFormError(null);
      try {
        const saved = await save.mutateAsync({ id: isNew ? undefined : id, input: v });
        leaving.current = true;
        toast.success(isNew ? 'Task template created' : 'Task template saved', saved.name);
        navigate('/settings/tasks');
      } catch (e) {
        setFormError(applyApiErrors(e, setError, ['name', 'description', 'teamIds', 'sections']));
      }
    },
    () => setFormError('Some fields need attention. Check the highlighted fields below.'),
  );

  const addField = (type: TaskFieldType) => {
    const target = Math.min(selected, sections.fields.length - 1);
    appendRegistry.get(target)?.(type);
  };

  if ((!isNew || sourceId) && existing.isPending) return <Skeleton className="m-2 h-96 rounded-card" />;
  if (!isNew && existing.error)
    return (
      <Card className="m-2">
        <ErrorState title="Couldn't load this template" description={existing.error.message} onRetry={() => void existing.refetch()} />
      </Card>
    );

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-w-0 flex-col gap-2">
      <PageHeader
        backTo="/settings/tasks"
        backLabel="Back to task templates"
        title={isNew ? 'New task template' : 'Edit Custom Task'}
        subtitle="The form employees fill in when they complete this kind of task."
        actions={
          !readOnly && (
            <Button type="submit" loading={formState.isSubmitting}>
              Save
            </Button>
          )
        }
      />
      {formError && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
          {formError}
        </p>
      )}
      <div className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-start">
        {!readOnly && (
          <Card className="w-full shrink-0 p-3 lg:sticky lg:top-2 lg:w-[220px]">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Fields</p>
            <p className="mb-3 text-xs text-ink-muted">Adds to section {Math.min(selected, sections.fields.length - 1) + 1}.</p>
            <div className="relative grid grid-cols-2 gap-2 lg:grid-cols-1">
              {TASK_FIELD_TYPES.map((t) => {
                const Icon = FIELD_ICONS[t];
                return (
                  <button key={t} type="button" onClick={() => addField(t)} className="flex h-9 items-center gap-2 rounded-lg border border-line-input bg-white px-3 text-left text-sm hover:border-primary hover:text-primary">
                    <Icon aria-hidden className="h-4 w-4" />
                    {TASK_FIELD_TYPE_LABELS[t]}
                  </button>
                );
              })}
            </div>
          </Card>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Card className="p-4">
            <h2 className="mb-3 text-base font-medium">Settings</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <TextField label="Task name" required placeholder="Enter Task Name" maxLength={80} error={formState.errors.name?.message} disabled={readOnly} {...register('name')} />
              <Controller
                control={control}
                name="teamIds"
                render={({ field }) => (
                  <MultiSelect label="Team visibility" placeholder="All teams" value={field.value ?? []} onChange={field.onChange} options={(options.data?.teams ?? []).map((t) => ({ value: t.id, label: t.name }))} />
                )}
              />
              <TextareaField label="Description" rows={2} maxLength={255} showCount containerClassName="md:col-span-2" disabled={readOnly} {...register('description')} />
              <Controller
                control={control}
                name="active"
                render={({ field }) => <Switch label="Active (employees can use this form)" checked={!!field.value} onCheckedChange={field.onChange} disabled={readOnly} />}
              />
            </div>
          </Card>
          {formState.errors.sections?.message && <p className="px-1 text-sm text-danger-ink">{formState.errors.sections.message}</p>}
          {formState.errors.sections?.root?.message && <p className="px-1 text-sm text-danger-ink">{formState.errors.sections.root.message}</p>}
          {sections.fields.map((s, i) => (
            <SectionEditor
              key={s.id}
              index={i}
              count={sections.fields.length}
              control={control}
              register={register}
              errors={formState.errors}
              selected={selected === i}
              onSelect={() => setSelected(i)}
              onMove={(dir) => {
                sections.move(i, i + dir);
                setSelected(i + dir);
              }}
              onRemove={() => {
                sections.remove(i);
                setSelected(0);
              }}
              readOnly={readOnly}
              registry={appendRegistry}
            />
          ))}
          {!readOnly && (
            <Button
              variant="outline"
              leftIcon={<Plus />}
              className="self-start"
              disabled={sections.fields.length >= 20}
              onClick={() => {
                sections.append({ id: newId(), title: `Section ${sections.fields.length + 1}`, fields: [] });
                setSelected(sections.fields.length);
              }}
            >
              Add Section
            </Button>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.state === 'blocked' && blocker.reset()}
        title="Discard unsaved changes?"
        message="You have changes to this template that haven't been saved."
        confirmLabel="Discard"
        tone="warning"
        onConfirm={() => {
          if (blocker.state === 'blocked') blocker.proceed();
        }}
      />
    </form>
  );
}
