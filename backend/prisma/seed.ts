/**
 * Development seed. All data is fictional (example.com addresses, invented names).
 * Idempotent: safe to run repeatedly; it upserts by natural keys.
 *
 * Password for every seeded user comes from SEED_PASSWORD — never hard-coded.
 */
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/utils/crypto.js';
import { seedAttendance } from './seed-attendance.js';
import { seedLeaves } from './seed-leaves.js';
import { seedTracking } from './seed-tracking.js';
import { seedTasks } from './seed-tasks.js';
import { seedClients } from './seed-clients.js';
import { clearDemoClientOrders, seedOrders } from './seed-orders.js';
import { seedExpenses } from './seed-expenses.js';
import { seedTargets } from './seed-targets.js';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, MODULES, ROLE_LABELS, type BuiltInRole } from '@fieldops/shared';

const prisma = new PrismaClient();

const COMPANY_NAME = 'Northwind Field Services';

const USERS: { email: string; name: string; role: BuiltInRole }[] = [
  { email: 'admin@example.com', name: 'Meera Iyer', role: 'ADMIN' },
  { email: 'ops.lead@example.com', name: 'Rahul Bhatt', role: 'ADMIN' },
  { email: 'field.rep@example.com', name: 'Arjun Nair', role: 'MARKETING_PERSON' },
  { email: 'field.rep2@example.com', name: 'Diya Menon', role: 'MARKETING_PERSON' },
];

async function main() {
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 8) throw new Error('Set SEED_PASSWORD (min 8 chars) before seeding.');
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo users in production.');

  const existing = await prisma.company.findFirst({ where: { name: COMPANY_NAME } });
  const company =
    existing ??
    (await prisma.company.create({ data: { name: COMPANY_NAME, plan: 'Standard', timezone: 'Asia/Kolkata', currency: 'INR', enabledModules: [...MODULES] } }));

  const roles: Record<BuiltInRole, string> = {} as Record<BuiltInRole, string>;
  for (const key of Object.keys(DEFAULT_ROLE_PERMISSIONS) as BuiltInRole[]) {
    const role = await prisma.role.upsert({
      where: { companyId_key: { companyId: company.id, key } },
      update: { permissions: DEFAULT_ROLE_PERMISSIONS[key], scope: DEFAULT_ROLE_SCOPE[key], name: ROLE_LABELS[key] },
      create: {
        companyId: company.id,
        key,
        name: ROLE_LABELS[key],
        description: key === 'ADMIN' ? 'Full access to every module and setting.' : 'Field staff: own attendance, tasks, clients, orders and expenses.',
        permissions: DEFAULT_ROLE_PERMISSIONS[key],
        scope: DEFAULT_ROLE_SCOPE[key],
      },
    });
    roles[key] = role.id;
  }

  const passwordHash = await hashPassword(password);
  const userIds: Record<string, string> = {};
  for (const u of USERS) {
    const row = await prisma.user.upsert({
      where: { emailNormalized: u.email.toLowerCase() },
      update: { name: u.name, roleId: roles[u.role], passwordHash, active: true, failedLoginCount: 0, lockedUntil: null, deletedAt: null },
      create: { companyId: company.id, roleId: roles[u.role], email: u.email, emailNormalized: u.email.toLowerCase(), name: u.name, passwordHash },
    });
    userIds[u.email] = row.id;
  }

  /* ---------- Organization (fictional) ---------- */
  const designations: Record<string, string> = {};
  for (const name of ['Operations Manager', 'Area Lead', 'Senior Field Executive', 'Field Executive']) {
    const d = await prisma.designation.upsert({ where: { companyId_name: { companyId: company.id, name } }, update: {}, create: { companyId: company.id, name } });
    designations[name] = d.id;
  }

  const teams: Record<string, string> = {};
  const root = await prisma.team.upsert({ where: { companyId_name: { companyId: company.id, name: 'Field Operations' } }, update: {}, create: { companyId: company.id, name: 'Field Operations' } });
  teams['Field Operations'] = root.id;
  for (const name of ['North Zone', 'South Zone', 'East Zone', 'West Zone', 'Central']) {
    const t = await prisma.team.upsert({ where: { companyId_name: { companyId: company.id, name } }, update: { parentId: root.id }, create: { companyId: company.id, name, parentId: root.id } });
    teams[name] = t.id;
  }

  const meera = userIds['admin@example.com']!;
  const rahul = userIds['ops.lead@example.com']!;
  await prisma.user.update({ where: { id: meera }, data: { internalId: 'ADM001', designationId: designations['Operations Manager'] } });
  await prisma.user.update({ where: { id: rahul }, data: { internalId: 'ADM002', designationId: designations['Area Lead'], reportsToId: meera } });

  const FIRST = ['Arjun', 'Diya', 'Kabir', 'Isha', 'Rohan', 'Ananya', 'Vikram', 'Sneha', 'Farhan', 'Lakshmi', 'Nikhil', 'Pooja', 'Siddharth', 'Tara', 'Yusuf', 'Kavya', 'Manish', 'Ritika', 'Gautam', 'Neha', 'Aditya', 'Meghna', 'Harsh', 'Zoya'];
  const LAST = ['Nair', 'Menon', 'Kapoor', 'Das', 'Pillai', 'Joshi', 'Reddy', 'Bose', 'Khan', 'Shetty', 'Verma', 'Gill', 'Patel', 'Naidu', 'Sen', 'Iyer', 'Rao', 'Malhotra', 'Chawla', 'Saxena', 'Bhat', 'Kulkarni', 'Mehta', 'Ali'];
  const zones = ['North Zone', 'South Zone', 'East Zone', 'West Zone', 'Central'];
  for (let i = 0; i < FIRST.length; i++) {
    const first = FIRST[i]!;
    const last = LAST[i]!;
    // The first two employees are the seeded Marketing Person logins.
    const loginEmail = i === 0 ? 'field.rep@example.com' : i === 1 ? 'field.rep2@example.com' : null;
    const email = loginEmail ?? `${first}.${last}`.toLowerCase() + '@example.com';
    const userCode = `seed${String(i + 1).padStart(4, '0')}`;
    const data = {
      companyId: company.id,
      userId: loginEmail ? userIds[loginEmail]! : null,
      firstName: first,
      lastName: last,
      email,
      emailNormalized: email.toLowerCase(),
      countryCode: '+91',
      phone: `90000${String(10000 + i * 137).slice(0, 5)}`,
      internalId: `EMP${String(1001 + i)}`,
      joiningDate: new Date(Date.UTC(2024 + (i % 3), i % 12, 1 + (i % 27))),
      teamId: teams[zones[i % zones.length]!]!,
      designationId: designations[i % 5 === 0 ? 'Senior Field Executive' : 'Field Executive']!,
      reportingManagerId: i % 2 === 0 ? meera : rahul,
      active: i % 11 !== 10,
      deviceId: i % 4 === 0 ? `device-${userCode}` : null,
      deviceBoundAt: i % 4 === 0 ? new Date() : null,
    };
    await prisma.employee.upsert({ where: { userCode }, update: { ...data, deletedAt: null }, create: { ...data, userCode } });
  }

  /* ---------- Settings (fictional) ---------- */
  const cid = company.id;
  const fields: [string, string, string[], boolean][] = [
    ['Blood Group', 'dropdown', ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'], false],
    ['Emergency Contact', 'text', [], false],
    ['Vehicle Number', 'text', [], false],
  ];
  for (const [i, [name, type, options, required]] of fields.entries())
    await prisma.customField.upsert({ where: { companyId_entity_name: { companyId: cid, entity: 'employee', name } }, update: {}, create: { companyId: cid, entity: 'employee', name, type, options, required, sequence: i + 1 } });
  for (const name of ['Warehouse', 'Retail Store', 'Distributor', 'Office'])
    await prisma.siteType.upsert({ where: { companyId_name: { companyId: cid, name } }, update: {}, create: { companyId: cid, name } });
  const cats: [string, number | null, number | null, boolean, boolean][] = [
    ['Travel', 2000, 15000, true, false],
    ['Food', 500, 6000, false, false],
    ['Lodging', 3000, 20000, true, true],
    ['Mobile Recharge', 500, 500, false, true],
  ];
  for (const [name, perClaimLimit, monthlyLimit, enableForAdvances, receiptRequired] of cats)
    await prisma.expenseCategory.upsert({ where: { companyId_name: { companyId: cid, name } }, update: {}, create: { companyId: cid, name, perClaimLimit, monthlyLimit, enableForAdvances, receiptRequired } });

  const leaveTypes: Record<string, string> = {};
  for (const [name, category] of [['Casual Leave', 'regular'], ['Sick Leave', 'regular'], ['Earned Leave', 'auto_earned'], ['Compensatory Off', 'comp_off']] as const) {
    const t = await prisma.leaveType.upsert({ where: { companyId_name: { companyId: cid, name } }, update: {}, create: { companyId: cid, name, category } });
    leaveTypes[name] = t.id;
  }
  let policy = await prisma.leavePolicy.findFirst({ where: { companyId: cid, name: 'Standard Leave Policy' } });
  if (!policy) {
    policy = await prisma.leavePolicy.create({ data: { companyId: cid, name: 'Standard Leave Policy', cycleStartMonth: 1, approvalFlow: 'manager' } });
    await prisma.leavePolicyRule.createMany({
      data: [
        { policyId: policy.id, leaveTypeId: leaveTypes['Casual Leave']!, daysPerYear: 12, carryForwardMax: 0 },
        { policyId: policy.id, leaveTypeId: leaveTypes['Sick Leave']!, daysPerYear: 8, carryForwardMax: 0 },
        { policyId: policy.id, leaveTypeId: leaveTypes['Earned Leave']!, daysPerYear: 15, carryForwardMax: 10, allowHalfDay: false },
      ],
    });
  }
  const holidayIds: string[] = [];
  for (const [name, date, optional] of [
    ["New Year's Day", '2026-01-01', true],
    ['Republic Day', '2026-01-26', false],
    ['Holi', '2026-03-04', false],
    ['Independence Day', '2026-08-15', false],
    ['Gandhi Jayanti', '2026-10-02', false],
    ['Diwali', '2026-11-08', false],
    ['Christmas', '2026-12-25', false],
  ] as const) {
    const d = new Date(`${date}T00:00:00Z`);
    const h = await prisma.holiday.upsert({ where: { companyId_date_name: { companyId: cid, date: d, name } }, update: {}, create: { companyId: cid, name, date: d, optional } });
    holidayIds.push(h.id);
  }
  let plan = await prisma.holidayPlan.findFirst({ where: { companyId: cid, name: 'India Holidays 2026' } });
  if (!plan) {
    plan = await prisma.holidayPlan.create({ data: { companyId: cid, name: 'India Holidays 2026' } });
    await prisma.holidayPlanHoliday.createMany({ data: holidayIds.map((holidayId) => ({ planId: plan!.id, holidayId })) });
  }
  await prisma.employee.updateMany({ where: { companyId: cid, leavePolicyId: null }, data: { leavePolicyId: policy.id, holidayPlanId: plan.id } });

  if (!(await prisma.taskTemplate.findFirst({ where: { companyId: cid, name: 'Store Visit' } })))
    await prisma.taskTemplate.create({
      data: {
        companyId: cid,
        name: 'Store Visit',
        description: 'Standard retail store audit.',
        teamIds: [],
        createdById: meera,
        updatedById: meera,
        sections: [
          {
            id: 'secvisit01',
            title: 'Visit details',
            fields: [
              { id: 'fldstore01', label: 'Store condition', type: 'dropdown', required: true, options: ['Good', 'Needs attention', 'Closed'] },
              { id: 'fldstock01', label: 'Stock on shelf (units)', type: 'number', required: false, options: [] },
              { id: 'fldphoto01', label: 'Shelf photo', type: 'image', required: true, options: [] },
              { id: 'fldnotes01', label: 'Notes', type: 'text', required: false, options: [] },
            ],
          },
        ],
      },
    });

  const att = await seedAttendance(prisma, cid, company.timezone, meera);
  const lv = await seedLeaves(prisma, cid, company.timezone, meera, rahul);
  // After leaves: approved leave days have their punches removed, so no route is made for them.
  const tr = await seedTracking(prisma, cid, company.timezone);
  const tk = await seedTasks(prisma, cid, company.timezone, meera);
  await clearDemoClientOrders(prisma, cid);
  const cs = await seedClients(prisma, cid, meera);
  // After tasks and clients: orders go to the demo clients and some link to completed tasks.
  const od = await seedOrders(prisma, cid, company.timezone, meera, userIds['field.rep@example.com']);
  const ex = await seedExpenses(prisma, cid, company.timezone, userIds['field.rep@example.com']);
  const tg = await seedTargets(prisma, cid, company.timezone, meera);

  console.log(`Seeded "${COMPANY_NAME}": 6 teams, 4 designations, 24 employees, ${att.shifts} shifts, ${att.punches} punches, ${lv.requests} leave requests, ${lv.compOff} comp-off requests, ${tr.pings} location samples, ${tr.deviceReports} device reports, ${tk.tasks} tasks, ${cs.clients} clients, ${cs.sites} sites, ${cs.geofences} geofences, ${od.products} products, ${od.orders} orders, ${ex.claims} expense claims, ${tg.targets} targets, ${USERS.length} logins: ${USERS.map((u) => `${u.email} (${ROLE_LABELS[u.role]})`).join(', ')}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
