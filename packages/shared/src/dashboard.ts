import { z } from 'zod';
import type { DayStatus, EmployeeRef } from './attendance.js';

/* ------------------------------------------------------------------ */
/* Device ingestion (mobile app → API)                                 */
/* ------------------------------------------------------------------ */

/** Most samples accepted in one upload. Offline phones upload in batches. */
export const MAX_PINGS_PER_UPLOAD = 500;
/** Samples older than this are refused (a phone that was offline longer re-syncs only recent data). */
export const PING_MAX_AGE_DAYS = 7;
/** A punched-in employee with no location for this long counts as "Punched In (Inactive)". */
export const INACTIVE_AFTER_MINUTES = 30;

const isoTime = z.iso.datetime({ offset: true, error: 'Use an ISO 8601 date-time with offset' });

export const locationPingSchema = z.object({
  recordedAt: isoTime,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(10_000).optional(),
  battery: z.number().int().min(0).max(100).optional(),
  gpsOn: z.boolean().optional().default(true),
  address: z.string().trim().max(255).optional(),
});
export const locationUploadSchema = z.object({
  /** Leave out to upload for the caller's own employee record. Only all-scope callers (e.g. API keys) may name someone else. */
  employeeId: z.uuid().optional(),
  pings: z.array(locationPingSchema).min(1, 'Send at least one sample').max(MAX_PINGS_PER_UPLOAD, `At most ${MAX_PINGS_PER_UPLOAD} samples per upload`),
});
export type LocationUploadInput = z.input<typeof locationUploadSchema>;

/** Phone-health problems the app can report. `kind` decides which compliance column a problem counts against. */
export const DEVICE_ISSUES = {
  battery_optimisation: { kind: 'app', label: 'Battery optimisation is on for the app' },
  autostart_off: { kind: 'app', label: 'Auto-start is off' },
  background_restricted: { kind: 'app', label: 'Background activity is restricted' },
  notifications_off: { kind: 'app', label: 'Notifications are off' },
  location_permission: { kind: 'location', label: 'Location access is not "Allow all the time"' },
  gps_off: { kind: 'location', label: 'GPS is switched off' },
  precise_location_off: { kind: 'location', label: 'Precise location is off' },
} as const;
export type DeviceIssue = keyof typeof DEVICE_ISSUES;
export const DEVICE_ISSUE_KEYS = Object.keys(DEVICE_ISSUES) as [DeviceIssue, ...DeviceIssue[]];

export const deviceReportSchema = z.object({
  employeeId: z.uuid().optional(),
  reportedAt: isoTime.optional(),
  appVersion: z.string().trim().max(20).optional(),
  manufacturer: z.string().trim().max(40).optional(),
  model: z.string().trim().max(60).optional(),
  osVersion: z.string().trim().max(20).optional(),
  /** Every problem currently present; an empty list means the phone is set up correctly. */
  issues: z.array(z.enum(DEVICE_ISSUE_KEYS)).max(DEVICE_ISSUE_KEYS.length).default([]),
});
export type DeviceReportInput = z.input<typeof deviceReportSchema>;

export interface DeviceNotificationDTO {
  id: string;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
}

/* ------------------------------------------------------------------ */
/* Live status (Overview, Live Location, Card View)                    */
/* ------------------------------------------------------------------ */

export type LiveState = 'in' | 'out' | 'none';
export type OffDutyReason = 'Weekly Off' | 'Public Holiday' | 'On Leave';

/** A moment shown to people: ISO instant plus its company-local date and time ("HH:mm"). */
export interface LocalMoment {
  at: string;
  date: string;
  time: string;
}

export interface LastLocation extends LocalMoment {
  lat: number;
  lng: number;
  address: string | null;
  battery: number | null;
  gpsOn: boolean | null;
  /** ping = sent by the app while tracking; punch = only known from a punch. */
  source: 'ping' | 'punch';
}

export interface LiveEmployeeRow {
  employee: EmployeeRef;
  team: string | null;
  phone: string;
  state: LiveState;
  status: DayStatus;
  offReason: OffDutyReason | null;
  /** First punch-in today. */
  punchedIn: LocalMoment | null;
  /** Last punch-out today (only while punched out). */
  punchedOut: LocalMoment | null;
  /** How the latest punch was recorded: mobile, manual or simulator. */
  punchSource: string | null;
  lastLocation: LastLocation | null;
  /** Punched in, but no location for INACTIVE_AFTER_MINUTES. */
  inactive: boolean;
}

/** ?teamId=a&teamId=b or ?teamId=a,b (same as the attendance filters). */
const teamIds = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)))
  .pipe(z.array(z.uuid()).max(200));
export const liveQuerySchema = z.object({ teamId: teamIds });

export interface LiveDTO {
  today: string;
  generatedAt: string;
  inactiveAfterMinutes: number;
  rows: LiveEmployeeRow[];
}

export interface DashboardOverviewDTO extends LiveDTO {
  totals: { employees: number; punchedIn: number; punchedOut: number; notPunched: number; offDuty: number; inactive: number };
  /** Employees who punched today out of those scheduled to work today. */
  staffing: { present: number; expected: number };
  teams: { teamId: string | null; team: string; punchedIn: number; punchedOut: number; total: number }[];
  offDuty: { employee: EmployeeRef; team: string | null; reason: OffDutyReason }[];
}

export const workingHoursQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM')
    .optional(),
});
export interface WorkingHoursDTO {
  month: string;
  /** One point per day up to today, oldest first. */
  days: { date: string; avgHours: number; employees: number }[];
}

/* ------------------------------------------------------------------ */
/* Timeline                                                            */
/* ------------------------------------------------------------------ */

export const timelineQuerySchema = z.object({ employeeId: z.uuid('Choose an employee'), date: z.iso.date('Choose a date') });

/** Stays within this radius for at least HALT_MIN_MINUTES are halts. */
export const HALT_RADIUS_M = 150;
export const HALT_MIN_MINUTES = 10;
/** A gap between samples longer than this is untracked time. */
export const TRACKING_GAP_MINUTES = 15;

interface Span {
  id: string;
  start: LocalMoment;
  end: LocalMoment;
  minutes: number;
}
export type TimelineEvent =
  | { kind: 'punch'; id: string; type: 'IN' | 'OUT'; at: LocalMoment; source: string; address: string | null; lat: number | null; lng: number | null }
  | (Span & { kind: 'halt'; lat: number; lng: number; address: string | null; battery: number | null })
  | (Span & { kind: 'travel'; distanceKm: number })
  | (Span & { kind: 'gap'; gpsOff: boolean });

export interface DeviceStatusDTO {
  date: string;
  appVersion: string | null;
  manufacturer: string | null;
  model: string | null;
  osVersion: string | null;
  appSettingsOk: boolean;
  locationSettingsOk: boolean;
  issues: DeviceIssue[];
}

export interface TimelineDTO {
  employee: EmployeeRef & { team: string | null };
  date: string;
  status: DayStatus;
  metrics: { attendanceMinutes: number; trackedMinutes: number; distanceKm: number; samples: number };
  /** Latest phone report on or before the date (within 7 days). */
  device: DeviceStatusDTO | null;
  path: { at: string; time: string; lat: number; lng: number; battery: number | null }[];
  events: TimelineEvent[];
}

/* ------------------------------------------------------------------ */
/* Compliance                                                          */
/* ------------------------------------------------------------------ */

export const COMPLIANCE_FILTERS = ['all', 'bad_app', 'bad_location'] as const;
export const complianceQuerySchema = z.object({
  days: z.coerce.number().int().min(3).max(14).default(7),
  filter: z.enum(COMPLIANCE_FILTERS).default('all'),
  teamId: teamIds,
});
export type ComplianceState = 'good' | 'bad' | 'none';
export interface ComplianceRow {
  employee: EmployeeRef;
  team: string | null;
  appVersion: string | null;
  device: string | null;
  /** From the latest report in the window. */
  appSetting: ComplianceState;
  locationSetting: ComplianceState;
  issues: DeviceIssue[];
  /** Oldest first, matching ComplianceDTO.days. */
  days: { date: string; app: ComplianceState; location: ComplianceState; issues: DeviceIssue[] }[];
  lastNotifiedAt: string | null;
  /** Days in the window with bad app or location settings. */
  badDays: number;
  /** badDays reached Settings → Compliance's limit. */
  flagged: boolean;
}
export interface ComplianceDTO {
  yesterday: string;
  days: string[];
  /** People with bad settings yesterday (independent of the filter). */
  badApp: number;
  badLocation: number;
  /** Settings → Compliance: bad days in the window before a person is flagged. */
  badDaysLimit: number;
  /** People flagged in the window (independent of the filter). */
  flagged: number;
  rows: ComplianceRow[];
}

/** Reminders to the same person about the same thing are sent at most once in this window. */
export const NOTIFY_COOLDOWN_MINUTES = 60;
export const complianceNotifySchema = z.object({
  employeeIds: z.array(z.uuid()).min(1, 'Choose at least one employee').max(500),
  kind: z.enum(['app', 'location']),
});
export type ComplianceNotifyInput = z.infer<typeof complianceNotifySchema>;
export interface ComplianceNotifyResult {
  sent: number;
  /** Already reminded within NOTIFY_COOLDOWN_MINUTES, or not visible to the caller. */
  skipped: number;
}

/* ------------------------------------------------------------------ */
/* Site attendance                                                     */
/* ------------------------------------------------------------------ */

/**
 * Dashboard → Site Attendance (Inferred): who was at which client site on a day, from location
 * samples and punch locations within the site's radius (Clients & Sites).
 */
export const siteAttendanceQuerySchema = z.object({
  date: z.iso.date('Choose a date'),
  teamId: teamIds,
  search: z.string().trim().max(100).optional().default(''),
});
export type SiteAttendanceQuery = z.output<typeof siteAttendanceQuerySchema>;

export interface SiteVisitRow {
  client: { id: string; name: string; code: string | null; address: string | null; lat: number; lng: number; radius: number };
  employee: EmployeeRef;
  team: string | null;
  /** Local times (company timezone), "HH:MM". */
  firstSeen: string;
  lastSeen: string;
  /** Between the first and last sample at the site. */
  minutes: number;
  samples: number;
}

export interface SiteAttendanceDTO {
  date: string;
  /** Sites with a location the caller can see. */
  siteCount: number;
  sitesVisited: number;
  employeesSeen: number;
  rows: SiteVisitRow[];
  /** Too many samples to scan: only the first part of the day was used. */
  truncated: boolean;
}

/** Dashboard → Card View badges: today's activity per employee. Modules the caller can't view are left out. */
export interface EmployeeActivity {
  tasks?: { total: number; completed: number };
  orders?: number;
  expenses?: number;
}
export interface ActivityDTO {
  date: string;
  employees: Record<string, EmployeeActivity>;
}
