import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, FolderInput, FolderOpen, FolderPlus, MoreVertical, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import { reportDef, type CustomReportDTO, type RangePreset, type ReportFilters, type ReportFolderDTO, type ReportFormat } from '@fieldops/shared';
import { Button, Card, Checkbox, ConfirmDialog, DataTable, DropdownMenu, IconButton, Modal, SearchInput, Select, TextareaField, TextField, useToast, type ColumnDef } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { stamp } from '@/components/orders';
import { DownloadReportModal, EMPTY_FILTERS, errorsOf, fittingPreset, FormatField, FormError, PresetSelect, ReportFilterFields } from '@/components/reports';
import { usePermissions } from '@/hooks/usePermission';
import { ApiError } from '@/services/api';
import {
  downloadCustomReport,
  useCustomReports,
  useDeleteCustomReport,
  useDeleteFolder,
  useMoveCustomReport,
  useReorderFolders,
  useReportCatalogue,
  useReportOptions,
  useSaveCustomReport,
  useSaveFolder,
} from '@/services/reports';

const ALL = 'all';
const NONE = 'none';

/* ------------------------------------------------------------------ */
/* Create / edit                                                       */
/* ------------------------------------------------------------------ */

interface FormState {
  name: string;
  description: string;
  folderId: string;
  report: string;
  columns: string[];
  filters: ReportFilters;
  range: RangePreset;
  format: ReportFormat;
}

function CustomReportModal({ open, editing, folders, defaultFolder, onClose }: { open: boolean; editing: CustomReportDTO | null; folders: ReportFolderDTO[]; defaultFolder: string | null; onClose: () => void }) {
  const toast = useToast();
  const catalogue = useReportCatalogue();
  const options = useReportOptions();
  const save = useSaveCustomReport();
  const [f, setF] = useState<FormState>({ name: '', description: '', folderId: NONE, report: '', columns: [], filters: EMPTY_FILTERS, range: 'last7', format: 'xlsx' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setErrors({});
    setF(
      editing
        ? { name: editing.name, description: editing.description ?? '', folderId: editing.folderId ?? NONE, report: editing.report, columns: editing.columns, filters: { teamId: editing.teamId, employeeId: editing.employeeId, status: editing.status }, range: editing.range, format: editing.format }
        : { name: '', description: '', folderId: defaultFolder ?? NONE, report: '', columns: [], filters: EMPTY_FILTERS, range: 'last7', format: 'xlsx' },
    );
  }, [open, editing, defaultFolder]);

  const runnable = (catalogue.data ?? []).filter((d) => !d.unavailable);
  const def = runnable.find((d) => d.key === f.report);
  const set = (patch: Partial<FormState>) => setF((cur) => ({ ...cur, ...patch }));
  const toggle = (key: string, on: boolean) => set({ columns: on ? [...f.columns, key] : f.columns.filter((c) => c !== key) });
  const move = (i: number, by: number) => {
    const next = [...f.columns];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    set({ columns: next });
  };

  const submit = async () => {
    setErrors({});
    try {
      const r = await save.mutateAsync({
        id: editing?.id,
        input: { name: f.name, description: f.description || null, folderId: f.folderId === NONE ? null : f.folderId, report: f.report, columns: f.columns, ...f.filters, range: f.range, format: f.format },
      });
      toast.success(editing ? 'Report saved' : 'Report created', r.name);
      onClose();
    } catch (e) {
      setErrors(errorsOf(e));
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={editing ? 'Edit custom report' : 'Create custom report'}
      description="Choose a report, the columns to include and the filters to keep. Each download uses the downloader’s own access."
      size="xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending}>
            {editing ? 'Save' : 'Create Report'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={errors.form} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Report name" required maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
          <Select label="Folder" value={f.folderId} onValueChange={(folderId) => set({ folderId })} options={[{ value: NONE, label: 'Uncategorised' }, ...folders.map((x) => ({ value: x.id, label: x.name }))]} error={errors.folderId} />
        </div>
        <TextareaField label="Description" maxLength={255} rows={2} value={f.description} onChange={(e) => set({ description: e.target.value })} error={errors.description} />
        <Select
          label="Based on"
          required
          placeholder="Choose a report"
          value={f.report || undefined}
          onValueChange={(report) => {
            const d = runnable.find((x) => x.key === report);
            set({ report, columns: d?.columns.map((c) => c.key) ?? [], filters: EMPTY_FILTERS, range: fittingPreset(d, f.range) });
          }}
          options={runnable.map((d) => ({ value: d.key, label: d.title }))}
          error={errors.report}
        />
        {def && (
          <>
            <fieldset className="rounded-card border border-line p-3">
              <legend className="px-1 text-sm font-medium">
                Columns <span className="font-normal text-ink-muted">({f.columns.length} of {def.columns.length}, in file order)</span>
              </legend>
              <div className="mb-2 flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => set({ columns: def.columns.map((c) => c.key) })}>
                  Select all
                </Button>
                <Button size="sm" variant="ghost" onClick={() => set({ columns: [] })}>
                  Clear
                </Button>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  {def.columns.map((c) => (
                    <Checkbox key={c.key} label={c.header} checked={f.columns.includes(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} />
                  ))}
                </div>
                <ol className="flex flex-col gap-1" aria-label="Column order">
                  {f.columns.map((k, i) => (
                    <li key={k} className="flex items-center justify-between gap-2 rounded-md bg-canvas px-2 py-1 text-sm">
                      <span className="truncate">
                        {i + 1}. {def.columns.find((c) => c.key === k)?.header}
                      </span>
                      <span className="flex shrink-0">
                        <IconButton size="sm" variant="ghost" label={`Move ${def.columns.find((c) => c.key === k)?.header} up`} icon={<ArrowUp />} disabled={i === 0} onClick={() => move(i, -1)} />
                        <IconButton size="sm" variant="ghost" label={`Move ${def.columns.find((c) => c.key === k)?.header} down`} icon={<ArrowDown />} disabled={i === f.columns.length - 1} onClick={() => move(i, 1)} />
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
              {errors.columns && <p className="mt-2 text-xs text-danger-ink">{errors.columns}</p>}
            </fieldset>
            <ReportFilterFields def={def} value={f.filters} onChange={(filters) => set({ filters })} options={options.data} errors={errors} />
            <div className="grid gap-4 sm:grid-cols-2">
              <PresetSelect def={def} value={f.range} onChange={(range) => set({ range })} error={errors.range} label="Default period" />
              <FormatField value={f.format} onChange={(format) => set({ format })} />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Folder name, move                                                   */
/* ------------------------------------------------------------------ */

function FolderModal({ open, folder, onClose }: { open: boolean; folder: ReportFolderDTO | null; onClose: () => void }) {
  const toast = useToast();
  const save = useSaveFolder();
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) {
      setName(folder?.name ?? '');
      setErrors({});
    }
  }, [open, folder]);
  const submit = async () => {
    try {
      await save.mutateAsync({ id: folder?.id, name });
      toast.success(folder ? 'Folder renamed' : 'Folder added', name.trim());
      onClose();
    } catch (e) {
      setErrors(errorsOf(e));
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={folder ? 'Rename folder' : 'Add folder'}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending}>
            {folder ? 'Rename' : 'Add Folder'}
          </Button>
        </>
      }
    >
      <FormError message={errors.form} />
      <TextField label="Folder name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} onKeyDown={(e) => e.key === 'Enter' && void submit()} />
    </Modal>
  );
}

function MoveModal({ report, folders, onClose }: { report: CustomReportDTO | null; folders: ReportFolderDTO[]; onClose: () => void }) {
  const toast = useToast();
  const move = useMoveCustomReport();
  const [folderId, setFolderId] = useState(NONE);
  useEffect(() => setFolderId(report?.folderId ?? NONE), [report]);
  return (
    <Modal
      open={!!report}
      onOpenChange={(o) => !o && !move.isPending && onClose()}
      title="Move report"
      description={report?.name}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={move.isPending}>
            Cancel
          </Button>
          <Button
            loading={move.isPending}
            onClick={() =>
              void move
                .mutateAsync({ id: report!.id, folderId: folderId === NONE ? null : folderId })
                .then(() => {
                  toast.success('Report moved', report!.name);
                  onClose();
                })
                .catch((e) => toast.error('Could not move the report', e instanceof ApiError ? e.message : undefined))
            }
          >
            Move
          </Button>
        </>
      }
    >
      <Select label="Folder" value={folderId} onValueChange={setFolderId} options={[{ value: NONE, label: 'Uncategorised' }, ...folders.map((f) => ({ value: f.id, label: f.name }))]} />
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function CustomReportsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const q = useCustomReports();
  const options = useReportOptions();
  const reorder = useReorderFolders();
  const deleteFolder = useDeleteFolder();
  const deleteReport = useDeleteCustomReport();
  const [folder, setFolder] = useState<string>(ALL);
  const [search, setSearch] = useState('');
  const [hideList, setHideList] = useState(false);
  const [form, setForm] = useState<{ editing: CustomReportDTO | null } | null>(null);
  const [folderForm, setFolderForm] = useState<{ folder: ReportFolderDTO | null } | null>(null);
  const [moving, setMoving] = useState<CustomReportDTO | null>(null);
  const [downloading, setDownloading] = useState<CustomReportDTO | null>(null);
  const [deletingReport, setDeletingReport] = useState<CustomReportDTO | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<ReportFolderDTO | null>(null);

  const folders = q.data?.folders ?? [];
  const reports = q.data?.reports ?? [];
  const current = folders.find((f) => f.id === folder);
  // The selected folder may have been deleted.
  useEffect(() => {
    if (folder !== ALL && folder !== NONE && q.data && !current) setFolder(ALL);
  }, [folder, current, q.data]);

  const visible = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return reports.filter(
      (r) =>
        (folder === ALL || (folder === NONE ? !r.folderId : r.folderId === folder)) &&
        words.every((w) => `${r.name} ${r.description ?? ''} ${r.reportTitle} ${r.moduleLabel}`.toLowerCase().includes(w)),
    );
  }, [reports, folder, search]);

  const moveFolder = (i: number, by: number) => {
    const ids = folders.map((f) => f.id);
    [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!];
    void reorder.mutateAsync(ids).catch((e) => toast.error('Could not reorder folders', e instanceof ApiError ? e.message : undefined));
  };

  const columns = useMemo<ColumnDef<CustomReportDTO>[]>(
    () => [
      { id: 'name', accessorFn: (r) => r.name, header: 'Name', minSize: 180, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
      {
        id: 'download',
        header: 'Download',
        enableSorting: false,
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <IconButton label={`Download ${row.original.name}`} icon={<Download />} variant="ghost" size="sm" disabled={!can('reports:export')} onClick={() => setDownloading(row.original)} />
          </div>
        ),
      },
      { id: 'module', accessorFn: (r) => r.moduleLabel, header: 'Modules', cell: ({ row }) => `${row.original.moduleLabel} · ${row.original.reportTitle}` },
      { id: 'description', header: 'Description', enableSorting: false, minSize: 200, cell: ({ row }) => <span className="line-clamp-2">{row.original.description ?? '—'}</span> },
      { id: 'updatedAt', accessorFn: (r) => r.updatedAt, header: 'Last Modified', cell: ({ row }) => <span className="whitespace-nowrap">{stamp(row.original.updatedAt)}</span> },
      { id: 'scheduled', header: 'Schedule by you', enableSorting: false, cell: ({ row }) => (row.original.scheduledByMe ? 'Yes' : 'No') },
      {
        id: 'actions',
        header: 'Actions',
        size: 60,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const r = row.original;
          if (!r.canEdit && !r.canDelete) return null;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${r.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  ...(r.canEdit
                    ? [
                        { label: 'Edit', icon: <Pencil />, onSelect: () => setForm({ editing: r }) },
                        { label: 'Move', icon: <FolderInput />, onSelect: () => setMoving(r) },
                      ]
                    : []),
                  ...(r.canDelete ? [{ label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeletingReport(r) }] : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    [can],
  );

  const folderButton = (id: string, label: string, count: number) => (
    <button
      type="button"
      onClick={() => setFolder(id)}
      aria-current={folder === id ? 'true' : undefined}
      className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm ${folder === id ? 'bg-nav-active-bg font-medium text-nav-active' : 'hover:bg-canvas'}`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <FolderOpen aria-hidden className="h-4 w-4 shrink-0" />
        <span className="truncate">{label}</span>
      </span>
      <span className="tabular-nums text-xs text-ink-muted">{count}</span>
    </button>
  );

  return (
    <>
      <Toolbar title="Custom Reports" count={visible.length}>
        <IconButton label={hideList ? 'Show folder list' : 'Hide folder list'} icon={hideList ? <PanelLeftOpen /> : <PanelLeftClose />} onClick={() => setHideList((h) => !h)} />
        <SearchInput value={search} onChange={setSearch} placeholder="Search Here..." label="Search custom reports" className="w-full sm:w-56" />
        {can('reports:create') && (
          <Button leftIcon={<Plus />} onClick={() => setForm({ editing: null })}>
            Create Report
          </Button>
        )}
      </Toolbar>

      <div className={`grid gap-4 ${hideList ? '' : 'lg:grid-cols-[240px_minmax(0,1fr)]'}`}>
        {!hideList && (
          <Card aria-label="Folders" className="self-start p-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-medium">Folders</h2>
              {can('reports:edit') && <IconButton label="Add folder" icon={<FolderPlus />} size="sm" variant="ghost" onClick={() => setFolderForm({ folder: null })} />}
            </div>
            <nav aria-label="Report folders" className="flex flex-col gap-0.5">
              {folderButton(ALL, 'All reports', reports.length)}
              {folderButton(NONE, 'Uncategorised', reports.filter((r) => !r.folderId).length)}
              {folders.map((f, i) => (
                <div key={f.id} className="flex items-center gap-1">
                  <div className="min-w-0 flex-1">{folderButton(f.id, f.name, f.reportCount)}</div>
                  {(can('reports:edit') || can('reports:delete')) && (
                    <DropdownMenu
                      trigger={<IconButton label={`Actions for folder ${f.name}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                      items={[
                        ...(can('reports:edit')
                          ? [
                              { label: 'Rename', icon: <Pencil />, onSelect: () => setFolderForm({ folder: f }) },
                              ...(i > 0 ? [{ label: 'Move up', icon: <ArrowUp />, onSelect: () => moveFolder(i, -1) }] : []),
                              ...(i < folders.length - 1 ? [{ label: 'Move down', icon: <ArrowDown />, onSelect: () => moveFolder(i, 1) }] : []),
                            ]
                          : []),
                        ...(can('reports:delete') ? [{ label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeletingFolder(f) }] : []),
                      ]}
                    />
                  )}
                </div>
              ))}
            </nav>
          </Card>
        )}
        <DataTable
          caption={current ? `Custom reports in ${current.name}` : 'Custom reports'}
          columns={columns}
          data={visible}
          getRowId={(r) => r.id}
          onRowClick={(r) => can('reports:export') && setDownloading(r)}
          loading={q.isPending}
          error={q.error}
          onRetry={() => void q.refetch()}
          pageSize={20}
          emptyTitle={search ? 'No reports match' : 'No custom reports here'}
          emptyDescription={search ? 'Try another search or folder.' : can('reports:create') ? 'Create a report with the columns and filters you need, and download it any time.' : 'Custom reports others share appear here.'}
          emptyAction={
            can('reports:create') && !search ? (
              <Button size="sm" variant="outline" leftIcon={<Plus />} onClick={() => setForm({ editing: null })}>
                Create Report
              </Button>
            ) : undefined
          }
        />
      </div>

      <CustomReportModal open={!!form} editing={form?.editing ?? null} folders={folders} defaultFolder={current?.id ?? null} onClose={() => setForm(null)} />
      <FolderModal open={!!folderForm} folder={folderForm?.folder ?? null} onClose={() => setFolderForm(null)} />
      <MoveModal report={moving} folders={folders} onClose={() => setMoving(null)} />
      <DownloadReportModal
        def={downloading ? reportDef(downloading.report) : undefined}
        title={downloading ? `Download ${downloading.name}` : ''}
        open={!!downloading}
        onClose={() => setDownloading(null)}
        options={options.data}
        initial={{ preset: downloading?.range ?? 'last7', format: downloading?.format ?? 'xlsx' }}
        fixedFilters
        onDownload={(r) => downloadCustomReport(downloading!.id, { from: r.from, to: r.to, format: r.format })}
      />
      <ConfirmDialog
        open={!!deletingReport}
        onOpenChange={(o) => !o && setDeletingReport(null)}
        title="Delete custom report?"
        message={`“${deletingReport?.name}” will be deleted for everyone, with any schedules that run it.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          await deleteReport.mutateAsync(deletingReport!.id);
          toast.success('Report deleted', deletingReport!.name);
          setDeletingReport(null);
        }}
      />
      <ConfirmDialog
        open={!!deletingFolder}
        onOpenChange={(o) => !o && setDeletingFolder(null)}
        title="Delete folder?"
        message={`“${deletingFolder?.name}” will be deleted. Its reports move to Uncategorised.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          await deleteFolder.mutateAsync(deletingFolder!.id);
          toast.success('Folder deleted', deletingFolder!.name);
          setDeletingFolder(null);
        }}
      />
    </>
  );
}
