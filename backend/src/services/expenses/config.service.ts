import { DEFAULT_EXPENSE_SETTINGS, type ExpenseSettingsDTO } from '@fieldops/shared';
import { prisma } from '../../db.js';

/** Settings → Expense → Additional Settings. Companies without a saved row use the defaults. */

const pick = (s: ExpenseSettingsDTO): ExpenseSettingsDTO => ({
  managerApproval: s.managerApproval,
  pendingOverdueDays: s.pendingOverdueDays,
  approvedOverdueDays: s.approvedOverdueDays,
  submissionWindowDays: s.submissionWindowDays,
});

export async function getExpenseSettings(companyId: string): Promise<ExpenseSettingsDTO> {
  const row = await prisma.expenseSettings.findUnique({ where: { companyId } });
  return pick(row ?? DEFAULT_EXPENSE_SETTINGS);
}

export async function saveExpenseSettings(companyId: string, input: ExpenseSettingsDTO): Promise<ExpenseSettingsDTO> {
  const data = pick(input);
  return pick(await prisma.expenseSettings.upsert({ where: { companyId }, create: { companyId, ...data }, update: data }));
}
