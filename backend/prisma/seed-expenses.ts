/**
 * Expenses development data. Entirely synthetic: invented descriptions and amounts, claimed by the
 * seeded employees, with generated PDF receipts that say they are samples.
 *
 * Re-runnable: seeded claims have fixed ids derived from their position, so each run deletes exactly
 * those (with their receipts and history) and recreates them. Claims made in development or E2E runs
 * are left alone.
 *
 * Mix over the last 45 days: recent claims pending with the reporting manager (some past the overdue
 * threshold), older ones mostly approved (some for less, with a comment) and paid, some approved but
 * unpaid, a few rejected or withdrawn. Amounts respect each category's per-claim and monthly limits.
 */
import { createHash } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { distanceAmount, fromMinor, roundDiv, toMinor } from '@fieldops/shared';
import { addDays, dbDate, localDateKey, zonedTimeToUtc } from '../src/utils/dates.js';
import { sampleReceiptPdf } from '../src/services/expenses/sample-receipt.js';

const DAYS = 45;
const PER_DAY = 4;
const HOUR = 3_600_000;
export const PER_KM_CATEGORY = { name: 'Local Conveyance', ratePerKm: '9.50', perClaimLimit: '1500.00', monthlyLimit: '12000.00' };

function rand(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}
const pick = <T>(list: readonly T[], r: number) => list[Math.floor(r * list.length) % list.length]!;

/** A stable UUID for the n-th seeded claim. */
function demoId(n: number) {
  const h = createHash('sha1').update(`fieldops-demo-expense-${n}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const DESCRIPTIONS: Record<string, string[]> = {
  Travel: ['Bus fare to distributor', 'Train ticket for regional review', 'Cab to client meeting', 'Auto fare for market visit'],
  Food: ['Lunch during market visit', 'Dinner on outstation trip', 'Team lunch after review', 'Snacks during stock audit'],
  Lodging: ['Hotel stay for outstation visit', 'Guest house, two nights', 'Lodge near depot'],
  'Mobile Recharge': ['Monthly mobile recharge', 'Data pack top-up'],
  [PER_KM_CATEGORY.name]: ['Bike travel, route visits', 'Two-wheeler, client calls', 'Local travel to retailers'],
};
const GENERIC = ['Field expense', 'Client visit expense', 'Route visit expense'];
const PARTIAL_COMMENTS = ['Approved up to the policy amount', 'Part of the bill was personal', 'Receipt covers a lower amount'];
const REJECT_COMMENTS = ['Duplicate of an earlier claim', 'Not a business expense', 'Receipt is not readable'];

export async function seedExpenses(prisma: PrismaClient, companyId: string, tz: string, mpUserId: string | undefined) {
  await prisma.expenseClaim.deleteMany({ where: { companyId, id: { in: Array.from({ length: DAYS * PER_DAY }, (_, i) => demoId(i)) } } });
  await prisma.expenseCategory.upsert({
    where: { companyId_name: { companyId, name: PER_KM_CATEGORY.name } },
    update: {},
    create: { companyId, name: PER_KM_CATEGORY.name, ratePerKm: PER_KM_CATEGORY.ratePerKm, perClaimLimit: PER_KM_CATEGORY.perClaimLimit, monthlyLimit: PER_KM_CATEGORY.monthlyLimit },
  });
  const categories = await prisma.expenseCategory.findMany({ where: { companyId, active: true }, orderBy: { name: 'asc' } });
  const employees = await prisma.employee.findMany({ where: { companyId, deletedAt: null, active: true, teamId: { not: null } }, select: { id: true, userId: true, teamId: true, reportingManagerId: true }, orderBy: { userCode: 'asc' } });
  if (!categories.length || !employees.length) return { claims: 0 };
  const mp = employees.find((e) => e.userId && e.userId === mpUserId);

  const now = Date.now();
  const today = localDateKey(new Date(), tz);
  const used = new Map<string, bigint>();
  let created = 0;

  for (let d = 0; d < DAYS; d++) {
    const age = DAYS - 1 - d;
    const day = addDays(today, -age);
    for (let k = 0; k < PER_DAY; k++) {
      const n = d * PER_DAY + k;
      const key = `${day}|${k}`;
      // The Marketing Person login claims every other day, so their scope always has data.
      const emp = k === 0 && mp && d % 2 === 0 ? mp : pick(employees, rand(key, 'emp'));
      const cat = pick(categories, rand(key, 'cat'));

      let distanceKm: string | null = null;
      let claimed: string;
      if (cat.ratePerKm) {
        distanceKm = `${5 + Math.floor(rand(key, 'km') * 75)}.00`;
        claimed = distanceAmount(distanceKm, cat.ratePerKm.toFixed(2));
      } else {
        const cap = Number(cat.perClaimLimit?.toFixed(0) ?? '2000');
        claimed = fromMinor(BigInt(Math.max(5, Math.round((rand(key, 'amt') * cap) / 10))) * 1000n);
      }
      if (cat.perClaimLimit && toMinor(claimed) > toMinor(cat.perClaimLimit.toFixed(2))) continue;
      const monthKey = `${emp.id}|${cat.id}|${day.slice(0, 7)}`;
      const sofar = used.get(monthKey) ?? 0n;
      if (cat.monthlyLimit && sofar + toMinor(claimed) > toMinor(cat.monthlyLimit.toFixed(2))) continue;

      const submittedAt = new Date(Math.min(zonedTimeToUtc(day, `${18 + Math.floor(rand(key, 'h') * 3)}:${String(Math.floor(rand(key, 'm') * 60)).padStart(2, '0')}`, tz).getTime(), now - 10 * 60_000));
      const decidedAt = new Date(submittedAt.getTime() + (20 + Math.floor(rand(key, 'dec') * 60)) * HOUR);
      const paidAt = new Date(decidedAt.getTime() + (48 + Math.floor(rand(key, 'pay') * 96)) * HOUR);
      const r = rand(key, 'status');
      let status: 'pending' | 'approved' | 'rejected' | 'paid' | 'withdrawn';
      if (age <= 1 || decidedAt.getTime() > now) status = 'pending';
      else if (age <= 12) status = r < 0.45 ? 'pending' : r < 0.8 ? 'approved' : r < 0.93 ? 'rejected' : 'withdrawn';
      else status = r < 0.7 ? 'paid' : r < 0.8 ? 'approved' : r < 0.92 ? 'rejected' : 'withdrawn';
      if (status === 'paid' && paidAt.getTime() > now) status = 'approved';

      const approver = emp.reportingManagerId;
      const partial = (status === 'approved' || status === 'paid') && rand(key, 'partial') < 0.2;
      const approved = status === 'approved' || status === 'paid' ? (partial ? fromMinor(roundDiv(toMinor(claimed) * 8n, 100n) * 10n) : claimed) : null;
      const comment = partial ? pick(PARTIAL_COMMENTS, rand(key, 'pc')) : status === 'rejected' ? pick(REJECT_COMMENTS, rand(key, 'rc')) : null;
      const withdrawnAt = new Date(submittedAt.getTime() + 2 * HOUR);
      if (status !== 'rejected' && status !== 'withdrawn') used.set(monthKey, sofar + toMinor(approved ?? claimed));

      const actions: { action: string; actorId: string | null; amount?: string | null; comment?: string | null; createdAt: Date }[] = [{ action: 'submit', actorId: emp.userId, amount: claimed, createdAt: submittedAt }];
      if (status === 'approved' || status === 'paid') actions.push({ action: 'approve', actorId: approver, amount: approved, comment, createdAt: decidedAt });
      if (status === 'rejected') actions.push({ action: 'reject', actorId: approver, comment, createdAt: decidedAt });
      if (status === 'withdrawn') actions.push({ action: 'withdraw', actorId: emp.userId, createdAt: withdrawnAt });
      const reference = `DEMO-PAY-${String(n + 1).padStart(4, '0')}`;
      if (status === 'paid') actions.push({ action: 'pay', actorId: approver, amount: approved, comment: `Reference: ${reference}`, createdAt: paidAt });

      const withReceipt = cat.receiptRequired || rand(key, 'receipt') < 0.3;
      await prisma.expenseClaim.create({
        data: {
          id: demoId(n),
          companyId,
          employeeId: emp.id,
          teamId: emp.teamId,
          categoryId: cat.id,
          expenseDate: dbDate(day),
          description: pick(DESCRIPTIONS[cat.name] ?? GENERIC, rand(key, 'desc')),
          distanceKm,
          ratePerKm: cat.ratePerKm,
          claimed,
          lastApproved: approved,
          approved,
          status,
          pendingWithId: status === 'pending' ? approver : null,
          comment,
          submittedAt,
          leftPendingAt: status === 'pending' ? null : status === 'withdrawn' ? withdrawnAt : decidedAt,
          approvedAt: approved ? decidedAt : null,
          paidAt: status === 'paid' ? paidAt : null,
          paidOn: status === 'paid' ? dbDate(localDateKey(paidAt, tz)) : null,
          paidReference: status === 'paid' ? reference : null,
          paidById: status === 'paid' ? approver : null,
          actions: { create: actions },
          attachments: withReceipt
            ? {
                create: (() => {
                  const bytes = sampleReceiptPdf(['SAMPLE RECEIPT', '', `Date: ${day}`, `Category: ${cat.name}`, `Amount: ${claimed}`, '', 'Synthetic document from the development seed.']);
                  return { companyId, employeeId: emp.id, name: `receipt-${day}.pdf`, mime: 'application/pdf', size: bytes.length, bytes: new Uint8Array(bytes) };
                })(),
              }
            : undefined,
        },
      });
      created++;
    }
  }
  return { claims: created };
}
