import { z } from 'zod';
import { MODULES, type ModuleKey } from './permissions.js';
import type { Option } from './organization.js';

const nameField = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(min, min === 1 ? `${label} is required` : `Use at least ${min} characters`)
    .max(max, `${label} must be ${max} characters or fewer`);

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

/* ------------------------------------------------------------------ */
/* Account                                                             */
/* ------------------------------------------------------------------ */

export const accountSettingsSchema = z.object({
  /** IANA zone, e.g. Asia/Kolkata. Checked against the runtime's zone list on the server. */
  timezone: z.string().min(1, 'Choose a timezone').max(64),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Choose a currency'),
  displayInCompanyTz: z.boolean(),
});
export type AccountSettingsInput = z.infer<typeof accountSettingsSchema>;

export const LOGO_MAX_BYTES = 250 * 1024;
export const LOGO_MAX_PX = 500;
export const logoUploadSchema = z.object({
  /** data:image/png;base64,... or data:image/jpeg;base64,... */
  dataUrl: z
    .string()
    .max(Math.ceil((LOGO_MAX_BYTES * 4) / 3) + 64, 'The logo must be 250 KB or smaller')
    .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, 'Upload a PNG or JPEG image'),
});

export interface AccountSettingsDTO {
  name: string;
  plan: string;
  timezone: string;
  currency: string;
  displayInCompanyTz: boolean;
  logoUrl: string | null;
}

/* ------------------------------------------------------------------ */
/* Modules                                                             */
/* ------------------------------------------------------------------ */

export const MODULE_INFO: Record<ModuleKey, { description: string; required?: boolean }> = {
  dashboard: { description: 'Real-time overview, live location, timeline and compliance.', required: true },
  attendance: { description: 'Punches, shifts, rosters, muster and regularisation requests.' },
  leaves: { description: 'Leave requests, balances and comp-off credits.' },
  organization: { description: 'Employees, admins, roles, designations and teams.', required: true },
  tasks: { description: 'Task assignment, task forms, routes and journey plans.' },
  targets: { description: 'Sales and activity targets for employees and teams.' },
  orders: { description: 'Products, orders, collections and receipts.' },
  expenses: { description: 'Expense claims, approvals and category limits.' },
  clients: { description: 'Clients, sites and geofences.' },
  reports: { description: 'Downloadable, scheduled and custom reports.' },
  settings: { description: 'Company-wide configuration.', required: true },
};

export const modulesInputSchema = z.object({
  enabledModules: z
    .array(z.enum(MODULES))
    .max(MODULES.length)
    .refine((m) => (Object.keys(MODULE_INFO) as ModuleKey[]).filter((k) => MODULE_INFO[k].required).every((k) => m.includes(k)), 'Dashboard, Organization and Settings cannot be turned off'),
});

/* ------------------------------------------------------------------ */
/* Custom fields (employees)                                           */
/* ------------------------------------------------------------------ */

export const CUSTOM_FIELD_TYPES = ['text', 'number', 'date', 'dropdown', 'checkbox'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];
export const CUSTOM_FIELD_TYPE_LABELS: Record<CustomFieldType, string> = { text: 'Text', number: 'Number', date: 'Date', dropdown: 'Dropdown', checkbox: 'Checkbox' };

export const customFieldInputSchema = z
  .object({
    name: nameField('Field name', 1, 60),
    type: z.enum(CUSTOM_FIELD_TYPES),
    options: z.array(z.string().trim().min(1, 'Options cannot be empty').max(60, 'Options must be 60 characters or fewer')).max(50, 'Use at most 50 options').default([]),
    active: z.boolean().default(true),
    required: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.type === 'dropdown' && v.options.length < 2) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Add at least two options' });
    if (new Set(v.options.map((o) => o.toLowerCase())).size !== v.options.length) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Options must be unique' });
  });
export type CustomFieldInput = z.input<typeof customFieldInputSchema>;

export const reorderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

export interface CustomFieldDTO {
  id: string;
  name: string;
  type: CustomFieldType;
  options: string[];
  active: boolean;
  required: boolean;
  sequence: number;
}

/** Values stored on an employee, keyed by custom field id. */
export const customFieldValuesSchema = z.record(z.uuid(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({});
export type CustomFieldValues = z.infer<typeof customFieldValuesSchema>;

/* ------------------------------------------------------------------ */
/* Site types and expense categories                                   */
/* ------------------------------------------------------------------ */

export const siteTypeInputSchema = z.object({ name: nameField('Site type', 3, 50) });
export type SiteTypeInput = z.input<typeof siteTypeInputSchema>;
export interface SiteTypeDTO {
  id: string;
  name: string;
  createdAt: string;
}

const money = z
  .number({ error: 'Enter an amount' })
  .min(0, 'Amount cannot be negative')
  .max(1_000_000_000, 'Amount is too large')
  .refine((n) => Math.round(n * 100) === n * 100, 'Use at most 2 decimal places');

export const expenseCategoryInputSchema = z
  .object({
    name: nameField('Category name', 2, 60),
    active: z.boolean().default(true),
    enableForAdvances: z.boolean().default(false),
    perClaimLimit: money.nullable().default(null),
    monthlyLimit: money.nullable().default(null),
    receiptRequired: z.boolean().default(false),
    /** Set for categories paid per km (e.g. travel): the claim amount is distance × rate. */
    ratePerKm: money.refine((n) => n > 0, 'Enter a rate above 0').refine((n) => n <= 10_000, 'At most 10,000 per km').nullable().default(null),
  })
  .refine((v) => v.perClaimLimit === null || v.monthlyLimit === null || v.monthlyLimit >= v.perClaimLimit, {
    path: ['monthlyLimit'],
    message: 'Monthly limit must be at least the per-claim limit',
  });
export type ExpenseCategoryInput = z.input<typeof expenseCategoryInputSchema>;
export interface ExpenseCategoryDTO {
  id: string;
  name: string;
  active: boolean;
  enableForAdvances: boolean;
  perClaimLimit: number | null;
  monthlyLimit: number | null;
  receiptRequired: boolean;
  ratePerKm: number | null;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Leaves and holidays                                                 */
/* ------------------------------------------------------------------ */

export const LEAVE_CATEGORIES = ['regular', 'comp_off', 'auto_earned'] as const;
export const LEAVE_CATEGORY_LABELS: Record<(typeof LEAVE_CATEGORIES)[number], string> = { regular: 'Regular', comp_off: 'Compensatory Off', auto_earned: 'Auto Earned Leave' };

export const leaveTypeInputSchema = z.object({
  name: nameField('Leave type', 2, 60),
  category: z.enum(LEAVE_CATEGORIES),
  description: optionalText(255, 'Description'),
  paid: z.boolean().default(true),
});
export type LeaveTypeInput = z.input<typeof leaveTypeInputSchema>;
export interface LeaveTypeDTO {
  id: string;
  name: string;
  category: (typeof LEAVE_CATEGORIES)[number];
  description: string | null;
  paid: boolean;
  policyCount: number;
  createdAt: string;
}

export const APPROVAL_FLOWS = ['manager', 'manager_then_admin', 'admin'] as const;
export const APPROVAL_FLOW_LABELS: Record<(typeof APPROVAL_FLOWS)[number], string> = {
  manager: 'Reporting manager',
  manager_then_admin: 'Reporting manager, then an admin',
  admin: 'Any admin',
};

const days = z.number({ error: 'Enter days' }).min(0, 'Cannot be negative').max(366, 'At most 366 days').refine((n) => (n * 2) % 1 === 0, 'Use whole or half days');

export const leavePolicyInputSchema = z
  .object({
    name: nameField('Policy name', 2, 60),
    cycleStartMonth: z.number().int().min(1).max(12),
    approvalFlow: z.enum(APPROVAL_FLOWS),
    rules: z
      .array(z.object({ leaveTypeId: z.uuid('Choose a leave type'), daysPerYear: days, carryForwardMax: days.default(0), allowHalfDay: z.boolean().default(true) }))
      .min(1, 'Add at least one leave type')
      .max(50),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.rules.forEach((r, i) => {
      if (seen.has(r.leaveTypeId)) ctx.addIssue({ code: 'custom', path: ['rules', i, 'leaveTypeId'], message: 'Each leave type can appear once' });
      seen.add(r.leaveTypeId);
      if (r.carryForwardMax > r.daysPerYear) ctx.addIssue({ code: 'custom', path: ['rules', i, 'carryForwardMax'], message: 'Cannot carry forward more than the yearly days' });
    });
  });
export type LeavePolicyInput = z.input<typeof leavePolicyInputSchema>;
export interface LeavePolicyDTO {
  id: string;
  name: string;
  cycleStartMonth: number;
  approvalFlow: (typeof APPROVAL_FLOWS)[number];
  rules: { leaveTypeId: string; leaveTypeName: string; daysPerYear: number; carryForwardMax: number; allowHalfDay: boolean }[];
  employeeCount: number;
  updatedAt: string;
}

export const holidayInputSchema = z.object({
  name: nameField('Holiday name', 2, 80),
  date: z.iso.date('Choose a date'),
  optional: z.boolean().default(false),
});
export type HolidayInput = z.input<typeof holidayInputSchema>;
export interface HolidayDTO {
  id: string;
  name: string;
  date: string;
  optional: boolean;
  planCount: number;
}

export const holidayPlanInputSchema = z.object({
  name: nameField('Plan name', 2, 60),
  holidayIds: z.array(z.uuid()).max(366),
});
export type HolidayPlanInput = z.input<typeof holidayPlanInputSchema>;
export interface HolidayPlanDTO {
  id: string;
  name: string;
  holidayIds: string[];
  holidayCount: number;
  employeeCount: number;
}

/* ------------------------------------------------------------------ */
/* Task templates                                                      */
/* ------------------------------------------------------------------ */

export const TASK_FIELD_TYPES = ['text', 'number', 'date', 'time', 'dropdown', 'checkbox', 'contact', 'address', 'image', 'file', 'location'] as const;
export type TaskFieldType = (typeof TASK_FIELD_TYPES)[number];
export const TASK_FIELD_TYPE_LABELS: Record<TaskFieldType, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  time: 'Time',
  dropdown: 'Dropdown',
  checkbox: 'Checkbox',
  contact: 'Contact',
  address: 'Address',
  image: 'Image',
  file: 'File',
  location: 'Location',
};

const shortId = z.string().regex(/^[a-z0-9]{6,16}$/, 'Invalid id');

export const taskFieldSchema = z
  .object({
    id: shortId,
    label: nameField('Field name', 1, 60),
    type: z.enum(TASK_FIELD_TYPES),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1, 'Options cannot be empty').max(60)).max(50).default([]),
  })
  .superRefine((f, ctx) => {
    if ((f.type === 'dropdown' || f.type === 'checkbox') && f.options.length < 1) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Add at least one option' });
  });

export const taskTemplateInputSchema = z
  .object({
    name: nameField('Task name', 2, 80),
    description: optionalText(255, 'Description'),
    active: z.boolean().default(true),
    teamIds: z.array(z.uuid()).max(200).default([]),
    sections: z
      .array(z.object({ id: shortId, title: nameField('Section name', 1, 60), fields: z.array(taskFieldSchema).max(50, 'At most 50 fields per section') }))
      .min(1, 'Add at least one section')
      .max(20, 'At most 20 sections'),
  })
  .superRefine((t, ctx) => {
    const ids = new Set<string>();
    t.sections.forEach((s, si) => {
      if (ids.has(s.id)) ctx.addIssue({ code: 'custom', path: ['sections', si, 'id'], message: 'Duplicate id' });
      ids.add(s.id);
      s.fields.forEach((f, fi) => {
        if (ids.has(f.id)) ctx.addIssue({ code: 'custom', path: ['sections', si, 'fields', fi, 'id'], message: 'Duplicate id' });
        ids.add(f.id);
      });
    });
    if (t.sections.every((s) => s.fields.length === 0)) ctx.addIssue({ code: 'custom', path: ['sections'], message: 'Add at least one field' });
  });
export type TaskTemplateInput = z.input<typeof taskTemplateInputSchema>;
export type TaskTemplateSections = z.output<typeof taskTemplateInputSchema>['sections'];

export interface TaskTemplateSummaryDTO {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  teams: Option[];
  fieldCount: number;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}
export interface TaskTemplateDTO extends TaskTemplateSummaryDTO {
  teamIds: string[];
  sections: TaskTemplateSections;
}

/* ------------------------------------------------------------------ */
/* API access tokens                                                   */
/* ------------------------------------------------------------------ */

/** Modules an API key can read. Settings is never exposed through keys. */
export const API_KEY_MODULES = MODULES.filter((m) => m !== 'settings');

export const apiKeyInputSchema = z.object({
  name: nameField('Key name', 2, 60),
  modules: z.array(z.enum(API_KEY_MODULES as [ModuleKey, ...ModuleKey[]])).min(1, 'Choose at least one module').max(MODULES.length),
});
export type ApiKeyInput = z.input<typeof apiKeyInputSchema>;
export interface ApiKeyDTO {
  id: string;
  name: string;
  prefix: string;
  modules: ModuleKey[];
  createdAt: string;
  createdBy: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}
export interface CreatedApiKey {
  apiKey: ApiKeyDTO;
  /** The full key. Shown once; only its hash is stored. */
  key: string;
}
