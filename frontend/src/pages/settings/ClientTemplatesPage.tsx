import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, MoreVertical, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  clientTemplateInputSchema,
  MAX_TEMPLATE_FIELDS,
  TEMPLATE_FIELD_TYPE_LABELS,
  TEMPLATE_FIELD_TYPES,
  templateMappingInputSchema,
  type ClientTemplateDTO,
  type TemplateFieldType,
  type TemplateMappingDTO,
} from '@fieldops/shared';
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Drawer,
  DropdownMenu,
  IconButton,
  Modal,
  MultiSelect,
  OptionsEditor,
  Select,
  Tabs,
  TextField,
  useToast,
  type ColumnDef,
} from '@/components/ui';
import { usePermissions } from '@/hooks/usePermission';
import { formatDate } from '@/lib/format';
import { ApiError } from '@/services/api';
import { useDeleteClientTemplate, useDeleteTemplateMapping, useClientTemplates, useSaveClientTemplate, useSaveTemplateMapping, useTemplateMappings } from '@/services/fieldSettings';
import { useTeams } from '@/services/organization';
import { SettingsCard } from './AccountModulesPages';

function RowMenu({ name, onEdit, onDelete }: { name: string; onEdit: () => void; onDelete: () => void }) {
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu
        trigger={<IconButton label={`Actions for ${name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
        items={[
          { label: 'Edit', icon: <Pencil />, onSelect: onEdit },
          { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: onDelete },
        ]}
      />
    </div>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
      {message}
    </p>
  );
}

/* ================= Template editor ================= */

interface DraftField {
  key: string;
  label: string;
  type: TemplateFieldType;
  required: boolean;
  options: string[];
}
const newKey = () => `f_${Math.random().toString(36).slice(2, 10)}`;
const blankField = (): DraftField => ({ key: newKey(), label: '', type: 'text', required: false, options: [] });

function TemplateDrawer({ template, open, onClose, readOnly }: { template: ClientTemplateDTO | null; open: boolean; onClose: () => void; readOnly: boolean }) {
  const save = useSaveClientTemplate();
  const toast = useToast();
  const teamsQ = useTeams();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [fields, setFields] = useState<DraftField[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(template?.name ?? '');
    setDescription(template?.description ?? '');
    setTeamIds(template?.teams.map((t) => t.id) ?? []);
    setFields(template ? template.fields.map((f) => ({ ...f })) : [blankField()]);
    setErrors({});
    setFormError(null);
  }, [open, template]);

  const setField = (i: number, patch: Partial<DraftField>) => setFields((fs) => fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const move = (i: number, d: -1 | 1) =>
    setFields((fs) => {
      const next = [...fs];
      [next[i], next[i + d]] = [next[i + d]!, next[i]!];
      return next;
    });

  const submit = async () => {
    setFormError(null);
    const input = { name, description, teamIds, fields };
    const parsed = clientTemplateInputSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync({ id: template?.id, input });
      toast.success(template ? 'Template updated' : 'Template created', name);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setFormError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      width={640}
      title={readOnly ? (template?.name ?? 'Template') : template ? 'Edit Client Template' : 'New Client Template'}
      description="Extra fields filled in for clients that use this template."
      footer={
        readOnly ? (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} loading={save.isPending}>
              Save
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={formError} />
        <TextField label="Template name" required maxLength={60} showCount value={name} onChange={(e) => setName(e.target.value)} error={errors.name} disabled={readOnly} />
        <TextField label="Description" maxLength={255} value={description} onChange={(e) => setDescription(e.target.value)} error={errors.description} disabled={readOnly} />
        <div>
          <MultiSelect label="Teams that can use it" value={teamIds} onChange={readOnly ? () => undefined : setTeamIds} options={(teamsQ.data ?? []).map((t) => ({ value: t.id, label: t.name }))} placeholder="All teams" />
          <p className="mt-1 text-xs text-ink-muted">Leave empty for every team.</p>
        </div>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium">
            Fields <span className="font-normal text-ink-muted">({fields.length}/{MAX_TEMPLATE_FIELDS})</span>
          </legend>
          {errors.fields && <p className="text-xs text-danger-ink">{errors.fields}</p>}
          {fields.map((f, i) => (
            <div key={f.key} className="rounded-md border border-line p-3">
              <div className="flex flex-wrap items-start gap-2">
                <TextField
                  label={`Field ${i + 1} name`}
                  required
                  maxLength={60}
                  value={f.label}
                  onChange={(e) => setField(i, { label: e.target.value })}
                  error={errors[`fields.${i}.label`]}
                  containerClassName="min-w-48 flex-1"
                  disabled={readOnly}
                />
                <Select<TemplateFieldType>
                  label="Type"
                  value={f.type}
                  onValueChange={(t) => setField(i, { type: t, options: t === 'dropdown' ? (f.options.length ? f.options : ['', '']) : [] })}
                  options={TEMPLATE_FIELD_TYPES.map((t) => ({ value: t, label: TEMPLATE_FIELD_TYPE_LABELS[t] }))}
                  containerClassName="w-36"
                  disabled={readOnly}
                />
                {!readOnly && (
                  <div className="mt-6 flex items-center gap-0.5">
                    <IconButton label={`Move ${f.label || `field ${i + 1}`} up`} icon={<ArrowUp />} variant="ghost" size="sm" disabled={i === 0} onClick={() => move(i, -1)} />
                    <IconButton label={`Move ${f.label || `field ${i + 1}`} down`} icon={<ArrowDown />} variant="ghost" size="sm" disabled={i === fields.length - 1} onClick={() => move(i, 1)} />
                    <IconButton label={`Remove ${f.label || `field ${i + 1}`}`} icon={<X />} variant="ghost" size="sm" disabled={fields.length === 1} onClick={() => setFields((fs) => fs.filter((_, j) => j !== i))} />
                  </div>
                )}
              </div>
              <div className="mt-2">
                <Checkbox label="Required" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} disabled={readOnly} />
              </div>
              {f.type === 'dropdown' && (
                <div className="mt-2">
                  <OptionsEditor value={f.options} onChange={(o) => setField(i, { options: o })} error={errors[`fields.${i}.options`]} disabled={readOnly} />
                </div>
              )}
            </div>
          ))}
          {!readOnly && fields.length < MAX_TEMPLATE_FIELDS && (
            <Button variant="outline" leftIcon={<Plus />} onClick={() => setFields((fs) => [...fs, blankField()])} className="self-start">
              Add field
            </Button>
          )}
        </fieldset>
        {template && !readOnly && <p className="text-xs text-ink-muted">Changes apply to clients the next time they are saved. Removed fields stop showing on clients.</p>}
      </div>
    </Drawer>
  );
}

/* ================= Mapping editor ================= */

const NONE = '__none';

function MappingModal({ mapping, templates, open, onClose }: { mapping: TemplateMappingDTO | null; templates: ClientTemplateDTO[]; open: boolean; onClose: () => void }) {
  const save = useSaveTemplateMapping();
  const toast = useToast();
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [fieldMap, setFieldMap] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setSourceId(mapping?.source.id ?? '');
    setTargetId(mapping?.target.id ?? '');
    setFieldMap(mapping?.fieldMap ?? {});
    setErrors({});
    setFormError(null);
  }, [open, mapping]);

  const source = templates.find((t) => t.id === sourceId);
  const target = templates.find((t) => t.id === targetId);
  const options = templates.map((t) => ({ value: t.id, label: t.name }));

  const submit = async () => {
    setFormError(null);
    const input = { sourceTemplateId: sourceId, targetTemplateId: targetId, fieldMap: Object.fromEntries(Object.entries(fieldMap).filter(([, v]) => v)) };
    const parsed = templateMappingInputSchema.safeParse(input);
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
    setErrors({});
    try {
      await save.mutateAsync({ id: mapping?.id, input });
      toast.success(mapping ? 'Mapping updated' : 'Mapping created');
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
      size="lg"
      title={mapping ? 'Edit Template Mapping' : 'New Template Mapping'}
      description="When a client is converted from the source template to the target, each target field is filled from the chosen source field."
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
        <FormError message={formError} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label="Source template" required value={sourceId || undefined} onValueChange={(v) => (setSourceId(v), setFieldMap({}))} options={options} disabled={!!mapping} error={errors.sourceTemplateId} />
          <Select label="Target template" required value={targetId || undefined} onValueChange={(v) => (setTargetId(v), setFieldMap({}))} options={options.filter((o) => o.value !== sourceId)} disabled={!!mapping} error={errors.targetTemplateId} />
        </div>
        {source && target && (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">Fields</p>
            {target.fields.map((f) => (
              <div key={f.key} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-2">
                <span className="text-sm">
                  {f.label} <span className="text-xs text-ink-muted">({TEMPLATE_FIELD_TYPE_LABELS[f.type]}{f.required ? ', required' : ''})</span>
                </span>
                <Select
                  ariaLabel={`Source for ${f.label}`}
                  value={fieldMap[f.key] || NONE}
                  onValueChange={(v) => setFieldMap((m) => ({ ...m, [f.key]: v === NONE ? '' : v }))}
                  options={[{ value: NONE, label: '— Not mapped —' }, ...source.fields.filter((s) => f.type === 'text' || s.type === f.type).map((s) => ({ value: s.key, label: s.label }))]}
                  error={errors[`fieldMap.${f.key}`]}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ================= Page ================= */

type Tab = 'templates' | 'mappings';

export default function ClientTemplatesSettingsPage() {
  const { can } = usePermissions();
  const canEdit = can('settings:edit');
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('templates');
  const templatesQ = useClientTemplates();
  const mappingsQ = useTemplateMappings();
  const delTemplate = useDeleteClientTemplate();
  const delMapping = useDeleteTemplateMapping();
  const [editing, setEditing] = useState<ClientTemplateDTO | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<ClientTemplateDTO | null>(null);
  const [editingMap, setEditingMap] = useState<TemplateMappingDTO | null | undefined>(undefined);
  const [deletingMap, setDeletingMap] = useState<TemplateMappingDTO | null>(null);
  const templates = useMemo(() => templatesQ.data ?? [], [templatesQ.data]);

  const templateColumns: ColumnDef<ClientTemplateDTO>[] = [
    { accessorKey: 'name', header: 'Template', cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}{row.original.description && <span className="block text-xs font-normal text-ink-muted">{row.original.description}</span>}</span> },
    { id: 'fields', header: 'Fields', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2">{row.original.fields.map((f) => f.label).join(', ')}</span> },
    { id: 'teams', header: 'Teams', enableSorting: false, cell: ({ row }) => (row.original.teams.length ? row.original.teams.map((t) => t.name).join(', ') : <Badge tone="neutral">All teams</Badge>) },
    { id: 'clients', header: 'Clients', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{row.original.clientCount}</span> },
    { id: 'updated', header: 'Last Updated', enableSorting: false, cell: ({ row }) => <span>{formatDate(row.original.updatedAt)}{row.original.updatedBy && <span className="block text-xs text-ink-muted">by {row.original.updatedBy}</span>}</span> },
    { id: 'actions', header: 'Actions', enableSorting: false, cell: ({ row }) => (canEdit ? <RowMenu name={row.original.name} onEdit={() => setEditing(row.original)} onDelete={() => setDeleting(row.original)} /> : null) },
  ];
  const mappingColumns: ColumnDef<TemplateMappingDTO>[] = [
    { id: 'source', header: 'From template', enableSorting: false, cell: ({ row }) => <span className="font-medium text-ink">{row.original.source.name}</span> },
    { id: 'target', header: 'To template', enableSorting: false, cell: ({ row }) => <span className="font-medium text-ink">{row.original.target.name}</span> },
    { id: 'mapped', header: 'Mapped fields', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{Object.keys(row.original.fieldMap).length}</span> },
    { id: 'unmapped', header: 'Not mapped', enableSorting: false, cell: ({ row }) => (row.original.unmapped.length ? <span className="line-clamp-2 text-ink-muted">{row.original.unmapped.join(', ')}</span> : '—') },
    { id: 'updated', header: 'Last Updated', enableSorting: false, cell: ({ row }) => <span>{formatDate(row.original.updatedAt)}{row.original.updatedBy && <span className="block text-xs text-ink-muted">by {row.original.updatedBy}</span>}</span> },
    { id: 'actions', header: 'Actions', enableSorting: false, cell: ({ row }) => (canEdit ? <RowMenu name={`${row.original.source.name} to ${row.original.target.name}`} onEdit={() => setEditingMap(row.original)} onDelete={() => setDeletingMap(row.original)} /> : null) },
  ];

  return (
    <>
      <SettingsCard
        title="Client Templates"
        description="Templates add extra fields to clients (for example GST number or store size). Mappings let a client move from one template to another and keep its values (Clients → edit → Convert template)."
        actions={
          canEdit &&
          (tab === 'templates' ? (
            <Button leftIcon={<Plus />} onClick={() => setEditing(null)}>
              New Template
            </Button>
          ) : (
            <Button leftIcon={<Plus />} onClick={() => setEditingMap(null)} disabled={templates.length < 2}>
              New Mapping
            </Button>
          ))
        }
      >
        <div className="px-5 pt-3">
          <Tabs<Tab>
            ariaLabel="Client template sections"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'templates', label: 'Templates' },
              { value: 'mappings', label: 'Mapping' },
            ]}
          />
        </div>
        <div className="p-2">
          {tab === 'templates' ? (
            <DataTable
              caption="Client templates"
              columns={templateColumns}
              data={templates}
              getRowId={(r) => r.id}
              loading={templatesQ.isPending}
              error={templatesQ.error}
              onRetry={() => void templatesQ.refetch()}
              onRowClick={(r) => setEditing(r)}
              pageSize={50}
              emptyTitle="No client templates yet"
              emptyDescription="Create a template to collect extra details for clients."
            />
          ) : (
            <DataTable
              caption="Template mappings"
              columns={mappingColumns}
              data={mappingsQ.data ?? []}
              getRowId={(r) => r.id}
              loading={mappingsQ.isPending}
              error={mappingsQ.error}
              onRetry={() => void mappingsQ.refetch()}
              pageSize={50}
              emptyTitle="No mappings yet"
              emptyDescription={templates.length < 2 ? 'Create at least two templates to map one to another.' : 'Add a mapping to convert clients between templates.'}
            />
          )}
        </div>
      </SettingsCard>
      <TemplateDrawer template={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} readOnly={!canEdit} />
      <MappingModal mapping={editingMap ?? null} templates={templates} open={editingMap !== undefined} onClose={() => setEditingMap(undefined)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message={deleting?.clientCount ? `${deleting.clientCount} client(s) use this template, so it cannot be deleted until their template is changed.` : 'The template and its mappings are removed.'}
        confirmLabel="Delete"
        onConfirm={async () => {
          try {
            await delTemplate.mutateAsync(deleting!.id);
            toast.success('Template deleted');
          } catch (e) {
            toast.error('Could not delete the template', e instanceof ApiError ? e.message : undefined);
          }
        }}
      />
      <ConfirmDialog
        open={!!deletingMap}
        onOpenChange={(o) => !o && setDeletingMap(null)}
        title="Delete this mapping?"
        message={deletingMap ? `Clients can no longer be converted from ${deletingMap.source.name} to ${deletingMap.target.name}.` : ''}
        confirmLabel="Delete"
        onConfirm={async () => {
          await delMapping.mutateAsync(deletingMap!.id);
          toast.success('Mapping deleted');
        }}
      />
    </>
  );
}
