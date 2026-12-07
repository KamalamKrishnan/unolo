import { describe, expect, it } from 'vitest';
import { distanceAmount, expenseDecisionSchema, expenseQuerySchema, expenseSettingsSchema, expenseSubmitSchema } from './expenses.js';

const id = '00000000-0000-4000-8000-000000000001';

describe('expenses', () => {
  it('computes per-km amounts exactly, rounding half up to the paisa', () => {
    expect(distanceAmount('12.50', '9.50')).toBe('118.75');
    expect(distanceAmount('0.33', '3.33')).toBe('1.10'); // 1.0989 → 1.10
    expect(distanceAmount('10000.00', '10000.00')).toBe('100000000.00');
  });

  it('normalises claim amounts and distances, treating blanks as not given', () => {
    const c = expenseSubmitSchema.parse({ categoryId: id, expenseDate: '2026-12-01', description: 'Bus fare', amount: 120.5, distanceKm: '' });
    expect(c).toMatchObject({ amount: '120.50', distanceKm: null, attachmentIds: [] });
    const bad = expenseSubmitSchema.safeParse({ categoryId: id, expenseDate: '2026-12-01', description: 'x', amount: '0', distanceKm: '1.234', attachmentIds: [id, id] });
    expect(bad.error!.issues.map((i) => i.path.join('.')).sort()).toEqual(['amount', 'attachmentIds', 'description', 'distanceKm']);
  });

  it('requires a reason to reject but not to approve', () => {
    expect(expenseDecisionSchema.safeParse({ decision: 'approve' }).success).toBe(true);
    expect(expenseDecisionSchema.safeParse({ decision: 'reject', comment: 'no' }).error!.issues[0]!.message).toBe('Give a reason for rejecting');
  });

  it('limits list ranges and settings to sensible values', () => {
    expect(expenseQuerySchema.safeParse({ from: '2026-01-01', to: '2026-06-01' }).success).toBe(false);
    expect(expenseQuerySchema.parse({ from: '2026-12-01', to: '2026-12-05', status: 'pending,paid' }).status).toEqual(['pending', 'paid']);
    expect(expenseSettingsSchema.safeParse({ managerApproval: true, pendingOverdueDays: 91, approvedOverdueDays: 1, submissionWindowDays: 365 }).success).toBe(false);
  });
});
