import {
  DEFAULT_ORDER_SETTINGS,
  DEFAULT_RECEIPT_TERMS,
  DEFAULT_RECEIPT_TITLE,
  type OrderSettingsCopyInput,
  type OrderSettingsInput,
  type ReceiptTemplateDTO,
  type TeamOrderSettingsDTO,
} from '@fieldops/shared';
import type { z } from 'zod';
import type { receiptTemplateSchema } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, notFound } from '../../utils/errors.js';
import { logoUrlFor } from '../settings/account.service.js';

/* ------------------------------------------------------------------ */
/* Settings → Orders (per team)                                        */
/* ------------------------------------------------------------------ */

const pick = (s: OrderSettingsInput): OrderSettingsInput => ({ collectionEnabled: s.collectionEnabled, discountAllowed: s.discountAllowed, onlyFromTasks: s.onlyFromTasks });

export async function listTeamSettings(companyId: string): Promise<TeamOrderSettingsDTO[]> {
  const teams = await prisma.team.findMany({ where: { companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true, orderSettings: true } });
  return teams.map((t) => ({ team: { id: t.id, name: t.name }, saved: !!t.orderSettings, ...pick(t.orderSettings ?? DEFAULT_ORDER_SETTINGS) }));
}

async function teamInCompany(companyId: string, teamId: string) {
  const t = await prisma.team.findFirst({ where: { id: teamId, companyId }, select: { id: true, name: true } });
  if (!t) throw notFound('Team not found.');
  return t;
}

export async function saveTeamSettings(auth: AuthContext, teamId: string, input: OrderSettingsInput): Promise<TeamOrderSettingsDTO> {
  const team = await teamInCompany(auth.companyId, teamId);
  const row = await prisma.teamOrderSettings.upsert({
    where: { teamId },
    create: { teamId, companyId: auth.companyId, ...pick(input), updatedById: auth.userId },
    update: { ...pick(input), updatedById: auth.userId },
  });
  return { team, saved: true, ...pick(row) };
}

/** Copies one team's settings (saved or default) to other teams. */
export async function copyTeamSettings(auth: AuthContext, input: OrderSettingsCopyInput) {
  await teamInCompany(auth.companyId, input.fromTeamId);
  const targets = [...new Set(input.toTeamIds.filter((id) => id !== input.fromTeamId))];
  if (!targets.length) throw badRequest('Choose teams other than the one being copied.', { toTeamIds: 'Choose other teams' });
  const found = await prisma.team.count({ where: { companyId: auth.companyId, id: { in: targets } } });
  if (found !== targets.length) throw notFound('Team not found.');
  const from = pick((await prisma.teamOrderSettings.findUnique({ where: { teamId: input.fromTeamId } })) ?? DEFAULT_ORDER_SETTINGS);
  await prisma.$transaction(
    targets.map((teamId) => prisma.teamOrderSettings.upsert({ where: { teamId }, create: { teamId, companyId: auth.companyId, ...from, updatedById: auth.userId }, update: { ...from, updatedById: auth.userId } })),
  );
  return { copied: targets.length };
}

/** The settings that apply to an employee's orders: their team's, or the defaults without a team. */
export async function settingsForTeam(teamId: string | null): Promise<OrderSettingsInput> {
  if (!teamId) return DEFAULT_ORDER_SETTINGS;
  return pick((await prisma.teamOrderSettings.findUnique({ where: { teamId } })) ?? DEFAULT_ORDER_SETTINGS);
}

/* ------------------------------------------------------------------ */
/* Receipt template                                                    */
/* ------------------------------------------------------------------ */

export async function getReceiptTemplate(companyId: string): Promise<ReceiptTemplateDTO> {
  const [company, row] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true, logoUpdatedAt: true } }),
    prisma.receiptTemplate.findUnique({ where: { companyId } }),
  ]);
  if (!company) throw notFound();
  const logoUrl = logoUrlFor(company);
  if (!row) return { title: DEFAULT_RECEIPT_TITLE, companyName: company.name, address: null, terms: DEFAULT_RECEIPT_TERMS, isDefault: true, logoUrl };
  return { title: row.title, companyName: row.companyName, address: row.address, terms: row.terms, isDefault: false, logoUrl };
}

export async function saveReceiptTemplate(auth: AuthContext, input: z.output<typeof receiptTemplateSchema>) {
  const data = { title: input.title, companyName: input.companyName, address: input.address, terms: input.terms, updatedById: auth.userId };
  await prisma.receiptTemplate.upsert({ where: { companyId: auth.companyId }, create: { companyId: auth.companyId, ...data }, update: data });
  return getReceiptTemplate(auth.companyId);
}

export async function resetReceiptTemplate(auth: AuthContext) {
  await prisma.receiptTemplate.deleteMany({ where: { companyId: auth.companyId } });
  return getReceiptTemplate(auth.companyId);
}
