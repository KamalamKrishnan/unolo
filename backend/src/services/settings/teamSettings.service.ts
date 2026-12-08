/**
 * Settings → Attendance, Location Tracking and Odometer (per team), and Settings → Compliance.
 * A team without a saved row uses the defaults from @fieldops/shared.
 */
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  DEFAULT_LOCATION_SETTINGS,
  DEFAULT_ODOMETER_SETTINGS,
  type AttendanceSettings,
  type ComplianceSettings,
  type DeviceConfigDTO,
  type LocationSettings,
  type OdometerSettings,
  type OdometerUnit,
  type TeamSettingSection,
  type TeamSettingsCopyInput,
  type TeamSettingsRow,
} from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, notFound } from '../../utils/errors.js';

type SectionSettings = { attendance: AttendanceSettings; location: LocationSettings; odometer: OdometerSettings };

const pickAttendance = (r: AttendanceSettings): AttendanceSettings => ({
  punchInsideGeofence: r.punchInsideGeofence,
  blockEarlyPunchOut: r.blockEarlyPunchOut,
  autoPunchOutHours: r.autoPunchOutHours,
  requireLocation: r.requireLocation,
  halfDayIfLateByMinutes: r.halfDayIfLateByMinutes,
  autoPunchOutAfterShiftMinutes: r.autoPunchOutAfterShiftMinutes,
});
const pickLocation = (r: LocationSettings): LocationSettings => ({ trackingEnabled: r.trackingEnabled, intervalSec: r.intervalSec, onlyWhilePunchedIn: r.onlyWhilePunchedIn, minDistanceM: r.minDistanceM });
const pickOdometer = (r: Omit<OdometerSettings, 'unit'> & { unit: string }): OdometerSettings => ({
  enabled: r.enabled,
  readingAtPunchIn: r.readingAtPunchIn,
  readingAtPunchOut: r.readingAtPunchOut,
  photoRequired: r.photoRequired,
  unit: r.unit as OdometerUnit,
  maxDailyDistance: r.maxDailyDistance,
});

/** Per section: read one team's row, all rows of a company, and upsert. */
const SECTIONS = {
  attendance: {
    defaults: DEFAULT_ATTENDANCE_SETTINGS,
    pick: pickAttendance,
    one: (teamId: string) => prisma.teamAttendanceSettings.findUnique({ where: { teamId } }),
    upsert: (teamId: string, companyId: string, data: AttendanceSettings, by: string) =>
      prisma.teamAttendanceSettings.upsert({ where: { teamId }, create: { teamId, companyId, ...data, updatedById: by }, update: { ...data, updatedById: by } }),
    many: (companyId: string) => prisma.teamAttendanceSettings.findMany({ where: { companyId } }),
  },
  location: {
    defaults: DEFAULT_LOCATION_SETTINGS,
    pick: pickLocation,
    one: (teamId: string) => prisma.teamLocationSettings.findUnique({ where: { teamId } }),
    upsert: (teamId: string, companyId: string, data: LocationSettings, by: string) =>
      prisma.teamLocationSettings.upsert({ where: { teamId }, create: { teamId, companyId, ...data, updatedById: by }, update: { ...data, updatedById: by } }),
    many: (companyId: string) => prisma.teamLocationSettings.findMany({ where: { companyId } }),
  },
  odometer: {
    defaults: DEFAULT_ODOMETER_SETTINGS,
    pick: pickOdometer,
    one: (teamId: string) => prisma.teamOdometerSettings.findUnique({ where: { teamId } }),
    upsert: (teamId: string, companyId: string, data: OdometerSettings, by: string) =>
      prisma.teamOdometerSettings.upsert({ where: { teamId }, create: { teamId, companyId, ...data, updatedById: by }, update: { ...data, updatedById: by } }),
    many: (companyId: string) => prisma.teamOdometerSettings.findMany({ where: { companyId } }),
  },
} as const;

// The section table is chosen at run time; this keeps the per-section types apart for callers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const section = <S extends TeamSettingSection>(s: S) => SECTIONS[s] as any as {
  defaults: SectionSettings[S];
  pick: (r: SectionSettings[S]) => SectionSettings[S];
  one: (teamId: string) => Promise<SectionSettings[S] | null>;
  upsert: (teamId: string, companyId: string, data: SectionSettings[S], by: string) => Promise<SectionSettings[S]>;
  many: (companyId: string) => Promise<(SectionSettings[S] & { teamId: string })[]>;
};

export async function listTeamSettings<S extends TeamSettingSection>(companyId: string, s: S): Promise<TeamSettingsRow<SectionSettings[S]>[]> {
  const sec = section(s);
  const [teams, rows] = await Promise.all([prisma.team.findMany({ where: { companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }), sec.many(companyId)]);
  const byTeam = new Map(rows.map((r) => [r.teamId, r]));
  return teams.map((t) => {
    const r = byTeam.get(t.id);
    return { team: t, saved: !!r, settings: sec.pick(r ?? sec.defaults) };
  });
}

async function teamInCompany(companyId: string, teamId: string) {
  const t = await prisma.team.findFirst({ where: { id: teamId, companyId }, select: { id: true, name: true } });
  if (!t) throw notFound('Team not found.');
  return t;
}

export async function saveTeamSettings<S extends TeamSettingSection>(auth: AuthContext, s: S, teamId: string, input: SectionSettings[S]): Promise<TeamSettingsRow<SectionSettings[S]>> {
  const team = await teamInCompany(auth.companyId, teamId);
  const sec = section(s);
  const row = await sec.upsert(teamId, auth.companyId, sec.pick(input), auth.userId);
  return { team, saved: true, settings: sec.pick(row) };
}

export async function copyTeamSettings(auth: AuthContext, s: TeamSettingSection, input: TeamSettingsCopyInput) {
  await teamInCompany(auth.companyId, input.fromTeamId);
  const targets = [...new Set(input.toTeamIds.filter((id) => id !== input.fromTeamId))];
  if (!targets.length) throw badRequest('Choose teams other than the one being copied.', { toTeamIds: 'Choose other teams' });
  if ((await prisma.team.count({ where: { companyId: auth.companyId, id: { in: targets } } })) !== targets.length) throw notFound('Team not found.');
  const sec = section(s);
  const from = sec.pick((await sec.one(input.fromTeamId)) ?? sec.defaults);
  for (const teamId of targets) await sec.upsert(teamId, auth.companyId, from, auth.userId);
  return { copied: targets.length };
}

/** The settings that apply to a team (defaults without a team or a saved row). */
export async function settingsFor<S extends TeamSettingSection>(s: S, teamId: string | null): Promise<SectionSettings[S]> {
  const sec = section(s);
  if (!teamId) return sec.defaults;
  return sec.pick((await sec.one(teamId)) ?? sec.defaults);
}

/** What the mobile app applies for the caller's own employee record. */
export async function deviceConfig(auth: AuthContext): Promise<DeviceConfigDTO> {
  const emp = await prisma.employee.findFirst({ where: { companyId: auth.companyId, userId: auth.userId, deletedAt: null }, select: { team: { select: { id: true, name: true } } } });
  if (!emp) throw badRequest('This login is not linked to an employee.');
  const teamId = emp.team?.id ?? null;
  const [attendance, location, odometer] = await Promise.all([settingsFor('attendance', teamId), settingsFor('location', teamId), settingsFor('odometer', teamId)]);
  return { team: emp.team, attendance, location, odometer };
}

/* ------------------------------------------------------------------ */
/* Compliance                                                          */
/* ------------------------------------------------------------------ */

export async function getComplianceSettings(companyId: string): Promise<ComplianceSettings> {
  const c = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { complianceBadDaysLimit: true } });
  return { badDaysLimit: c.complianceBadDaysLimit };
}

export async function saveComplianceSettings(companyId: string, input: ComplianceSettings): Promise<ComplianceSettings> {
  await prisma.company.update({ where: { id: companyId }, data: { complianceBadDaysLimit: input.badDaysLimit } });
  return getComplianceSettings(companyId);
}
