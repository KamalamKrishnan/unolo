import type { HolidayDTO, HolidayInput, HolidayPlanDTO, HolidayPlanInput, LeavePolicyDTO, LeaveTypeDTO, LeaveTypeInput } from '@fieldops/shared';
import { LEAVE_CATEGORIES, APPROVAL_FLOWS } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';

const nameTaken = (label: string) => new AppError(409, 'CONFLICT', `${label} with this name already exists.`, { name: `${label} with this name already exists.` });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ---------------- Leave types ---------------- */

export async function listLeaveTypes(companyId: string): Promise<LeaveTypeDTO[]> {
  const rows = await prisma.leaveType.findMany({ where: { companyId }, orderBy: { name: 'asc' }, include: { _count: { select: { rules: true } } } });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category as (typeof LEAVE_CATEGORIES)[number],
    description: t.description,
    paid: t.paid,
    policyCount: t._count.rules,
    createdAt: t.createdAt.toISOString(),
  }));
}

export async function saveLeaveType(companyId: string, input: Required<Omit<LeaveTypeInput, 'description'>> & { description: string | null }, id?: string) {
  if (await prisma.leaveType.findFirst({ where: { companyId, name: { equals: input.name, mode: 'insensitive' }, NOT: id ? { id } : undefined } })) throw nameTaken('A leave type');
  const data = { name: input.name, category: input.category, description: input.description, paid: input.paid };
  if (id) {
    if (!(await prisma.leaveType.findFirst({ where: { id, companyId } }))) throw notFound('Leave type not found.');
    return prisma.leaveType.update({ where: { id }, data });
  }
  return prisma.leaveType.create({ data: { companyId, ...data } });
}

export async function deleteLeaveType(companyId: string, id: string) {
  const t = (await listLeaveTypes(companyId)).find((x) => x.id === id);
  if (!t) throw notFound('Leave type not found.');
  if (t.policyCount > 0) throw conflict(`This leave type is used in ${t.policyCount} leave ${t.policyCount === 1 ? 'policy' : 'policies'}. Remove it from those policies first.`);
  await prisma.leaveType.delete({ where: { id } });
}

/* ---------------- Leave policies ---------------- */

export async function listLeavePolicies(companyId: string): Promise<LeavePolicyDTO[]> {
  const rows = await prisma.leavePolicy.findMany({
    where: { companyId },
    orderBy: { name: 'asc' },
    include: { rules: { include: { leaveType: { select: { name: true } } }, orderBy: { leaveType: { name: 'asc' } } }, _count: { select: { employees: { where: { deletedAt: null } } } } },
  });
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    cycleStartMonth: p.cycleStartMonth,
    approvalFlow: p.approvalFlow as (typeof APPROVAL_FLOWS)[number],
    rules: p.rules.map((r) => ({ leaveTypeId: r.leaveTypeId, leaveTypeName: r.leaveType.name, daysPerYear: r.daysPerYear.toNumber(), carryForwardMax: r.carryForwardMax.toNumber(), allowHalfDay: r.allowHalfDay })),
    employeeCount: p._count.employees,
    updatedAt: p.updatedAt.toISOString(),
  }));
}

interface PolicyParsed {
  name: string;
  cycleStartMonth: number;
  approvalFlow: (typeof APPROVAL_FLOWS)[number];
  rules: { leaveTypeId: string; daysPerYear: number; carryForwardMax: number; allowHalfDay: boolean }[];
}

export async function saveLeavePolicy(companyId: string, input: PolicyParsed, id?: string) {
  if (await prisma.leavePolicy.findFirst({ where: { companyId, name: { equals: input.name, mode: 'insensitive' }, NOT: id ? { id } : undefined } })) throw nameTaken('A leave policy');
  const types = await prisma.leaveType.findMany({ where: { companyId, id: { in: input.rules.map((r) => r.leaveTypeId) } }, select: { id: true } });
  if (types.length !== new Set(input.rules.map((r) => r.leaveTypeId)).size) throw new AppError(400, 'VALIDATION_ERROR', 'A leave type in this policy was not found.', { rules: 'A leave type in this policy was not found.' });
  if (id && !(await prisma.leavePolicy.findFirst({ where: { id, companyId } }))) throw notFound('Leave policy not found.');

  return prisma.$transaction(async (tx) => {
    const policy = id
      ? await tx.leavePolicy.update({ where: { id }, data: { name: input.name, cycleStartMonth: input.cycleStartMonth, approvalFlow: input.approvalFlow } })
      : await tx.leavePolicy.create({ data: { companyId, name: input.name, cycleStartMonth: input.cycleStartMonth, approvalFlow: input.approvalFlow } });
    // Rules are replaced as a set.
    await tx.leavePolicyRule.deleteMany({ where: { policyId: policy.id } });
    await tx.leavePolicyRule.createMany({ data: input.rules.map((r) => ({ policyId: policy.id, ...r })) });
    return policy;
  });
}

export async function deleteLeavePolicy(companyId: string, id: string) {
  const p = (await listLeavePolicies(companyId)).find((x) => x.id === id);
  if (!p) throw notFound('Leave policy not found.');
  if (p.employeeCount > 0) throw conflict(`${plural(p.employeeCount, 'employee')} ${p.employeeCount === 1 ? 'uses' : 'use'} this policy. Assign them another policy first.`);
  await prisma.leavePolicy.delete({ where: { id } });
}

/* ---------------- Holidays ---------------- */

export async function listHolidays(companyId: string, year?: number): Promise<HolidayDTO[]> {
  const where = { companyId, ...(year ? { date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } } : {}) };
  const rows = await prisma.holiday.findMany({ where, orderBy: [{ date: 'asc' }, { name: 'asc' }], include: { _count: { select: { plans: true } } } });
  return rows.map((h) => ({ id: h.id, name: h.name, date: h.date.toISOString().slice(0, 10), optional: h.optional, planCount: h._count.plans }));
}

export async function saveHoliday(companyId: string, input: Required<HolidayInput>, id?: string) {
  const date = new Date(`${input.date}T00:00:00Z`);
  const clash = await prisma.holiday.findFirst({ where: { companyId, date, name: { equals: input.name, mode: 'insensitive' }, NOT: id ? { id } : undefined } });
  if (clash) throw new AppError(409, 'CONFLICT', 'This holiday already exists on that date.', { name: 'This holiday already exists on that date.' });
  const data = { name: input.name, date, optional: input.optional };
  if (id) {
    if (!(await prisma.holiday.findFirst({ where: { id, companyId } }))) throw notFound('Holiday not found.');
    return prisma.holiday.update({ where: { id }, data });
  }
  return prisma.holiday.create({ data: { companyId, ...data } });
}

export async function deleteHoliday(companyId: string, id: string) {
  // Removing a holiday also removes it from every plan (join rows cascade).
  const n = await prisma.holiday.deleteMany({ where: { id, companyId } });
  if (n.count === 0) throw notFound('Holiday not found.');
}

/* ---------------- Holiday plans ---------------- */

export async function listHolidayPlans(companyId: string): Promise<HolidayPlanDTO[]> {
  const rows = await prisma.holidayPlan.findMany({
    where: { companyId },
    orderBy: { name: 'asc' },
    include: { holidays: { select: { holidayId: true } }, _count: { select: { employees: { where: { deletedAt: null } } } } },
  });
  return rows.map((p) => ({ id: p.id, name: p.name, holidayIds: p.holidays.map((h) => h.holidayId), holidayCount: p.holidays.length, employeeCount: p._count.employees }));
}

export async function saveHolidayPlan(companyId: string, input: HolidayPlanInput, id?: string) {
  if (await prisma.holidayPlan.findFirst({ where: { companyId, name: { equals: input.name, mode: 'insensitive' }, NOT: id ? { id } : undefined } })) throw nameTaken('A holiday plan');
  const ids = [...new Set(input.holidayIds)];
  const found = await prisma.holiday.count({ where: { companyId, id: { in: ids } } });
  if (found !== ids.length) throw new AppError(400, 'VALIDATION_ERROR', 'A selected holiday was not found.', { holidayIds: 'A selected holiday was not found.' });
  if (id && !(await prisma.holidayPlan.findFirst({ where: { id, companyId } }))) throw notFound('Holiday plan not found.');
  return prisma.$transaction(async (tx) => {
    const plan = id ? await tx.holidayPlan.update({ where: { id }, data: { name: input.name } }) : await tx.holidayPlan.create({ data: { companyId, name: input.name } });
    await tx.holidayPlanHoliday.deleteMany({ where: { planId: plan.id } });
    if (ids.length) await tx.holidayPlanHoliday.createMany({ data: ids.map((holidayId) => ({ planId: plan.id, holidayId })) });
    return plan;
  });
}

export async function deleteHolidayPlan(companyId: string, id: string) {
  const p = (await listHolidayPlans(companyId)).find((x) => x.id === id);
  if (!p) throw notFound('Holiday plan not found.');
  if (p.employeeCount > 0) throw conflict(`${plural(p.employeeCount, 'employee')} ${p.employeeCount === 1 ? 'uses' : 'use'} this plan. Assign them another plan first.`);
  await prisma.holidayPlan.delete({ where: { id } });
}
