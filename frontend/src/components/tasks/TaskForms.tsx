import { useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { taskInputSchema, type TaskAssigneeType, type TaskDetailDTO, type TaskInputParsed } from '@fieldops/shared';
import { Button, Combobox, DatePicker, Modal, RadioGroup, Select, TextareaField, TextField, useToast } from '@/components/ui';
import { dateToKey, keyToDate, useCompanyToday } from '@/components/attendance';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { ApiError } from '@/services/api';
import { useCreateTask, useReassignTasks, useRescheduleTasks, useTaskClients, useTaskEmployees, useTaskOptions, useUpdateTask } from '@/services/tasks';

const DEFAULT_TEMPLATE = '__default__';
const NO_CLIENT = '__none__';
type TaskIn = z.input<typeof taskInputSchema>;

const FormError = ({ message }: { message: string | null }) =>
  message ? (
    <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-ink">
      {message}
    </p>
  ) : null;

/** Employee picker / team select for the chosen assignee type. */
function AssigneeFields({
  type,
  onType,
  employeeId,
  onEmployee,
  teamId,
  onTeam,
  errors,
  open,
}: {
  type: TaskAssigneeType;
  onType: (t: TaskAssigneeType) => void;
  employeeId: string | null | undefined;
  onEmployee: (id: string) => void;
  teamId: string | null | undefined;
  onTeam: (id: string) => void;
  errors: { employeeId?: string; teamId?: string };
  open: boolean;
}) {
  const employees = useTaskEmployees(open);
  const options = useTaskOptions(open);
  const teams = options.data?.teams ?? [];
  return (
    <>
      {teams.length > 0 && (
        <RadioGroup<TaskAssigneeType>
          name="assignee-type"
          label="Assign to"
          value={type}
          onChange={onType}
          options={[
            { value: 'employee', label: 'Employee' },
            { value: 'team', label: 'Team (first to start it)' },
          ]}
        />
      )}
      {type === 'employee' ? (
        <Combobox
          label="Employee"
          required
          value={employeeId ?? undefined}
          onChange={onEmployee}
          error={errors.employeeId}
          placeholder={employees.isPending ? 'Loading…' : 'Select employee'}
          options={(employees.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.code})`, keywords: e.code }))}
        />
      ) : (
        <Select label="Team" required value={teamId ?? undefined} onValueChange={onTeam} error={errors.teamId} placeholder="Select team" options={teams.map((t) => ({ value: t.id, label: t.name }))} />
      )}
    </>
  );
}

/** New task, or edit one that hasn't started. */
export function TaskFormModal({ task, open, onClose }: { task: TaskDetailDTO | null; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const today = useCompanyToday();
  const options = useTaskOptions(open);
  const create = useCreateTask();
  const update = useUpdateTask();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setError, setValue, formState } = useForm<TaskIn, unknown, TaskInputParsed>({ resolver: zodResolver(taskInputSchema) });
  const assigneeType = useWatch({ control, name: 'assigneeType' }) ?? 'employee';
  const clients = useTaskClients(open);
  const teamId = useWatch({ control, name: 'teamId' });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset(
      task
        ? {
            templateId: task.template?.id ?? null,
            clientId: task.client?.id ?? null,
            assigneeType: task.assigneeType,
            employeeId: task.assigneeType === 'employee' ? (task.employee?.id ?? null) : null,
            teamId: task.assigneeType === 'team' ? (task.team?.id ?? null) : null,
            date: task.date,
            startTime: task.startTime,
            endTime: task.endTime,
            address: task.address,
            lat: task.lat,
            lng: task.lng,
            internalId: task.internalId,
            notes: task.notes,
          }
        : { templateId: null, clientId: null, assigneeType: 'employee', employeeId: null, teamId: null, date: today, startTime: '10:00', endTime: '11:00', address: '', lat: null, lng: null, internalId: '', notes: '' },
    );
  }, [open, task, reset, today]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      if (task) await update.mutateAsync({ id: task.id, input: v });
      else await create.mutateAsync(v);
      toast.success(task ? 'Task updated' : 'Task created');
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, ['templateId', 'clientId', 'employeeId', 'teamId', 'date', 'startTime', 'endTime', 'address', 'lat', 'lng', 'internalId', 'notes']));
    }
  });

  // The current template stays selectable when editing, even if it was deactivated since.
  const templates = options.data?.templates ?? [];
  const templateOptions = [
    { value: DEFAULT_TEMPLATE, label: 'Default task (no form)' },
    ...templates.map((t) => ({ value: t.id, label: t.name })),
    ...(task?.template && !templates.some((t) => t.id === task.template!.id) ? [{ value: task.template.id, label: `${task.template.name} (inactive)` }] : []),
  ];
  const num = (v: unknown) => (v === '' || v === null || v === undefined || Number.isNaN(v) ? null : Number(v));

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={task ? 'Edit Task' : 'New Task'}
      size="lg"
      dismissible={!formState.isSubmitting}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="task-form" loading={formState.isSubmitting}>
            {task ? 'Save' : 'Create Task'}
          </Button>
        </>
      }
    >
      <form id="task-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <FormError message={formError} />
        <Controller
          control={control}
          name="templateId"
          render={({ field }) => (
            <Select
              label="Task type"
              value={field.value ?? DEFAULT_TEMPLATE}
              onValueChange={(v) => field.onChange(v === DEFAULT_TEMPLATE ? null : v)}
              error={formState.errors.templateId?.message}
              hint="Task types are the forms built in Settings → Tasks. Some are limited to certain teams."
              options={templateOptions}
            />
          )}
        />
        <Controller
          control={control}
          name="employeeId"
          render={({ field }) => (
            <AssigneeFields
              open={open}
              type={assigneeType}
              onType={(t) => setValue('assigneeType', t, { shouldDirty: true })}
              employeeId={field.value}
              onEmployee={(id) => field.onChange(id)}
              teamId={teamId}
              onTeam={(id) => setValue('teamId', id, { shouldDirty: true, shouldValidate: formState.isSubmitted })}
              errors={{ employeeId: formState.errors.employeeId?.message, teamId: formState.errors.teamId?.message }}
            />
          )}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Controller
            control={control}
            name="date"
            render={({ field }) => <DatePicker label="Date" required value={field.value ? keyToDate(field.value) : undefined} onChange={(d) => field.onChange(d ? dateToKey(d) : '')} error={formState.errors.date?.message} />}
          />
          <TextField label="Start time" type="time" required error={formState.errors.startTime?.message} {...register('startTime')} />
          <TextField label="End time" type="time" required error={formState.errors.endTime?.message} {...register('endTime')} />
        </div>
        <Controller
          control={control}
          name="clientId"
          render={({ field }) => (
            <Combobox
              label="Client"
              value={field.value ?? NO_CLIENT}
              onChange={(v) => {
                const c = clients.data?.find((x) => x.id === v);
                field.onChange(c ? c.id : v === NO_CLIENT ? null : v);
                // Picking a client fills in its address and location; they can still be changed.
                if (c) {
                  if (c.address) setValue('address', c.address, { shouldDirty: true });
                  if (c.lat !== null && c.lng !== null) {
                    setValue('lat', c.lat, { shouldDirty: true });
                    setValue('lng', c.lng, { shouldDirty: true });
                  }
                }
              }}
              error={formState.errors.clientId?.message}
              hint="Optional: the client this task is a visit to."
              placeholder={clients.isPending ? 'Loading…' : 'No client'}
              options={[
                { value: NO_CLIENT, label: 'No client' },
                ...(clients.data ?? []).map((c) => ({ value: c.id, label: c.code ? `${c.name} (${c.code})` : c.name, keywords: [c.code, c.address].filter(Boolean).join(' ') })),
                ...(task?.client && !clients.data?.some((c) => c.id === task.client!.id) ? [{ value: task.client.id, label: task.client.name }] : []),
              ]}
            />
          )}
        />
        <TextField label="Address" maxLength={255} error={formState.errors.address?.message} {...register('address')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="Latitude" type="number" step="any" hint="Optional: pins the task on the map." error={formState.errors.lat?.message} {...register('lat', { setValueAs: num })} />
          <TextField label="Longitude" type="number" step="any" error={formState.errors.lng?.message} {...register('lng', { setValueAs: num })} />
        </div>
        <TextField label="Internal Task ID" maxLength={60} hint="Your own reference, for example from another system. Must be unique." error={formState.errors.internalId?.message} {...register('internalId')} />
        <TextareaField label="Notes" maxLength={500} rows={3} error={formState.errors.notes?.message} {...register('notes')} />
      </form>
    </Modal>
  );
}

const plural = (n: number) => `${n} task${n === 1 ? '' : 's'}`;
function bulkMessage(r: { updated: number; skipped: number }, verb: string) {
  return r.skipped ? `${plural(r.updated)} ${verb}. ${plural(r.skipped)} skipped: already started or completed${verb === 'reassigned' ? ', or its task type isn’t available to that team' : ''}.` : `${plural(r.updated)} ${verb}.`;
}

/** Move the selected tasks to a new date and time. Started tasks are skipped by the server. */
export function RescheduleModal({ ids, open, onClose, onDone }: { ids: string[]; open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const today = useCompanyToday();
  const save = useRescheduleTasks();
  const [date, setDate] = useState(today);
  const [startTime, setStart] = useState('10:00');
  const [endTime, setEnd] = useState('11:00');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setDate(today);
    setStart('10:00');
    setEnd('11:00');
    setError(null);
  }, [open, today]);

  const submit = async () => {
    setError(null);
    if (endTime <= startTime) return setError('End time must be after the start time.');
    try {
      const r = await save.mutateAsync({ ids, date, startTime, endTime });
      toast.success('Tasks rescheduled', bulkMessage(r, 'rescheduled'));
      onDone();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Reschedule Tasks"
      description={`${plural(ids.length)} selected. Tasks that have started are left as they are.`}
      dismissible={!save.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending}>
            Reschedule
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={error} />
        <DatePicker label="Date" required value={keyToDate(date)} onChange={(d) => d && setDate(dateToKey(d))} />
        <div className="grid grid-cols-2 gap-4">
          <TextField label="Start time" type="time" required value={startTime} onChange={(e) => setStart(e.target.value)} />
          <TextField label="End time" type="time" required value={endTime} onChange={(e) => setEnd(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

/** Give the selected tasks to another employee or team. */
export function ReassignModal({ ids, open, onClose, onDone }: { ids: string[]; open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { scope } = usePermissions();
  const save = useReassignTasks();
  const [type, setType] = useState<TaskAssigneeType>('employee');
  const [employeeId, setEmployeeId] = useState<string | undefined>();
  const [teamId, setTeamId] = useState<string | undefined>();
  const [errors, setErrors] = useState<{ employeeId?: string; teamId?: string }>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setType('employee');
    setEmployeeId(undefined);
    setTeamId(undefined);
    setErrors({});
    setError(null);
  }, [open]);

  const submit = async () => {
    setError(null);
    if (type === 'employee' && !employeeId) return setErrors({ employeeId: 'Choose an employee' });
    if (type === 'team' && !teamId) return setErrors({ teamId: 'Choose a team' });
    setErrors({});
    try {
      const r = await save.mutateAsync({ ids, assigneeType: type, employeeId: type === 'employee' ? employeeId : null, teamId: type === 'team' ? teamId : null });
      toast.success('Tasks reassigned', bulkMessage(r, 'reassigned'));
      onDone();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Reassign Tasks"
      description={`${plural(ids.length)} selected. Tasks that have started are left as they are.${scope === 'own' ? ' You can assign to yourself, your reports or your own team.' : ''}`}
      dismissible={!save.isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending}>
            Reassign
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={error} />
        <AssigneeFields open={open} type={type} onType={setType} employeeId={employeeId} onEmployee={setEmployeeId} teamId={teamId} onTeam={setTeamId} errors={errors} />
      </div>
    </Modal>
  );
}
