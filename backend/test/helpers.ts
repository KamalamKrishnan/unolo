import request from 'supertest';
import { hashPassword } from '../src/utils/crypto.js';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_SCOPE, MODULES, ROLE_LABELS, type BuiltInRole } from '@fieldops/shared';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db.js';

export const app = createApp();
export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'Test-pass-1234';

export async function resetDb() {
  await prisma.$executeRawUnsafe('TRUNCATE "SsoDomain", "CompanySsoConfig", "AnnouncementDismissal", "Announcement", "PjpEntry", "PjpRequest", "RouteStop", "Route", "StoredFile", "CommunicationLog", "CommunicationRule", "IntegrationLog", "Webhook", "ClientTemplateMapping", "ClientTemplate", "TeamAttendanceSettings", "TeamLocationSettings", "TeamOdometerSettings", "Target", "UserNotification", "ReportRun", "ReportSchedule", "CustomReport", "ReportFolder", "ExpenseAction", "ExpenseAttachment", "ExpenseClaim", "ExpenseSettings", "OrderPayment", "OrderItem", "Order", "Product", "OrderSequence", "TeamOrderSettings", "ReceiptTemplate", "Client", "Site", "Geofence", "Task", "Notification", "DeviceReport", "LocationPing", "LeaveRequest", "CompOffRequest", "LeaveAdjustment", "RegularisationRequest", "AttendanceOverride", "PunchEvent", "RosterEntry", "EmployeeWeeklyShift", "Shift", "AuditLog", "PasswordResetToken", "RefreshToken", "Employee", "Team", "Designation", "User", "Role", "CustomField", "SiteType", "ExpenseCategory", "LeavePolicyRule", "LeavePolicy", "LeaveType", "HolidayPlanHoliday", "HolidayPlan", "Holiday", "TaskTemplate", "ApiKey", "Company" CASCADE');
}

let hash: string | undefined;
export async function createUser(opts: { email?: string; role?: BuiltInRole; active?: boolean; modules?: string[] } = {}) {
  hash ??= await hashPassword(PASSWORD);
  const company = await prisma.company.create({ data: { name: 'Test Co', enabledModules: opts.modules ?? [...MODULES] } });
  const roleKey = opts.role ?? 'ADMIN';
  const role = await prisma.role.create({
    data: { companyId: company.id, key: roleKey, name: ROLE_LABELS[roleKey], permissions: DEFAULT_ROLE_PERMISSIONS[roleKey], scope: DEFAULT_ROLE_SCOPE[roleKey] },
  });
  const email = opts.email ?? `user${Math.random().toString(36).slice(2, 8)}@example.com`;
  const user = await prisma.user.create({
    data: { companyId: company.id, roleId: role.id, email, emailNormalized: email.toLowerCase(), name: 'Test User', passwordHash: hash, active: opts.active ?? true },
  });
  return { company, role, user, email };
}

/** Supertest agent that keeps cookies and sends a browser-like Origin. */
export function browser() {
  const agent = request.agent(app);
  return {
    agent,
    post: (url: string, body?: object) => {
      const r = agent.post(url).set('Origin', ORIGIN);
      return body === undefined ? r : r.send(body);
    },
    get: (url: string) => agent.get(url),
    put: (url: string, body: object) => agent.put(url).set('Origin', ORIGIN).send(body),
    patch: (url: string, body: object) => agent.patch(url).set('Origin', ORIGIN).send(body),
    del: (url: string) => agent.delete(url).set('Origin', ORIGIN),
  };
}

export async function loginAs(email: string, password = PASSWORD) {
  const b = browser();
  const res = await b.post('/api/v1/auth/login', { email, password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return b;
}

export const cookieValue = (setCookie: string[] | string | undefined, name: string) => {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const c = list.find((x) => x.startsWith(name + '='));
  return c ? c.split(';')[0]!.slice(name.length + 1) : undefined;
};
