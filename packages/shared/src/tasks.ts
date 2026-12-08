import { z } from 'zod';
import { listQuery, type EmployeeRef } from './attendance.js';
import type { LocalMoment } from './dashboard.js';
import type { Option } from './organization.js';
import type { TaskFieldType, TaskTemplateSections } from './settings.js';
import { MAX_FILES_PER_ITEM, type FilePurpose, type StoredFileDTO } from './files.js';

/* ------------------------------------------------------------------ */
/* Statuses                                                            */
/* ------------------------------------------------------------------ */

/** Stored status. */
export const TASK_STATES = ['not_started', 'in_progress', 'completed'] as const;
export type TaskState = (typeof TASK_STATES)[number];

/** Shown status: "delayed" = not started and the scheduled start has passed. */
export const TASK_STATUSES = ['not_started', 'delayed', 'in_progress', 'completed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  not_started: 'Not Yet Started',
  delayed: 'Delayed',
  in_progress: 'In Progress',
  completed: 'Completed',
};

export const TASK_ASSIGNEE_TYPES = ['employee', 'team'] as const;
export type TaskAssigneeType = (typeof TASK_ASSIGNEE_TYPES)[number];
export const TASK_ASSIGNEE_LABELS: Record<TaskAssigneeType, string> = { employee: 'Employee', team: 'Team' };

export const TASK_SOURCES = ['panel', 'app', 'api', 'pjp'] as const;
export type TaskSource = (typeof TASK_SOURCES)[number];
export const TASK_SOURCE_LABELS: Record<TaskSource, string> = { panel: 'Web panel', app: 'Mobile app', api: 'API', pjp: 'PJP' };

/** Field types filled with uploaded files (their values are stored-file ids). */
export const TASK_FILE_FIELD_TYPES: readonly TaskFieldType[] = ['image', 'file'];
export const TASK_FILE_PURPOSE: Record<'image' | 'file', FilePurpose> = { image: 'task_photo', file: 'task_file' };

export const MAX_TASK_RANGE_DAYS = 93;
export const MAX_BULK_TASKS = 200;

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

const date = z.iso.date('Use a valid date');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const uuids = listQuery.shape.teamId;
const ids = z.array(z.uuid()).min(1, 'Select at least one task').max(MAX_BULK_TASKS, `At most ${MAX_BULK_TASKS} tasks at a time`);

/** Same-day schedule in the company timezone. */
const schedule = z.object({ date, startTime: time, endTime: time });
const scheduleOk = (s: { startTime: string; endTime: string }) => s.endTime > s.startTime;
const scheduleIssue = { path: ['endTime'], message: 'End time must be after the start time' };

const assignee = z.object({
  assigneeType: z.enum(TASK_ASSIGNEE_TYPES).default('employee'),
  employeeId: z.uuid().nullish(),
  teamId: z.uuid().nullish(),
});
type Assignee = z.output<typeof assignee>;
const assigneeOk = (a: Assignee, ctx: z.RefinementCtx) => {
  if (a.assigneeType === 'employee' && !a.employeeId) ctx.addIssue({ code: 'custom', path: ['employeeId'], message: 'Choose an employee' });
  if (a.assigneeType === 'team' && !a.teamId) ctx.addIssue({ code: 'custom', path: ['teamId'], message: 'Choose a team' });
};

const coord = (min: number, max: number) => z.number().min(min).max(max).nullish();

export const taskInputSchema = schedule
  .extend(assignee.shape)
  .extend({
    templateId: z.uuid().nullish(),
    /** The client visited; its address and location fill in when none are given. */
    clientId: z.uuid().nullish(),
    address: z.string().trim().max(255, 'At most 255 characters').nullish().transform((v) => v || null),
    lat: coord(-90, 90),
    lng: coord(-180, 180),
    notes: z.string().trim().max(500, 'At most 500 characters').nullish().transform((v) => v || null),
    internalId: z
      .string()
      .trim()
      .max(60, 'At most 60 characters')
      .regex(/^[\w./-]*$/, 'Use letters, numbers, - _ . /')
      .nullish()
      .transform((v) => v || null),
  })
  .superRefine((t, ctx) => {
    if (!scheduleOk(t)) ctx.addIssue({ code: 'custom', ...scheduleIssue });
    assigneeOk(t, ctx);
    if ((t.lat == null) !== (t.lng == null)) ctx.addIssue({ code: 'custom', path: [t.lat == null ? 'lat' : 'lng'], message: 'Give both latitude and longitude, or neither' });
  });
export type TaskInput = z.input<typeof taskInputSchema>;
export type TaskInputParsed = z.output<typeof taskInputSchema>;

export const taskQuerySchema = listQuery
  .extend({
    from: date,
    to: date,
    status: z.enum([...TASK_STATUSES, 'all']).default('all'),
    templateId: uuids,
  })
  .refine((r) => r.from <= r.to, { path: ['to'], message: 'End date must be on or after the start date' })
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 < MAX_TASK_RANGE_DAYS, { path: ['to'], message: `Choose at most ${MAX_TASK_RANGE_DAYS} days` });
export type TaskQuery = z.output<typeof taskQuerySchema>;

export const taskRescheduleSchema = schedule.extend({ ids }).refine(scheduleOk, scheduleIssue);
export type TaskRescheduleInput = z.infer<typeof taskRescheduleSchema>;

export const taskReassignSchema = assignee.extend({ ids }).superRefine(assigneeOk);
export type TaskReassignInput = z.input<typeof taskReassignSchema>;

export const taskDeleteSchema = z.object({ ids });
export type TaskDeleteInput = z.infer<typeof taskDeleteSchema>;

/** Result of a bulk change: tasks already started or completed are skipped. */
export interface TaskBulkResult {
  updated: number;
  skipped: number;
}

/** Field app: start or complete a task. `at` defaults to now. */
const fieldEvent = z.object({
  at: z.iso.datetime({ offset: true }).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export const taskStartSchema = fieldEvent;
export const taskCompleteSchema = fieldEvent.extend({ values: z.record(z.string(), z.unknown()).default({}) });
export type TaskStartInput = z.infer<typeof taskStartSchema>;
export type TaskCompleteInput = z.input<typeof taskCompleteSchema>;

/** Development device simulator: starts or completes a task as its assignee would from the app. */
export const taskSimulateSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('complete'), values: z.record(z.string(), z.unknown()).default({}) }),
]);
export type TaskSimulateInput = z.input<typeof taskSimulateSchema>;

/* ------------------------------------------------------------------ */
/* Form values                                                         */
/* ------------------------------------------------------------------ */

export type TaskFieldValue = string | number | string[] | { lat: number; lng: number };
export type TaskValues = Record<string, TaskFieldValue>;

const isBlank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * Checks submitted values against a template. Unknown keys are dropped; image/file fields take
 * stored-file ids (attached by the caller). Returns cleaned values and per-field errors keyed by field id.
 */
export function validateTaskValues(sections: TaskTemplateSections, input: Record<string, unknown>): { values: TaskValues; errors: Record<string, string> } {
  const values: TaskValues = {};
  const errors: Record<string, string> = {};
  for (const f of sections.flatMap((s) => s.fields)) {
    const v = input[f.id];
    if (isBlank(v)) {
      if (f.required) errors[f.id] = `${f.label} is required`;
      continue;
    }
    const fail = (m: string) => (errors[f.id] = m);
    switch (f.type) {
      case 'text':
      case 'address':
        if (typeof v !== 'string' || v.trim().length > 1000) fail('Use at most 1000 characters');
        else values[f.id] = v.trim();
        break;
      case 'number': {
        const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
        if (!Number.isFinite(n) || Math.abs(n) > 1e12) fail('Enter a number');
        else values[f.id] = n;
        break;
      }
      case 'date':
        if (typeof v !== 'string' || !date.safeParse(v).success) fail('Use a valid date');
        else values[f.id] = v;
        break;
      case 'time':
        if (typeof v !== 'string' || !time.safeParse(v).success) fail('Use HH:MM (24-hour)');
        else values[f.id] = v;
        break;
      case 'contact': {
        const p = typeof v === 'string' ? v.replace(/[\s-]/g, '') : '';
        if (!/^\+?\d{6,15}$/.test(p)) fail('Enter 6–15 digits');
        else values[f.id] = p;
        break;
      }
      case 'dropdown':
        if (typeof v !== 'string' || !f.options.includes(v)) fail('Choose one of the options');
        else values[f.id] = v;
        break;
      case 'checkbox':
        if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && f.options.includes(x))) fail('Choose from the options');
        else values[f.id] = [...new Set(v as string[])];
        break;
      case 'image':
      case 'file': {
        const uuid = z.uuid();
        if (!Array.isArray(v) || v.length > MAX_FILES_PER_ITEM || !v.every((x) => uuid.safeParse(x).success)) fail(`Attach at most ${MAX_FILES_PER_ITEM} files`);
        else values[f.id] = [...new Set(v as string[])];
        break;
      }
      case 'location': {
        const l = v as { lat?: unknown; lng?: unknown };
        const ok = typeof l === 'object' && typeof l.lat === 'number' && typeof l.lng === 'number' && Math.abs(l.lat) <= 90 && Math.abs(l.lng) <= 180;
        if (!ok) fail('Give a valid latitude and longitude');
        else values[f.id] = { lat: l.lat as number, lng: l.lng as number };
        break;
      }
    }
  }
  return { values, errors };
}

/* ------------------------------------------------------------------ */
/* DTOs                                                                */
/* ------------------------------------------------------------------ */

export interface TaskDTO {
  id: string;
  template: Option | null;
  status: TaskStatus;
  assigneeType: TaskAssigneeType;
  employee: EmployeeRef | null;
  /** The assigned team, or the employee's team. */
  team: Option | null;
  /** Local date and times (company timezone) of the schedule. */
  date: string;
  startTime: string;
  endTime: string;
  scheduledStart: string;
  scheduledEnd: string;
  startedAt: LocalMoment | null;
  completedAt: LocalMoment | null;
  /** Minutes between the scheduled and actual start, when started late. */
  startDelayMinutes: number | null;
  /** Minutes from start to completion. */
  durationMinutes: number | null;
  client: Option | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  notes: string | null;
  internalId: string | null;
  source: TaskSource;
  /** Filled form fields. */
  valueCount: number;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface TaskDetailDTO extends TaskDTO {
  /** The template's form, or [] for a default task. */
  sections: TaskTemplateSections;
  values: TaskValues;
  /** Uploaded files of image/file fields, by field id. */
  files: Record<string, StoredFileDTO[]>;
  /** Not started yet, so it can still be edited, rescheduled or reassigned. */
  editable: boolean;
}

export const taskOverviewQuerySchema = z
  .object({ from: date, to: date, teamId: uuids, templateId: uuids })
  .refine((r) => r.from <= r.to, { path: ['to'], message: 'End date must be on or after the start date' })
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 < MAX_TASK_RANGE_DAYS, { path: ['to'], message: `Choose at most ${MAX_TASK_RANGE_DAYS} days` });
export type TaskOverviewQuery = z.output<typeof taskOverviewQuerySchema>;

export type TaskStatusCounts = Record<TaskStatus, number> & { total: number };

export interface TaskEmployeeSummary {
  employee: EmployeeRef;
  team: string | null;
  total: number;
  completed: number;
  /** Completed tasks per day that had at least one task. */
  avgPerDay: number;
  avgDurationMinutes: number | null;
  totalDurationMinutes: number;
  /** Completed tasks with at least one form value. */
  formsSubmitted: number;
}

export interface TaskOverviewDTO {
  from: string;
  to: string;
  counts: TaskStatusCounts;
  /** Completed out of total, 0–100. */
  completionRate: number;
  /** Started tasks that started no later than scheduled, 0–100; null when none started. */
  onTimeRate: number | null;
  avgDurationMinutes: number | null;
  daily: ({ date: string } & Record<TaskStatus, number>)[];
  byTemplate: { name: string; count: number }[];
  employees: TaskEmployeeSummary[];
}

export interface TaskFormOptionsDTO {
  templates: (Option & { teamIds: string[] })[];
  teams: Option[];
}

/** Task form client picker entry. */
export interface ClientPickDTO {
  id: string;
  name: string;
  code: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
}
