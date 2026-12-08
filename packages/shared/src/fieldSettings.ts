import { z } from 'zod';
import type { Option } from './organization.js';

/**
 * Settings → Attendance, Location Tracking and Odometer: per team, like Settings → Orders. A team
 * without saved settings uses the defaults below. The reference showed team selectors with
 * toggles and selects; the exact options are Inferred.
 *
 * Enforced by the API: the attendance rules (punch inside a restriction geofence, no punch-out before
 * the shift ends, automatic punch-out) and "Location tracking" off (uploads are refused). The rest is
 * configuration the mobile app reads from GET /tracking/config.
 */

export const TRACKING_INTERVALS_SEC = [30, 60, 120, 300, 600, 900] as const;
export const ODOMETER_UNITS = ['km', 'mi'] as const;
export type OdometerUnit = (typeof ODOMETER_UNITS)[number];

export const attendanceSettingsSchema = z.object({
  /** Punch in and out only inside a geofence whose purpose is "restriction". */
  punchInsideGeofence: z.boolean(),
  /** Refuse punch-out before the scheduled shift end. */
  blockEarlyPunchOut: z.boolean(),
  /** Punch out automatically this many hours after a punch-in left open; null = never. */
  autoPunchOutHours: z.number().int('Use whole hours').min(1, 'At least 1 hour').max(24, 'At most 24 hours').nullable(),
  /** Require a location with every punch. */
  requireLocation: z.boolean(),
  /** A punch-in later than shift start + grace + this many minutes makes the day a half day; null = off. */
  halfDayIfLateByMinutes: z.number().int('Use whole minutes').min(1, 'At least 1 minute').max(600, 'At most 600 minutes').nullable().default(null),
  /** Punch out automatically this many minutes after the scheduled shift end; null = off. */
  autoPunchOutAfterShiftMinutes: z.number().int('Use whole minutes').min(0, 'At least 0 minutes').max(720, 'At most 720 minutes').nullable().default(null),
});
export type AttendanceSettings = z.output<typeof attendanceSettingsSchema>;

export const locationSettingsSchema = z.object({
  /** Off: the app does not track, and uploaded samples are refused. */
  trackingEnabled: z.boolean(),
  /** Seconds between samples. */
  intervalSec: z.number().refine((n) => (TRACKING_INTERVALS_SEC as readonly number[]).includes(n), 'Choose an interval from the list'),
  /** Track only between punch-in and punch-out. */
  onlyWhilePunchedIn: z.boolean(),
  /** Skip a sample when the phone moved less than this (metres). */
  minDistanceM: z.number().int('Use whole metres').min(0, 'At least 0').max(500, 'At most 500 metres'),
});
export type LocationSettings = z.infer<typeof locationSettingsSchema>;

export const odometerSettingsSchema = z
  .object({
    enabled: z.boolean(),
    readingAtPunchIn: z.boolean(),
    readingAtPunchOut: z.boolean(),
    photoRequired: z.boolean(),
    unit: z.enum(ODOMETER_UNITS, 'Choose a unit'),
    /** Readings implying more than this per day are flagged by the app. */
    maxDailyDistance: z.number().int('Use a whole number').min(1, 'At least 1').max(2000, 'At most 2000'),
  })
  .refine((o) => !o.enabled || o.readingAtPunchIn || o.readingAtPunchOut, { path: ['readingAtPunchIn'], message: 'Ask for at least one reading, or turn the odometer off' });
export type OdometerSettings = z.infer<typeof odometerSettingsSchema>;

export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettings = {
  punchInsideGeofence: false,
  blockEarlyPunchOut: false,
  autoPunchOutHours: null,
  requireLocation: false,
  halfDayIfLateByMinutes: null,
  autoPunchOutAfterShiftMinutes: null,
};
export const DEFAULT_LOCATION_SETTINGS: LocationSettings = { trackingEnabled: true, intervalSec: 300, onlyWhilePunchedIn: true, minDistanceM: 50 };
export const DEFAULT_ODOMETER_SETTINGS: OdometerSettings = { enabled: false, readingAtPunchIn: true, readingAtPunchOut: true, photoRequired: false, unit: 'km', maxDailyDistance: 300 };

export const TEAM_SETTING_SECTIONS = ['attendance', 'location', 'odometer'] as const;
export type TeamSettingSection = (typeof TEAM_SETTING_SECTIONS)[number];

export interface TeamSettingsRow<T> {
  team: Option;
  /** False while the team uses the defaults. */
  saved: boolean;
  settings: T;
}

export const teamSettingsCopySchema = z.object({
  fromTeamId: z.uuid('Choose a team'),
  toTeamIds: z.array(z.uuid()).min(1, 'Choose at least one team').max(200),
});
export type TeamSettingsCopyInput = z.infer<typeof teamSettingsCopySchema>;

/** What the mobile app applies for the signed-in employee (GET /tracking/config). */
export interface DeviceConfigDTO {
  team: Option | null;
  attendance: AttendanceSettings;
  location: LocationSettings;
  odometer: OdometerSettings;
}

/* ------------------------------------------------------------------ */
/* Compliance (company-wide)                                           */
/* ------------------------------------------------------------------ */

export const COMPLIANCE_LIMIT_DEFAULT = 3;
/** Employees with bad app or location settings on at least this many of the days shown are flagged. */
export const complianceSettingsSchema = z.object({
  badDaysLimit: z.number({ error: 'Enter a number of days' }).int('Use whole days').min(1, 'At least 1 day').max(30, 'At most 30 days'),
});
export type ComplianceSettings = z.infer<typeof complianceSettingsSchema>;
