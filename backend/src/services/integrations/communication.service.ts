/**
 * Settings → Communication Rules: "when <event> happens for an employee of <teams>, email <recipient>".
 * Email is the only channel. There is no mail provider: with MAIL_TRANSPORT=log (development) the
 * message is written to the server log and recorded as "logged"; otherwise it is recorded as "skipped".
 * Nothing is reported as sent.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import {
  APP_EVENT_LABELS,
  type AppEvent,
  type CommunicationChannel,
  type CommunicationLogDTO,
  type CommunicationRecipient,
  type CommunicationRuleDTO,
  type CommunicationRuleInputParsed,
  type CommunicationSettingsDTO,
  type CommunicationStatus,
  type Paginated,
} from '@fieldops/shared';
import { env } from '../../config/env.js';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, notFound } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';

export const MAX_COMMUNICATION_RULES = 100;
export const emailTransport = (): 'log' | 'none' => (env.MAIL_TRANSPORT === 'log' ? 'log' : 'none');

type RuleRow = Prisma.CommunicationRuleGetPayload<object>;

async function teamsAndCreators(rows: RuleRow[]) {
  const teamIds = [...new Set(rows.flatMap((r) => r.teamIds))];
  const userIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
  const [teams, users] = await Promise.all([
    teamIds.length ? prisma.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } }) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
  ]);
  return { teams: new Map(teams.map((t) => [t.id, t.name])), users: new Map(users.map((u) => [u.id, u.name])) };
}

function ruleDTO(r: RuleRow, m: Awaited<ReturnType<typeof teamsAndCreators>>): CommunicationRuleDTO {
  return {
    id: r.id,
    recipient: r.recipient as CommunicationRecipient,
    contact: r.contact,
    event: r.event as AppEvent,
    channel: r.channel as CommunicationChannel,
    teams: r.teamIds.filter((id) => m.teams.has(id)).map((id) => ({ id, name: m.teams.get(id)! })),
    active: r.active,
    createdBy: r.createdById ? (m.users.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function communicationSettings(companyId: string): Promise<CommunicationSettingsDTO> {
  const rows = await prisma.communicationRule.findMany({ where: { companyId, deletedAt: null }, orderBy: { createdAt: 'asc' } });
  const m = await teamsAndCreators(rows);
  return { rules: rows.map((r) => ruleDTO(r, m)), emailTransport: emailTransport() };
}

async function checkTeams(companyId: string, teamIds: string[]) {
  const ids = [...new Set(teamIds)];
  if (ids.length && (await prisma.team.count({ where: { companyId, id: { in: ids } } })) !== ids.length) throw badRequest('Choose teams from the list.', { teamIds: 'Choose teams from the list' });
  return ids;
}

export async function createRule(auth: AuthContext, input: CommunicationRuleInputParsed): Promise<CommunicationRuleDTO> {
  if ((await prisma.communicationRule.count({ where: { companyId: auth.companyId, deletedAt: null } })) >= MAX_COMMUNICATION_RULES)
    throw badRequest(`A workspace can have at most ${MAX_COMMUNICATION_RULES} communication rules.`);
  const teamIds = await checkTeams(auth.companyId, input.teamIds);
  const r = await prisma.communicationRule.create({
    data: { companyId: auth.companyId, recipient: input.recipient, contact: input.contact, event: input.event, channel: input.channel, teamIds, active: input.active, createdById: auth.apiKeyId ? null : auth.userId },
  });
  return ruleDTO(r, await teamsAndCreators([r]));
}

async function findRule(companyId: string, id: string) {
  const r = await prisma.communicationRule.findFirst({ where: { id, companyId, deletedAt: null } });
  if (!r) throw notFound('Rule not found.');
  return r;
}

export async function updateRule(auth: AuthContext, id: string, input: CommunicationRuleInputParsed): Promise<CommunicationRuleDTO> {
  await findRule(auth.companyId, id);
  const teamIds = await checkTeams(auth.companyId, input.teamIds);
  const r = await prisma.communicationRule.update({ where: { id }, data: { recipient: input.recipient, contact: input.contact, event: input.event, channel: input.channel, teamIds, active: input.active } });
  return ruleDTO(r, await teamsAndCreators([r]));
}

export async function deleteRule(auth: AuthContext, id: string) {
  await findRule(auth.companyId, id);
  await prisma.communicationRule.update({ where: { id }, data: { deletedAt: new Date(), active: false } });
  return { id };
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

export interface CommunicationSubject {
  employeeId: string;
  name: string;
  summary: string;
}

/** Runs the matching rules for one event and records what happened to each message. */
export async function dispatchCommunication(companyId: string, event: AppEvent, s: CommunicationSubject) {
  const emp = await prisma.employee.findUnique({ where: { id: s.employeeId }, select: { teamId: true, email: true, reportingManager: { select: { email: true, active: true } } } });
  if (!emp) return 0;
  const rules = await prisma.communicationRule.findMany({
    where: { companyId, event, active: true, deletedAt: null, OR: [{ teamIds: { isEmpty: true } }, ...(emp.teamId ? [{ teamIds: { has: emp.teamId } }] : [])] },
  });
  const subject = `${APP_EVENT_LABELS[event]}: ${s.name}`.slice(0, 200);
  for (const r of rules) {
    const to = r.recipient === 'employee' ? emp.email : r.recipient === 'reporting_manager' ? (emp.reportingManager?.active ? emp.reportingManager.email : null) : r.contact;
    let status: CommunicationStatus = 'skipped';
    let detail: string | null = null;
    if (r.channel !== 'email') detail = 'This channel is not configured.';
    else if (!to) detail = r.recipient === 'reporting_manager' ? 'The employee has no active reporting manager.' : 'No email address for the recipient.';
    else if (emailTransport() !== 'log') detail = 'Email delivery is not configured on this server.';
    else {
      status = 'logged';
      detail = 'Written to the server mail log (development transport).';
      logger.info({ to, subject, body: s.summary }, 'communication rule email (MAIL_TRANSPORT=log)');
    }
    await prisma.communicationLog.create({ data: { companyId, ruleId: r.id, event, channel: r.channel, to: to?.slice(0, 80) ?? null, subject, status, detail } });
  }
  return rules.length;
}

export async function listCommunicationLogs(companyId: string, q: { page: number; pageSize: number; search: string }): Promise<Paginated<CommunicationLogDTO>> {
  const where: Prisma.CommunicationLogWhereInput = {
    companyId,
    ...(q.search ? { OR: [{ to: { contains: q.search, mode: 'insensitive' } }, { subject: { contains: q.search, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.communicationLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: q.page * q.pageSize, take: q.pageSize }),
    prisma.communicationLog.count({ where }),
  ]);
  return {
    data: rows.map((l) => ({
      id: l.id,
      ruleId: l.ruleId,
      event: l.event as AppEvent,
      channel: l.channel as CommunicationChannel,
      to: l.to,
      subject: l.subject,
      status: l.status as CommunicationStatus,
      detail: l.detail,
      createdAt: l.createdAt.toISOString(),
    })),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}
