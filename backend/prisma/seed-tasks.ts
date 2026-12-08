/**
 * Task development data. Entirely synthetic: invented "Demo Site" addresses near each seeded punch.
 *
 * Re-runnable: tasks marked with an Internal Task ID starting "DEMO-" are regenerated for
 * the last PAST_DAYS and the next FUTURE_DAYS (relative to today), so the same day gives the same data.
 *
 * - Days with a punch-in get 2–3 tasks within working hours, mostly completed; about one in four
 *   starts late and a few are missed (left not started, so they read as "Delayed").
 * - Today: earlier tasks are done, the current one is in progress, later ones haven't started.
 *   Seeded employee #0 (the Marketing Person login) always has a task later today.
 * - Upcoming weekdays get 1–2 tasks each. "Central" has open team tasks (no employee yet).
 */
import type { Prisma, PrismaClient } from '../src/generated/prisma/client.js';
import { addDays, dateRange, localDateKey, localDayBounds, weekday, zonedTimeToUtc } from '../src/utils/dates.js';

const PAST_DAYS = 20;
const FUTURE_DAYS = 6;
const MARK = 'DEMO-';

function rand(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}
const pick = <T>(list: readonly T[], r: number) => list[Math.floor(r * list.length) % list.length]!;
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

type Sections = { id: string; title: string; fields: { id: string; label: string; type: string; required: boolean; options: string[] }[] }[];

const TEMPLATES: { name: string; description: string; team?: string; sections: Sections }[] = [
  {
    name: 'Payment Collection',
    description: 'Collect an outstanding payment and record the next follow-up.',
    sections: [
      {
        id: 'seccollect1',
        title: 'Collection',
        fields: [
          { id: 'fldamount01', label: 'Amount collected', type: 'number', required: true, options: [] },
          { id: 'fldmode0001', label: 'Payment mode', type: 'dropdown', required: true, options: ['Cash', 'Cheque', 'UPI', 'Bank transfer'] },
          { id: 'fldfollow01', label: 'Next follow-up', type: 'date', required: false, options: [] },
          { id: 'fldcontact1', label: 'Contact number', type: 'contact', required: false, options: [] },
        ],
      },
    ],
  },
  {
    name: 'Product Demo',
    description: 'Demonstrate products at a prospect site.',
    team: 'North Zone',
    sections: [
      {
        id: 'secdemo0001',
        title: 'Demo',
        fields: [
          { id: 'fldproduct1', label: 'Products shown', type: 'checkbox', required: true, options: ['Water purifier', 'Air purifier', 'Vacuum cleaner'] },
          { id: 'fldattend01', label: 'Attendees', type: 'number', required: false, options: [] },
          { id: 'fldspot0001', label: 'Demo location', type: 'location', required: false, options: [] },
        ],
      },
      { id: 'secdemo0002', title: 'Outcome', fields: [{ id: 'fldoutcome1', label: 'Interest level', type: 'dropdown', required: true, options: ['High', 'Medium', 'Low'] }] },
    ],
  },
];

function valuesFor(template: string, key: string, day: string, lat: number, lng: number): Prisma.InputJsonValue {
  const r = (n: number) => rand(key, 'v', n);
  switch (template) {
    case 'Store Visit':
      return { fldstore01: pick(['Good', 'Good', 'Needs attention', 'Closed'], r(1)), fldstock01: Math.round(20 + r(2) * 180), ...(r(3) < 0.4 ? { fldnotes01: 'Restocked the front shelf.' } : {}) };
    case 'Payment Collection':
      return {
        fldamount01: Math.round(2 + r(1) * 48) * 500,
        fldmode0001: pick(['Cash', 'Cheque', 'UPI', 'Bank transfer'], r(2)),
        ...(r(3) < 0.6 ? { fldfollow01: addDays(day, 7 + Math.floor(r(4) * 14)) } : {}),
      };
    case 'Product Demo':
      return {
        // At least one product: the first is always shown, the others half the time.
        fldproduct1: ['Water purifier', 'Air purifier', 'Vacuum cleaner'].filter((_, i) => i === 0 || r(10 + i) < 0.5),
        fldattend01: 1 + Math.floor(r(2) * 6),
        fldspot0001: { lat: +(lat + (r(3) - 0.5) * 0.002).toFixed(6), lng: +(lng + (r(4) - 0.5) * 0.002).toFixed(6) },
        fldoutcome1: pick(['High', 'Medium', 'Low'], r(5)),
      };
    default:
      return {};
  }
}

export async function seedTasks(prisma: PrismaClient, companyId: string, tz: string, createdById: string) {
  const teams = new Map((await prisma.team.findMany({ where: { companyId }, select: { id: true, name: true } })).map((t) => [t.name, t.id]));
  for (const t of TEMPLATES)
    if (!(await prisma.taskTemplate.findFirst({ where: { companyId, name: t.name } })))
      await prisma.taskTemplate.create({
        data: { companyId, name: t.name, description: t.description, teamIds: t.team && teams.get(t.team) ? [teams.get(t.team)!] : [], sections: t.sections, createdById, updatedById: createdById },
      });
  // Only the seed's own forms, so the data doesn't depend on templates people (or tests) created.
  const templates = await prisma.taskTemplate.findMany({
    where: { companyId, active: true, name: { in: ['Store Visit', ...TEMPLATES.map((t) => t.name)] } },
    select: { id: true, name: true, teamIds: true },
  });

  const employees = await prisma.employee.findMany({
    where: { companyId, userCode: { startsWith: 'seed' }, deletedAt: null, active: true },
    orderBy: { userCode: 'asc' },
    select: { id: true, userCode: true, teamId: true },
  });
  await prisma.task.deleteMany({ where: { companyId, internalId: { startsWith: MARK } } });

  const now = new Date();
  const today = localDateKey(now, tz);
  const from = addDays(today, -PAST_DAYS);
  const punches = await prisma.punchEvent.findMany({
    where: { employeeId: { in: employees.map((e) => e.id) }, type: 'IN', occurredAt: { gte: localDayBounds(from, tz).start } },
    orderBy: { occurredAt: 'asc' },
    select: { employeeId: true, occurredAt: true, lat: true, lng: true },
  });
  const firstIn = new Map<string, (typeof punches)[number]>();
  for (const p of punches) {
    const k = `${p.employeeId}|${localDateKey(p.occurredAt, tz)}`;
    if (!firstIn.has(k)) firstIn.set(k, p);
  }

  const rows: Prisma.TaskCreateManyInput[] = [];
  let seq = 0;
  const add = (t: Omit<Prisma.TaskCreateManyInput, 'companyId' | 'internalId' | 'createdById' | 'updatedById'>) =>
    rows.push({ companyId, internalId: `${MARK}${String(++seq).padStart(5, '0')}`, createdById, updatedById: createdById, ...t });

  employees.forEach((e, idx) => {
    const usable = templates.filter((t) => !t.teamIds.length || (e.teamId && t.teamIds.includes(e.teamId)));
    for (const day of dateRange(from, addDays(today, FUTURE_DAYS))) {
      const future = day > today;
      const punch = firstIn.get(`${e.id}|${day}`);
      if (!future && !punch && !(idx === 0 && day === today)) continue; // no work recorded that day
      if (future && weekday(day) === 0) continue;
      const count = future ? 1 + Math.floor(rand(e.userCode, day, 'n') * 2) : 2 + Math.floor(rand(e.userCode, day, 'n') * 2);
      const baseLat = punch?.lat ?? 12.97 + rand(e.userCode, 'lat') * 0.1;
      const baseLng = punch?.lng ?? 77.59 + rand(e.userCode, 'lng') * 0.1;
      for (let i = 0; i < count; i++) {
        const key = `${e.userCode}|${day}|${i}`;
        const template = usable.length && rand(key, 'tpl') < 0.85 ? pick(usable, rand(key, 'which')) : null;
        let startMin = [600, 750, 930][i]! + Math.floor(rand(key, 'jit') * 4) * 15; // 10:00, 12:30, 15:30 (+0–45 min)
        // The Marketing Person always has something still to do today.
        if (idx === 0 && day === today && i === count - 1) startMin = Math.max(startMin, Math.min(23 * 60, Math.ceil((now.getTime() - localDayBounds(today, tz).start.getTime()) / 60_000 / 15) * 15 + 60));
        const scheduledStart = zonedTimeToUtc(day, hhmm(Math.min(startMin, 23 * 60)), tz);
        const scheduledEnd = zonedTimeToUtc(day, hhmm(Math.min(startMin + 60, 23 * 60 + 59)), tz);
        const lat = +(baseLat + (rand(key, 'la') - 0.5) * 0.03).toFixed(6);
        const lng = +(baseLng + (rand(key, 'ln') - 0.5) * 0.03).toFixed(6);
        const late = rand(key, 'late') < 0.25 ? 10 + Math.floor(rand(key, 'lm') * 50) : -Math.floor(rand(key, 'em') * 6);
        const startedAt = new Date(scheduledStart.getTime() + late * 60_000);
        const completedAt = new Date(startedAt.getTime() + (20 + Math.floor(rand(key, 'dur') * 55)) * 60_000);
        const missed = !future && rand(key, 'miss') < 0.08;
        let state: 'not_started' | 'in_progress' | 'completed' = 'not_started';
        if (!future && !missed) state = completedAt <= now ? 'completed' : startedAt <= now ? 'in_progress' : 'not_started';
        add({
          templateId: template?.id ?? null,
          assigneeType: 'employee',
          employeeId: e.id,
          scheduledStart,
          scheduledEnd,
          status: state,
          startedAt: state === 'not_started' ? null : startedAt,
          completedAt: state === 'completed' ? completedAt : null,
          startLat: state === 'not_started' ? null : lat,
          startLng: state === 'not_started' ? null : lng,
          endLat: state === 'completed' ? lat : null,
          endLng: state === 'completed' ? lng : null,
          address: `Demo Site ${1 + Math.floor(rand(key, 'site') * 40)}, Sample Road`,
          lat,
          lng,
          source: rand(key, 'src') < 0.1 ? 'api' : 'panel',
          values: state === 'completed' && template ? valuesFor(template.name, key, day, lat, lng) : {},
        });
      }
    }
  });

  // Open team tasks: picked up by whoever in the team starts them first.
  const central = teams.get('Central');
  const storeVisit = templates.find((t) => t.name === 'Store Visit');
  if (central)
    for (const [d, h] of [
      [today, 16],
      [addDays(today, 1), 11],
      [addDays(today, 2), 14],
    ] as const)
      add({
        templateId: storeVisit?.id ?? null,
        assigneeType: 'team',
        teamId: central,
        scheduledStart: zonedTimeToUtc(d, hhmm(h * 60), tz),
        scheduledEnd: zonedTimeToUtc(d, hhmm(h * 60 + 60), tz),
        address: `Demo Site ${h + 3}, Sample Road`,
        notes: 'Whoever is nearest, please pick this up.',
      });

  for (let i = 0; i < rows.length; i += 1000) await prisma.task.createMany({ data: rows.slice(i, i + 1000) });
  return { tasks: rows.length, templates: templates.length };
}
