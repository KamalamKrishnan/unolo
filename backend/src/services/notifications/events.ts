/**
 * Notification events raised by the modules after their change is saved. Each loads what it needs, picks the
 * recipients (who a request waits for, or the person it is about) and calls `deliver`, which never throws.
 */
import { DEVICE_ISSUES, EXPENSE_STATUS_LABELS, LEAVE_SESSION_LABELS, type DeviceIssue, type ExpenseStatus, type LeaveSession } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { keyOfDbDate } from '../../utils/dates.js';
import { logger } from '../../utils/logger.js';
import { haversineM } from '../dashboard/geo.js';
import { allScopeWith, coveringWith, deliver, waitingFor, type Subject } from './notifications.service.js';
import { publish } from '../integrations/bus.js';

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

const dayLabel = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const span = (from: string, to: string) => (from === to ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`);
const daysText = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const fullName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();

async function money(companyId: string, amount: string) {
  const c = await prisma.company.findUnique({ where: { id: companyId }, select: { currency: true } });
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: c?.currency ?? 'INR', minimumFractionDigits: 2 }).format(Number(amount));
  } catch {
    return amount;
  }
}

/** A list link that shows the employee's requests in the given status (search matches the employee ID or name). */
function listLink(path: string, status: string, e: { internalId: string | null; firstName: string; lastName: string }) {
  const sp = new URLSearchParams();
  if (status !== 'pending') sp.set('status', status);
  sp.set('q', e.internalId ?? fullName(e));
  return `${path}?${sp.toString()}`;
}

const subjectSelect = { id: true, userId: true, reportingManagerId: true, firstName: true, lastName: true, internalId: true } as const;

async function userName(id: string | null | undefined) {
  if (!id) return null;
  return (await prisma.user.findUnique({ where: { id }, select: { name: true } }))?.name ?? null;
}

/** The people a decision is for: the employee's own login and whoever submitted it for them. */
const requesters = (e: Subject, submittedById: string | null) => [e.userId, submittedById];

/** Events must never fail the request that raised them. */
async function safely(what: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    logger.error({ err, what }, 'notification event failed');
  }
}

/* ------------------------------------------------------------------ */
/* Leaves and comp off                                                 */
/* ------------------------------------------------------------------ */

type LeaveKind = 'leave' | 'compoff';

async function loadLeave(kind: LeaveKind, id: string) {
  const employee = { select: { ...subjectSelect, leavePolicy: { select: { approvalFlow: true } } } };
  if (kind === 'leave') {
    const r = await prisma.leaveRequest.findUnique({ where: { id }, include: { employee, leaveType: { select: { name: true } } } });
    if (!r) return null;
    return {
      ...r,
      what: `${r.leaveType.name} · ${daysText(Number(r.days))} · ${span(keyOfDbDate(r.fromDate), keyOfDbDate(r.toDate))}${r.session === 'full' ? '' : ` (${LEAVE_SESSION_LABELS[r.session as LeaveSession]})`}`,
      noun: 'Leave request',
      path: '/leaves/requests',
    };
  }
  const r = await prisma.compOffRequest.findUnique({ where: { id }, include: { employee, leaveType: { select: { name: true } } } });
  if (!r) return null;
  return { ...r, what: `${daysText(Number(r.days))} for working on ${dayLabel(keyOfDbDate(r.workedDate))}`, noun: 'Comp off request', path: '/leaves/comp-off' };
}

/** A new leave or comp-off request: whoever it waits for. */
export const leaveSubmitted = (kind: LeaveKind, id: string, actorId: string | null) =>
  safely(`${kind}.submitted`, async () => {
    const r = await loadLeave(kind, id);
    if (!r || r.status !== 'pending') return;
    if (kind === 'leave') await publish({ companyId: r.companyId, event: 'leave.submitted', entity: { name: 'leave', id: r.id }, employee: r.employee, summary: r.what });
    const flow = r.employee.leavePolicy?.approvalFlow ?? 'manager';
    const to = await waitingFor(r.companyId, 'leaves:approve', r.employee, flow !== 'admin');
    await deliver(r.companyId, to, {
      category: 'leaves',
      type: `${kind}.submitted`,
      title: `${r.noun} from ${fullName(r.employee)}`,
      body: `${r.what}. Waiting for your approval.`,
      link: listLink(r.path, 'pending', r.employee),
      entityId: r.id,
      actorId,
      dedupeKey: `${kind}:${r.id}:submitted`,
    });
  });

/** A decision: forwarded to an admin (two-step flow), or approved / rejected (the employee and submitter). */
export const leaveDecided = (kind: LeaveKind, id: string, actorId: string | null) =>
  safely(`${kind}.decided`, async () => {
    const r = await loadLeave(kind, id);
    if (!r) return;
    const by = (await userName(actorId)) ?? 'An approver';
    if (r.status === 'pending' && r.stage === 2) {
      await deliver(r.companyId, await allScopeWith(r.companyId, 'leaves:approve', r.employee), {
        category: 'leaves',
        type: `${kind}.forwarded`,
        title: `${r.noun} from ${fullName(r.employee)}`,
        body: `${r.what}. Approved by ${by}; waiting for an admin.`,
        link: listLink(r.path, 'pending', r.employee),
        entityId: r.id,
        actorId,
        dedupeKey: `${kind}:${r.id}:forwarded`,
      });
      return;
    }
    if (r.status !== 'approved' && r.status !== 'rejected') return;
    if (kind === 'leave') await publish({ companyId: r.companyId, event: `leave.${r.status}`, entity: { name: 'leave', id: r.id }, employee: r.employee, summary: r.what });
    await deliver(r.companyId, requesters(r.employee, r.submittedById), {
      category: 'leaves',
      type: `${kind}.${r.status}`,
      title: `${r.noun} ${r.status}`,
      body: `${fullName(r.employee)}: ${r.what}. ${r.status === 'approved' ? 'Approved' : 'Rejected'} by ${by}.${r.remarks ? ` Remarks: ${r.remarks}` : ''}`,
      link: listLink(r.path, r.status, r.employee),
      entityId: r.id,
      actorId,
      dedupeKey: `${kind}:${r.id}:${r.status}`,
    });
  });

/* ------------------------------------------------------------------ */
/* Attendance regularisation                                           */
/* ------------------------------------------------------------------ */

async function loadRegularisation(id: string) {
  const r = await prisma.regularisationRequest.findUnique({ where: { id }, include: { employee: { select: subjectSelect } } });
  if (!r) return null;
  return { ...r, what: `${dayLabel(keyOfDbDate(r.date))}, ${r.inTime}–${r.outTime}` };
}

export const regularisationSubmitted = (id: string, actorId: string | null) =>
  safely('regularisation.submitted', async () => {
    const r = await loadRegularisation(id);
    if (!r || r.status !== 'pending') return;
    await publish({ companyId: r.companyId, event: 'regularisation.submitted', entity: { name: 'regularisation', id: r.id }, employee: r.employee, summary: r.what });
    await deliver(r.companyId, await waitingFor(r.companyId, 'attendance:approve', r.employee, true), {
      category: 'attendance',
      type: 'regularisation.submitted',
      title: `Regularisation request from ${fullName(r.employee)}`,
      body: `${r.what}. ${r.reason} Waiting for your approval.`,
      link: listLink('/attendance/regularisation', 'pending', r.employee),
      entityId: r.id,
      actorId,
      dedupeKey: `regularisation:${r.id}:submitted`,
    });
  });

export const regularisationDecided = (id: string, actorId: string | null) =>
  safely('regularisation.decided', async () => {
    const r = await loadRegularisation(id);
    if (!r || (r.status !== 'approved' && r.status !== 'rejected')) return;
    await publish({ companyId: r.companyId, event: `regularisation.${r.status}`, entity: { name: 'regularisation', id: r.id }, employee: r.employee, summary: r.what });
    const by = (await userName(actorId)) ?? 'An approver';
    await deliver(r.companyId, requesters(r.employee, r.submittedById), {
      category: 'attendance',
      type: `regularisation.${r.status}`,
      title: `Regularisation ${r.status}`,
      body: `${fullName(r.employee)}: ${r.what}. ${r.status === 'approved' ? 'Approved' : 'Rejected'} by ${by}.${r.rejectReason ? ` Reason: ${r.rejectReason}` : ''}`,
      link: listLink('/attendance/regularisation', r.status, r.employee),
      entityId: r.id,
      actorId,
      dedupeKey: `regularisation:${r.id}:${r.status}`,
    });
  });

/* ------------------------------------------------------------------ */
/* Expenses                                                            */
/* ------------------------------------------------------------------ */

async function loadClaim(id: string) {
  return prisma.expenseClaim.findUnique({ where: { id }, include: { employee: { select: subjectSelect }, category: { select: { name: true } } } });
}

const claimLink = (id: string) => `/expenses/requests?open=${id}`;

/** A new claim, or one a manager approved: whoever it waits for now. */
async function claimWaiting(id: string, actorId: string | null, step: 'submitted' | 'forwarded') {
  const r = await loadClaim(id);
  if (!r || r.status !== 'pending') return;
  const to = r.pendingWithId ? [r.pendingWithId] : await allScopeWith(r.companyId, 'expenses:approve', r.employee);
  const amount = await money(r.companyId, String(step === 'forwarded' ? (r.lastApproved ?? r.claimed) : r.claimed));
  const by = step === 'forwarded' ? ((await userName(actorId)) ?? 'A manager') : null;
  if (step === 'submitted')
    await publish({ companyId: r.companyId, event: 'expense.submitted', entity: { name: 'expense', id: r.id }, employee: r.employee, summary: `${r.category.name} · ${amount} · ${dayLabel(keyOfDbDate(r.expenseDate))}`, data: { amount: String(r.claimed), category: r.category.name } });
  await deliver(r.companyId, to, {
    category: 'expense',
    type: `expense.${step}`,
    title: `Expense claim from ${fullName(r.employee)}`,
    body: `${r.category.name} · ${amount} · ${dayLabel(keyOfDbDate(r.expenseDate))}. ${by ? `Approved by ${by}; waiting for an admin.` : 'Waiting for your approval.'}`,
    link: claimLink(r.id),
    entityId: r.id,
    actorId,
    dedupeKey: `expense:${r.id}:${step}`,
  });
}

export const expenseSubmitted = (id: string, actorId: string | null) => safely('expense.submitted', () => claimWaiting(id, actorId, 'submitted'));

/** After a decision: forwarded to an admin, or approved / rejected for the employee. */
export const expenseDecided = (id: string, actorId: string | null) =>
  safely('expense.decided', async () => {
    const r = await loadClaim(id);
    if (!r) return;
    if (r.status === 'pending') return claimWaiting(id, actorId, 'forwarded');
    if (r.status !== 'approved' && r.status !== 'rejected') return;
    const by = (await userName(actorId)) ?? 'An approver';
    const amount = await money(r.companyId, String(r.status === 'approved' ? r.approved : r.claimed));
    await publish({ companyId: r.companyId, event: `expense.${r.status}`, entity: { name: 'expense', id: r.id }, employee: r.employee, summary: `${r.category.name} · ${amount} · ${dayLabel(keyOfDbDate(r.expenseDate))}`, data: { amount: String(r.status === 'approved' ? r.approved : r.claimed), category: r.category.name } });
    await deliver(r.companyId, [r.employee.userId], {
      category: 'expense',
      type: `expense.${r.status}`,
      title: `Expense claim ${EXPENSE_STATUS_LABELS[r.status as ExpenseStatus].toLowerCase()}`,
      body: `${r.category.name} · ${amount} · ${dayLabel(keyOfDbDate(r.expenseDate))}. ${r.status === 'approved' ? 'Approved' : 'Rejected'} by ${by}.${r.comment ? ` ${r.comment}` : ''}`,
      link: claimLink(r.id),
      entityId: r.id,
      actorId,
      dedupeKey: `expense:${r.id}:${r.status}`,
    });
  });

export const expensePaid = (id: string, actorId: string | null) =>
  safely('expense.paid', async () => {
    const r = await loadClaim(id);
    if (!r || r.status !== 'paid') return;
    const amount = await money(r.companyId, String(r.approved));
    await publish({ companyId: r.companyId, event: 'expense.paid', entity: { name: 'expense', id: r.id }, employee: r.employee, summary: `${r.category.name} · ${amount} paid on ${dayLabel(keyOfDbDate(r.paidOn!))}`, data: { amount: String(r.approved), category: r.category.name, paidOn: keyOfDbDate(r.paidOn!) } });
    await deliver(r.companyId, [r.employee.userId], {
      category: 'expense',
      type: 'expense.paid',
      title: 'Expense claim paid',
      body: `${r.category.name} · ${amount} paid on ${dayLabel(keyOfDbDate(r.paidOn!))}${r.paidReference ? ` (reference ${r.paidReference})` : ''}.`,
      link: claimLink(r.id),
      entityId: r.id,
      actorId,
      dedupeKey: `expense:${r.id}:paid`,
    });
  });

/* ------------------------------------------------------------------ */
/* Orders                                                              */
/* ------------------------------------------------------------------ */

async function loadOrder(id: string) {
  return prisma.order.findUnique({ where: { id }, include: { employee: { select: subjectSelect }, client: { select: { name: true } } } });
}
const orderLink = (id: string) => `/orders/list?open=${id}`;

/** A new pending order: approvers who can see it (all-scope, or the reporting manager). */
export const orderPlaced = (id: string, actorId: string | null) =>
  safely('order.placed', async () => {
    const r = await loadOrder(id);
    if (!r || r.status !== 'pending') return;
    await publish({ companyId: r.companyId, event: 'order.placed', entity: { name: 'order', id: r.id }, employee: r.employee, summary: `${r.invoiceNumber} · ${r.client.name} · ${await money(r.companyId, String(r.total))}`, data: { invoiceNumber: r.invoiceNumber, client: r.client.name, total: String(r.total) } });
    await deliver(r.companyId, await coveringWith(r.companyId, 'orders:approve', r.employee), {
      category: 'orders',
      type: 'order.placed',
      title: `New order from ${fullName(r.employee)}`,
      body: `${r.invoiceNumber} · ${r.client.name} · ${await money(r.companyId, String(r.total))}. Waiting for approval.`,
      link: orderLink(r.id),
      entityId: r.id,
      actorId,
      dedupeKey: `order:${r.id}:placed`,
    });
  });

/** Approved, rejected, or cancelled by someone else: the employee who placed it. */
export const orderDecided = (id: string, actorId: string | null) =>
  safely('order.decided', async () => {
    const r = await loadOrder(id);
    if (!r || !['approved', 'rejected', 'cancelled'].includes(r.status)) return;
    await publish({ companyId: r.companyId, event: `order.${r.status as 'approved' | 'rejected' | 'cancelled'}`, entity: { name: 'order', id: r.id }, employee: r.employee, summary: `${r.invoiceNumber} · ${r.client.name} · ${await money(r.companyId, String(r.total))}`, data: { invoiceNumber: r.invoiceNumber, client: r.client.name, total: String(r.total) } });
    const by = (await userName(actorId)) ?? 'An approver';
    await deliver(r.companyId, [r.employee.userId], {
      category: 'orders',
      type: `order.${r.status}`,
      title: `Order ${r.status}`,
      body: `${r.invoiceNumber} · ${r.client.name} · ${await money(r.companyId, String(r.total))}. ${r.status[0]!.toUpperCase()}${r.status.slice(1)} by ${by}.${r.remarks ? ` Remarks: ${r.remarks}` : ''}`,
      link: orderLink(r.id),
      entityId: r.id,
      actorId,
      dedupeKey: `order:${r.id}:${r.status}`,
    });
  });

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */

/** Tasks assigned to an employee by someone else: that employee. Team tasks notify nobody (Inferred). */
export const tasksAssigned = (ids: string[], actorId: string | null) =>
  safely('task.assigned', async () => {
    if (!ids.length) return;
    const rows = await prisma.task.findMany({
      where: { id: { in: ids }, assigneeType: 'employee', deletedAt: null, status: 'not_started' },
      include: { employee: { select: { id: true, userId: true, firstName: true, lastName: true, internalId: true } }, template: { select: { name: true } } },
    });
    for (const t of rows) {
      if (!t.employee) continue;
      const when = t.scheduledStart.toISOString();
      await publish({ companyId: t.companyId, event: 'task.assigned', entity: { name: 'task', id: t.id }, employee: t.employee, summary: `${t.template?.name ?? 'Task'}${t.internalId ? ` ${t.internalId}` : ''} at ${t.address}`, data: { scheduledStart: when } });
      await deliver(t.companyId, [t.employee.userId], {
        category: 'tasks',
        type: 'task.assigned',
        title: 'New task assigned to you',
        body: `${t.template?.name ?? 'Task'}${t.internalId ? ` ${t.internalId}` : ''} at ${t.address}. Starts ${dayLabel(when.slice(0, 10))}.`,
        link: `/tasks/management?open=${t.id}`,
        entityId: t.id,
        actorId,
        // A reassignment back and forth or a new schedule is a new event.
        dedupeKey: `task:${t.id}:assigned:${t.employeeId}:${when}`,
      });
    }
  });

/* ------------------------------------------------------------------ */
/* GPS and geofences                                                   */
/* ------------------------------------------------------------------ */

const timelineLink = (employeeId: string, date: string) => `/dashboard/timeline?employeeId=${employeeId}&date=${date}`;

/** Location problems newly reported for an employee-day: the people who track them. */
export const locationIssues = (employeeId: string, date: string, issues: string[]) =>
  safely('gps.issue', async () => {
    const located = issues.filter((i) => DEVICE_ISSUES[i as DeviceIssue]?.kind === 'location') as DeviceIssue[];
    if (!located.length) return;
    const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { ...subjectSelect, companyId: true } });
    if (!e) return;
    const to = await coveringWith(e.companyId, 'dashboard:view', e);
    for (const issue of located) {
      await deliver(e.companyId, to, {
        category: 'gps',
        type: `gps.${issue}`,
        title: DEVICE_ISSUES[issue].label,
        body: `${fullName(e)}'s phone reported this on ${dayLabel(date)}. Location tracking may be incomplete.`,
        link: timelineLink(e.id, date),
        entityId: e.id,
        dedupeKey: `gps:${e.id}:${date}:${issue}`,
      });
    }
  });

/**
 * Arrivals at and departures from "In-Out Notification" geofences, from GPS samples just uploaded. The state
 * before the batch comes from the last stored sample before it (outside when there is none).
 */
export const geofenceCrossings = (companyId: string, employeeId: string, tz: string, samples: { recordedAt: Date; lat: number; lng: number; gpsOn: boolean }[]) =>
  safely('geofence.crossing', async () => {
    const fences = await prisma.geofence.findMany({ where: { companyId, purpose: 'notification', deletedAt: null }, select: { id: true, name: true, lat: true, lng: true, radius: true }, take: 500 });
    const batch = samples.filter((s) => s.gpsOn).sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
    if (!fences.length || !batch.length) return;
    const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: subjectSelect });
    if (!e) return;
    const prev = await prisma.locationPing.findFirst({ where: { employeeId, gpsOn: true, recordedAt: { lt: batch[0]!.recordedAt } }, orderBy: { recordedAt: 'desc' }, select: { lat: true, lng: true } });
    const inside = (f: (typeof fences)[number], p: { lat: number; lng: number }) => haversineM(f, p) <= f.radius;
    let to: string[] | null = null;
    for (const f of fences) {
      let state = prev ? inside(f, prev) : false;
      for (const s of batch) {
        const now = inside(f, s);
        if (now === state) continue;
        state = now;
        to ??= await coveringWith(companyId, 'dashboard:view', e);
        const date = s.recordedAt.toLocaleDateString('en-CA', { timeZone: tz });
        const time = s.recordedAt.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
        await deliver(companyId, to, {
          category: 'geofence',
          type: now ? 'geofence.entered' : 'geofence.exited',
          title: `${fullName(e)} ${now ? 'entered' : 'left'} ${f.name}`,
          body: `${now ? 'Arrived' : 'Left'} at ${time} on ${dayLabel(date)}.`,
          link: timelineLink(e.id, date),
          entityId: f.id,
          dedupeKey: `geofence:${f.id}:${e.id}:${now ? 'in' : 'out'}:${s.recordedAt.toISOString()}`,
        });
      }
    }
  });
