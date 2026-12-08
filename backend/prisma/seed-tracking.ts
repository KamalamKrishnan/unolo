/**
 * Location and phone-health development data. Entirely synthetic: routes start at each seeded
 * punch-in (itself jittered around a made-up point) and wander between invented "Demo Site" stops.
 *
 * Re-runnable: samples for the last TRACK_DAYS are regenerated from the current punches,
 * and device reports for those days are overwritten.
 *
 * Scenarios for the dashboard (seeded employees in user-code order):
 *  - #2 drains to a low battery · #4 goes quiet 75 minutes ago (Punched In (Inactive))
 *  - #5 switches GPS off for the last 15 minutes today · #7 never reports phone health (No Data)
 *  - #1 had bad location settings yesterday · #6 has bad app settings yesterday and today
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { addDays, dateRange, dbDate, localDateKey, localDayBounds } from '../src/utils/dates.js';

const TRACK_DAYS = 7;
const STEP_MIN = 5;
const SPEED_KMH = 22;

function rand(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

const PHONES = [
  ['Samsung', 'Galaxy A54', '14'],
  ['Xiaomi', 'Redmi Note 13', '14'],
  ['Motorola', 'Moto G84', '14'],
  ['OnePlus', 'Nord CE 3', '13'],
  ['Realme', 'Narzo 60', '13'],
] as const;

interface Ping {
  companyId: string;
  employeeId: string;
  recordedAt: Date;
  lat: number;
  lng: number;
  accuracyM: number;
  battery: number;
  gpsOn: boolean;
  address: string | null;
}

export async function seedTracking(prisma: PrismaClient, companyId: string, tz: string) {
  const employees = await prisma.employee.findMany({
    where: { companyId, userCode: { startsWith: 'seed' }, deletedAt: null },
    orderBy: { userCode: 'asc' },
    select: { id: true, userCode: true, active: true },
  });
  const ids = employees.map((e) => e.id);
  const now = new Date();
  const today = localDateKey(now, tz);
  const from = addDays(today, -(TRACK_DAYS - 1));
  const { start } = localDayBounds(from, tz);
  await prisma.locationPing.deleteMany({ where: { employeeId: { in: ids }, recordedAt: { gte: start } } });

  const punches = await prisma.punchEvent.findMany({ where: { employeeId: { in: ids }, occurredAt: { gte: start } }, orderBy: { occurredAt: 'asc' } });
  const byDay = new Map<string, typeof punches>();
  for (const p of punches) {
    const k = `${p.employeeId}|${localDateKey(p.occurredAt, tz)}`;
    (byDay.get(k) ?? byDay.set(k, []).get(k)!).push(p);
  }

  const pings: Ping[] = [];
  for (const [i, e] of employees.entries()) {
    if (!e.active) continue;
    for (const date of dateRange(from, today)) {
      const ps = byDay.get(`${e.id}|${date}`) ?? [];
      const firstIn = ps.find((p) => p.type === 'IN' && p.lat !== null && p.lng !== null);
      if (!firstIn) continue;
      const lastOut = [...ps].reverse().find((p) => p.type === 'OUT' && p.occurredAt > firstIn.occurredAt);
      let end = lastOut?.occurredAt ?? (date === today ? now : null);
      if (!end) continue;
      if (date === today && i === 4 && !lastOut) end = new Date(now.getTime() - 75 * 60_000);
      const gpsOffFrom = date === today && i === 5 && !lastOut ? new Date(now.getTime() - 15 * 60_000) : null;

      // Itinerary: start at the punch-in, then up to four invented stops 1–3 km apart.
      const r = (...k: (string | number)[]) => rand(e.userCode, date, ...k);
      const stops = [{ lat: firstIn.lat!, lng: firstIn.lng!, name: firstIn.address ?? 'Start' }];
      for (let s = 0; s < 4; s++) {
        const prev = stops[stops.length - 1]!;
        stops.push({
          lat: prev.lat + (r('dlat', s) - 0.5) * 0.04,
          lng: prev.lng + (r('dlng', s) - 0.5) * 0.04,
          name: `Demo Site ${1 + Math.floor(r('site', s) * 30)}, Sector ${10 + Math.floor(r('sector', s) * 20)}`,
        });
      }
      let battery = Math.round(88 + r('battery') * 12);
      const drain = i === 2 ? 2.2 : 0.4 + r('drain') * 0.3; // percent per sample
      let t = firstIn.occurredAt.getTime();
      let level = battery;
      const push = (lat: number, lng: number, address: string | null) => {
        if (t > end!.getTime()) return false;
        const at = new Date(t);
        const off = !!gpsOffFrom && at >= gpsOffFrom;
        level = Math.max(5, level - drain);
        battery = Math.round(level);
        pings.push({ companyId, employeeId: e.id, recordedAt: at, lat, lng, accuracyM: Math.round(8 + r('acc', t) * 20), battery, gpsOn: !off, address: off ? null : address });
        t += STEP_MIN * 60_000;
        return true;
      };
      const jitter = (k: string) => (r(k, t) - 0.5) * 0.0006; // about ±30 m
      outer: for (let s = 0; s < stops.length; s++) {
        const here = stops[s]!;
        const haltSamples = Math.round((s === 0 ? 20 : 25 + r('halt', s) * 50) / STEP_MIN);
        for (let k = 0; k < haltSamples; k++) if (!push(here.lat + jitter('hl'), here.lng + jitter('hg'), here.name)) break outer;
        const next = stops[s + 1];
        if (!next) {
          // Stay at the last stop until the end of the day.
          while (push(here.lat + jitter('hl'), here.lng + jitter('hg'), here.name));
          break;
        }
        const km = Math.hypot((next.lat - here.lat) * 111, (next.lng - here.lng) * 111 * Math.cos((here.lat * Math.PI) / 180));
        const steps = Math.max(1, Math.ceil(((km / SPEED_KMH) * 60) / STEP_MIN));
        for (let k = 1; k < steps; k++) {
          const f = k / steps;
          if (!push(here.lat + (next.lat - here.lat) * f + jitter('tl') / 3, here.lng + (next.lng - here.lng) * f + jitter('tg') / 3, null)) break outer;
        }
      }
    }
  }
  for (let k = 0; k < pings.length; k += 5000) await prisma.locationPing.createMany({ data: pings.slice(k, k + 5000), skipDuplicates: true });

  // Phone health for each day of the window.
  let reports = 0;
  for (const [i, e] of employees.entries()) {
    if (!e.active || i === 7) continue;
    const [manufacturer, model, osVersion] = PHONES[i % PHONES.length]!;
    for (const date of dateRange(from, today)) {
      const issues: string[] = [];
      if (i === 1 && date === addDays(today, -1)) issues.push('location_permission');
      if (i === 6 && date >= addDays(today, -1)) issues.push('battery_optimisation', 'autostart_off');
      if (i === 5 && date === today) issues.push('gps_off');
      const data = {
        appVersion: i % 4 === 3 ? '3.2.0' : '3.4.1',
        manufacturer,
        model,
        osVersion,
        issues,
        appSettingsOk: !issues.some((x) => ['battery_optimisation', 'autostart_off', 'background_restricted', 'notifications_off'].includes(x)),
        locationSettingsOk: !issues.some((x) => ['location_permission', 'gps_off', 'precise_location_off'].includes(x)),
        reportedAt: date === today ? now : new Date(localDayBounds(date, tz).start.getTime() + 9.5 * 3_600_000),
      };
      await prisma.deviceReport.upsert({
        where: { employeeId_date: { employeeId: e.id, date: dbDate(date) } },
        update: data,
        create: { companyId, employeeId: e.id, date: dbDate(date), ...data },
      });
      reports++;
    }
  }
  return { pings: pings.length, deviceReports: reports };
}
