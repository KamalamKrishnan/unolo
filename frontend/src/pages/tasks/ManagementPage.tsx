import { useMemo, useState } from 'react';
import { CalendarClock, Download, Eye, MoreVertical, Plus, RefreshCw, Trash2, UserRoundCog } from 'lucide-react';
import { TASK_ASSIGNEE_LABELS, TASK_SOURCE_LABELS, TASK_STATUS_LABELS, TASK_STATUSES, type TaskDetailDTO, type TaskDTO, type TaskStatus } from '@fieldops/shared';
import { Button, ConfirmDialog, DataTable, DropdownMenu, IconButton, MultiSelect, SearchInput, Select, Tag, useToast, type ColumnDef } from '@/components/ui';
import { EmployeeCell, keyLabel, RangeControl, TeamFilter, Toolbar, useRangeParam } from '@/components/attendance';
import { minutesLabel, TaskStatusBadge, time12 } from '@/components/tasks';
import { ReassignModal, RescheduleModal, TaskFormModal } from '@/components/tasks/TaskForms';
import { TaskDrawer } from '@/components/tasks/TaskDrawer';
import { Can, usePermissions } from '@/hooks/usePermission';
import { useListState } from '@/hooks/useListState';
import { useOpenParam } from '@/hooks/useOpenParam';
import { ApiError } from '@/services/api';
import { downloadTasksCsv, useDeleteTasks, useTaskOptions, useTasks } from '@/services/tasks';

type StatusFilter = TaskStatus | 'all';
const MAX_DAYS = 93;
const moment = (m: { date: string; time: string } | null) => (m ? `${keyLabel(m.date)} ${time12(m.time)}` : '—');
const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function TasksManagementPage() {
  const { can } = usePermissions();
  const toast = useToast();
  const ls = useListState({ filterKeys: ['teamId', 'templateId', 'status'] as const });
  const status: StatusFilter = (TASK_STATUSES as readonly string[]).includes(ls.filters.status[0] ?? '') ? (ls.filters.status[0] as TaskStatus) : 'all';
  // Today's agenda by default; widen the range to look back or ahead.
  const range = useRangeParam((t) => ({ from: t, to: t }), MAX_DAYS);
  const filters = { search: ls.search, teamId: ls.filters.teamId, templateId: ls.filters.templateId, status, from: range.from, to: range.to };
  const q = useTasks({ page: ls.page, pageSize: ls.pageSize, ...filters });
  const options = useTaskOptions();
  const remove = useDeleteTasks();

  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [openId, setOpenId] = useOpenParam();
  const [form, setForm] = useState<{ task: TaskDetailDTO | null } | null>(null);
  const [bulk, setBulk] = useState<{ action: 'reschedule' | 'reassign' | 'delete'; ids: string[] } | null>(null);
  const [exporting, setExporting] = useState(false);
  const clearSelection = () => setSelection({});

  const runDelete = async () => {
    if (!bulk) return;
    try {
      const r = await remove.mutateAsync(bulk.ids);
      toast.success(r.updated === 1 ? 'Task deleted' : `${r.updated} tasks deleted`);
      if (openId && bulk.ids.includes(openId)) setOpenId(null);
      clearSelection();
    } catch (e) {
      toast.error('Delete failed', e instanceof ApiError ? e.message : undefined);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadTasksCsv(filters);
    } catch (e) {
      toast.error('Download failed', e instanceof ApiError ? e.message : undefined);
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<ColumnDef<TaskDTO>[]>(
    () => [
      { id: 'template', header: 'Custom Task Type', enableSorting: false, minSize: 170, cell: ({ row }) => <span className="font-medium">{row.original.template?.name ?? 'Default task'}</span> },
      { id: 'status', header: 'Completion Status', enableSorting: false, cell: ({ row }) => <TaskStatusBadge status={row.original.status} /> },
      {
        id: 'scheduled',
        header: 'Scheduled',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {keyLabel(row.original.date)}
            <span className="block text-xs text-ink-muted">
              {time12(row.original.startTime)} – {time12(row.original.endTime)}
            </span>
          </span>
        ),
      },
      {
        id: 'employee',
        header: 'Employee Name',
        enableSorting: false,
        minSize: 190,
        cell: ({ row }) => (row.original.employee ? <EmployeeCell name={row.original.employee.name} code={row.original.employee.code} /> : <span className="text-ink-muted">Open to the team</span>),
      },
      { id: 'assignee', header: 'Assignee Type', enableSorting: false, cell: ({ row }) => TASK_ASSIGNEE_LABELS[row.original.assigneeType] },
      { id: 'team', header: 'Team Name', enableSorting: false, cell: ({ row }) => row.original.team?.name ?? '—' },
      { id: 'start', header: 'Start Time', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{moment(row.original.startedAt)}</span> },
      { id: 'end', header: 'End Time', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{moment(row.original.completedAt)}</span> },
      { id: 'delay', header: 'Start Delayed Time', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{minutesLabel(row.original.startDelayMinutes)}</span> },
      { id: 'duration', header: 'Task Duration', enableSorting: false, cell: ({ row }) => <span className="tabular-nums">{minutesLabel(row.original.durationMinutes)}</span> },
      { id: 'address', header: 'Address', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 max-w-[240px]">{row.original.address ?? '—'}</span> },
      { id: 'internalId', header: 'Internal Task ID', enableSorting: false, cell: ({ row }) => row.original.internalId ?? '—' },
      { id: 'source', header: 'Assignment Source', enableSorting: false, cell: ({ row }) => <Tag>{TASK_SOURCE_LABELS[row.original.source]}</Tag> },
      { id: 'createdBy', header: 'Created By', enableSorting: false, cell: ({ row }) => row.original.createdBy ?? '—' },
      { id: 'createdAt', header: 'Created At', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{stamp(row.original.createdAt)}</span> },
      { id: 'updatedAt', header: 'Last Modified', enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{stamp(row.original.updatedAt)}</span> },
      {
        id: 'actions',
        header: '',
        size: 52,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const t = row.original;
          const notStarted = t.status === 'not_started' || t.status === 'delayed';
          const label = `${t.template?.name ?? 'Default task'}, ${keyLabel(t.date)} ${time12(t.startTime)}`;
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <DropdownMenu
                trigger={<IconButton label={`Actions for ${label}`} icon={<MoreVertical />} variant="ghost" size="sm" />}
                items={[
                  { label: 'View details', icon: <Eye />, onSelect: () => setOpenId(t.id) },
                  ...(can('tasks:edit') && notStarted
                    ? [
                        { label: 'Reschedule', icon: <CalendarClock />, onSelect: () => setBulk({ action: 'reschedule', ids: [t.id] }) },
                        { label: 'Reassign', icon: <UserRoundCog />, onSelect: () => setBulk({ action: 'reassign', ids: [t.id] }) },
                      ]
                    : []),
                  ...(can('tasks:delete') ? [{ type: 'separator' as const }, { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setBulk({ action: 'delete', ids: [t.id] }) }] : []),
                ]}
              />
            </div>
          );
        },
      },
    ],
    [can],
  );

  const filtered = !!ls.search || status !== 'all' || ls.filters.teamId.length > 0 || ls.filters.templateId.length > 0;

  return (
    <>
      <Toolbar title="Tasks" count={q.data?.total}>
        <SearchInput value={ls.search} onChange={ls.setSearch} placeholder="Search Here.." label="Search tasks by employee, task type, address or ID" className="w-full sm:w-56" />
        <RangeControl from={range.from} to={range.to} today={range.today} maxDays={MAX_DAYS} onChange={range.setRange} />
        <Select<StatusFilter>
          ariaLabel="Completion status"
          value={status}
          onValueChange={(v) => ls.setFilters({ status: v === 'all' ? [] : [v] })}
          options={[{ value: 'all', label: 'All statuses' }, ...TASK_STATUSES.map((s) => ({ value: s, label: TASK_STATUS_LABELS[s] }))]}
          className="w-40"
        />
        <MultiSelect
          value={ls.filters.templateId}
          onChange={(v) => ls.setFilters({ templateId: v })}
          options={(options.data?.templates ?? []).map((t) => ({ value: t.id, label: t.name }))}
          placeholder="All task types"
          className="w-44"
        />
        <TeamFilter value={ls.filters.teamId} onChange={(v) => ls.setFilters({ teamId: v })} />
        <IconButton label="Refresh tasks" icon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => void q.refetch()} />
        <Can permission="tasks:export">
          <Button variant="outline" leftIcon={<Download />} onClick={() => void exportCsv()} loading={exporting}>
            Download
          </Button>
        </Can>
        <Can permission="tasks:create">
          <Button leftIcon={<Plus />} onClick={() => setForm({ task: null })}>
            New Task
          </Button>
        </Can>
      </Toolbar>
      <DataTable
        caption="Tasks"
        columns={columns}
        data={q.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={q.isPending}
        refreshing={q.isPlaceholderData}
        error={q.error}
        onRetry={() => void q.refetch()}
        pagination={{ page: ls.page, pageSize: ls.pageSize, total: q.data?.total ?? 0, onPageChange: ls.setPage, onPageSizeChange: ls.setPageSize }}
        selectable={can('tasks:edit') || can('tasks:delete')}
        selection={selection}
        onSelectionChange={setSelection}
        onRowClick={(r) => setOpenId(r.id)}
        columnToggle
        emptyTitle={filtered ? 'No tasks match' : 'No tasks in this period'}
        emptyDescription={filtered ? 'Try another search or clear the filters.' : 'Create a task, or choose another date range.'}
        emptyAction={
          filtered ? (
            <Button variant="outline" size="sm" onClick={ls.clearAll}>
              Clear search and filters
            </Button>
          ) : undefined
        }
        bulkActions={(ids) => (
          <>
            <Can permission="tasks:edit">
              <Button variant="outline" size="sm" leftIcon={<CalendarClock />} onClick={() => setBulk({ action: 'reschedule', ids })}>
                Reschedule
              </Button>
              <Button variant="outline" size="sm" leftIcon={<UserRoundCog />} onClick={() => setBulk({ action: 'reassign', ids })}>
                Reassign
              </Button>
            </Can>
            <Can permission="tasks:delete">
              <Button variant="outline" size="sm" leftIcon={<Trash2 />} onClick={() => setBulk({ action: 'delete', ids })} className="text-danger-ink">
                Delete
              </Button>
            </Can>
          </>
        )}
      />

      <TaskDrawer
        id={openId}
        onClose={() => setOpenId(null)}
        onEdit={(t) => setForm({ task: t })}
        onDelete={(t) => setBulk({ action: 'delete', ids: [t.id] })}
      />
      <TaskFormModal open={!!form} task={form?.task ?? null} onClose={() => setForm(null)} />
      <RescheduleModal open={bulk?.action === 'reschedule'} ids={bulk?.ids ?? []} onClose={() => setBulk(null)} onDone={clearSelection} />
      <ReassignModal open={bulk?.action === 'reassign'} ids={bulk?.ids ?? []} onClose={() => setBulk(null)} onDone={clearSelection} />
      {bulk?.action === 'delete' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setBulk(null)}
          title={bulk.ids.length === 1 ? 'Delete this task?' : `Delete ${bulk.ids.length} tasks?`}
          message="Deleted tasks disappear from the list, the overview and the mobile app. This can’t be undone from the panel."
          confirmLabel="Delete"
          tone="danger"
          onConfirm={runDelete}
        />
      )}
    </>
  );
}
