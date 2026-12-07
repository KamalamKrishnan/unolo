import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { ExpenseDetailDTO, ExpenseKpisDTO, ExpenseListDTO, ExpenseOptionsDTO, ExpenseSettingsDTO, ExpenseTopTeamDTO } from '@fieldops/shared';

const TZ = 'Asia/Kolkata'; // seeded company timezone
function todayKey() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** The Expense Requests page opens on the last 30 days. */
const defaultRange = () => `from=${addDays(todayKey(), -29)}&to=${todayKey()}`;
const inr = (v: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(Number(v));

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`);
}
async function noPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * Each viewport and test uses a different seeded employee: the E2E database is shared by all projects,
 * and simulated claims count towards each employee's monthly category limits.
 */
async function employeeFor(page: Page, info: TestInfo, slot: number) {
  const opts = (await (await page.request.get('/api/v1/expenses/options')).json()) as ExpenseOptionsDTO;
  const base = { desktop: 0, tablet: 6, mobile: 12 }[info.project.name as 'desktop' | 'tablet' | 'mobile'] ?? 18;
  const active = opts.employees.filter((e) => e.active);
  return active[(base + slot) % active.length]!;
}

/** Submits a claim through the simulator in the UI, which then opens it. */
async function simulateInUi(page: Page, employee: string, category: string) {
  await page.goto('/expenses/requests');
  await page.getByRole('button', { name: 'Simulate claim' }).click();
  const modal = page.getByRole('dialog', { name: 'Simulate claim (device simulator)' });
  await modal.getByRole('combobox', { name: 'Employee' }).click();
  await page.getByRole('option', { name: employee }).click();
  await modal.getByRole('combobox', { name: 'Category (optional)' }).click();
  await page.getByRole('option', { name: category, exact: true }).click();
  await modal.getByRole('button', { name: 'Submit Claim' }).click();
  await expect(modal).toBeHidden();
  const drawer = page.getByRole('dialog').filter({ has: page.getByRole('region', { name: 'History' }) });
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText(category);
  return drawer;
}

test.describe('expenses (admin)', () => {
  test('overview cards, charts and top teams match the API, without accessibility violations', async ({ page }) => {
    await page.goto('/expenses');
    const k = (await (await page.request.get('/api/v1/expenses/overview/kpis')).json()) as ExpenseKpisDTO;
    const card = (name: string) => page.getByRole('region', { name });
    await expect(card('Total Pending Expenses')).toContainText(`${k.now.pending.count} (${inr(k.now.pending.amount)})`);
    await expect(card('Approved Expenses')).toContainText(`${k.now.approved.count} (${inr(k.now.approved.amount)})`);
    await expect(card('Overdue Pending Requests')).toContainText(`${k.now.overduePending.count} (${inr(k.now.overduePending.amount)})`);
    await expect(card('Overdue Approved Requests')).toContainText(`${k.yesterday.overdueApproved.count} (${inr(k.yesterday.overdueApproved.amount)}) Yesterday`);
    expect(k.now.pending.count).toBeGreaterThan(0);

    // Seeded claims fill the month: the trend and pie chart draw, and the metric can change.
    await expect(page.getByRole('heading', { name: 'Expenses Overview' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Expenses overview metric' }).click();
    await page.getByRole('option', { name: 'Number of Requests' }).click();
    await expect(page.getByRole('combobox', { name: 'Expenses overview metric' })).toContainText('Number of Requests');
    await expect(page.getByRole('heading', { name: 'Pie Chart' })).toBeVisible();

    const teams = (await (await page.request.get('/api/v1/expenses/overview/top-teams?period=month')).json()) as ExpenseTopTeamDTO[];
    expect(teams.length).toBeGreaterThan(0);
    const list = page.getByRole('list', { name: 'Top expenses by teams' });
    await expect(list.getByRole('listitem')).toHaveCount(teams.length);
    await expect(list.getByRole('listitem').first()).toContainText(teams[0]!.name);
    await page.getByRole('searchbox', { name: 'Search teams' }).fill(teams[0]!.name);
    await expect(list.getByRole('listitem').first()).toContainText(inr(teams[0]!.claimed));
    await page.getByRole('searchbox', { name: 'Search teams' }).fill('zzz-no-team');
    await expect(page.getByText('Nothing To Show')).toBeVisible();

    await noPageOverflow(page);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('requests list: reference columns, status filter, totals and CSV match the API', async ({ page }) => {
    await page.goto('/expenses/requests');
    for (const col of ['Expense Date', 'Employee Name', 'Designation', 'Description', 'Category', 'Distance Travelled', 'Claimed Amount', 'Last Approved Amount', 'Comment', 'Team', 'Pending With', 'Status'])
      await expect(page.getByRole('columnheader', { name: col })).toBeAttached();

    const api = (await (await page.request.get(`/api/v1/expenses?${defaultRange()}&status=paid`)).json()) as ExpenseListDTO;
    expect(api.total).toBeGreaterThan(0);
    await page.getByRole('button', { name: /^Filter claims/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Filter claims' });
    await drawer.getByRole('button', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Paid' }).getByRole('checkbox').check();
    await page.keyboard.press('Escape');
    await drawer.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('heading', { name: `Expense Requests (${api.total})` })).toBeVisible();
    for (const text of await page.locator('tbody tr').allInnerTexts()) expect(text).toContain('Paid');
    await expect(page.getByText(`Total Claimed ${inr(api.totals.claimed)}`)).toBeVisible();
    await expect(page.getByText(`Total Approved ${inr(api.totals.approved)}`)).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download claims as CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^expenses-.*\.csv$/);
    const lines = (await readFile((await file.path())!, 'utf8')).split('\r\n').filter(Boolean);
    expect(lines[0]).toContain('Expense Date,Employee Name,Employee ID,Designation,Description,Category');
    expect(lines).toHaveLength(api.total + 1);

    // Sorting by claimed amount is kept in the URL.
    await page.getByRole('columnheader', { name: 'Claimed Amount' }).getByRole('button').click();
    await expect(page).toHaveURL(/sort=claimed/);
  });

  test('approve for less with a comment, then mark as paid', async ({ page }, info) => {
    const emp = await employeeFor(page, info, 0);
    const drawer = await simulateInUi(page, `${emp.name} (${emp.code})`, 'Food');
    await expect(drawer).toContainText('Pending');
    await drawer.getByRole('button', { name: 'Approve' }).click();
    const approve = page.getByRole('dialog', { name: 'Approve claim' });
    const amount = approve.getByRole('textbox', { name: /Approved amount/ });
    const max = await amount.inputValue();
    const less = (Number(max) - 1).toFixed(2);
    await amount.fill(less);
    await approve.getByRole('button', { name: 'Approve' }).click();
    await expect(approve.getByText('Explain why less than the requested amount is approved')).toBeVisible();
    await approve.getByRole('textbox', { name: /^Comment/ }).fill('One item was personal');
    await approve.getByRole('button', { name: 'Approve' }).click();
    await expect(approve).toBeHidden();
    await expect(drawer).toContainText('Approved');
    await expect(drawer).toContainText(inr(less));
    await expect(drawer).toContainText('One item was personal');

    await drawer.getByRole('button', { name: 'Mark as Paid' }).click();
    const pay = page.getByRole('dialog', { name: 'Mark as paid' });
    await pay.getByRole('textbox', { name: /Payment reference/ }).fill(`NEFT-${info.project.name}`);
    await pay.getByRole('button', { name: 'Mark as Paid' }).click();
    await expect(pay).toBeHidden();
    await expect(drawer).toContainText('Paid');
    await expect(drawer).toContainText(`Reference NEFT-${info.project.name}`);
    const history = drawer.getByRole('region', { name: 'History' });
    await expect(history.getByRole('listitem')).toHaveCount(3);
    await expect(drawer.getByRole('button', { name: 'Mark as Paid' })).toBeHidden();
  });

  test('reject needs a reason; receipts open from the drawer', async ({ page }, info) => {
    const emp = await employeeFor(page, info, 1);
    // Lodging requires a receipt, so the simulator attaches a sample PDF.
    const drawer = await simulateInUi(page, `${emp.name} (${emp.code})`, 'Lodging');
    const receipts = drawer.getByRole('region', { name: 'Receipts' });
    await expect(receipts).toContainText('Receipts (1)');
    const link = receipts.getByRole('link', { name: /Open receipt .*\.pdf in a new tab/ });
    const res = await page.request.get((await link.getAttribute('href'))!);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('application/pdf');
    expect((await res.body()).subarray(0, 5).toString()).toBe('%PDF-');

    await drawer.getByRole('button', { name: 'Reject' }).click();
    const reject = page.getByRole('dialog', { name: 'Reject claim?' });
    await reject.getByRole('button', { name: 'Reject Claim' }).click();
    await expect(reject.getByText('Give a reason for rejecting')).toBeVisible();
    await reject.getByRole('textbox', { name: 'Reason' }).fill('Hotel was not pre-approved');
    await reject.getByRole('button', { name: 'Reject Claim' }).click();
    await expect(reject).toBeHidden();
    await expect(drawer).toContainText('Rejected');
    await expect(drawer).toContainText('Hotel was not pre-approved');
    await expect(drawer.getByRole('button', { name: 'Approve' })).toBeHidden();
  });

  test('“Awaiting My Approval” lists only pending claims', async ({ page }) => {
    await page.goto('/expenses/requests');
    await page.getByRole('radio', { name: 'Awaiting My Approval' }).click();
    await expect(page).toHaveURL(/queue=mine/);
    const api = (await (await page.request.get(`/api/v1/expenses?${defaultRange()}&actionable=mine`)).json()) as ExpenseListDTO;
    expect(api.total).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { name: `Expense Requests (${api.total})` })).toBeVisible();
    for (const text of await page.locator('tbody tr').allInnerTexts()) expect(text).toContain('Pending');
    await noPageOverflow(page);
  });

  test('settings: a per-km category and the Additional Settings tab persist', async ({ page }, info) => {
    const name = `Bike ${info.project.name} ${Date.now().toString(36)}`;
    await page.goto('/settings/expense');
    await page.getByRole('button', { name: 'Create Category' }).click();
    const modal = page.getByRole('dialog', { name: 'Create Category' });
    await modal.getByLabel(/^Category name/).fill(name);
    await modal.getByLabel('Rate per km').fill('0');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal.getByText('Enter a rate above 0')).toBeVisible();
    await modal.getByLabel('Rate per km').fill('4.5');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toBeHidden();
    await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('₹4.50 per km');

    const original = (await (await page.request.get('/api/v1/settings/expense-settings')).json()) as ExpenseSettingsDTO;
    try {
      await page.getByRole('tab', { name: 'Additional Settings' }).click();
      const field = page.getByRole('spinbutton', { name: /Pending claims are overdue after/ });
      await expect(field).toHaveValue(String(original.pendingOverdueDays));
      await field.fill('0');
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('At least 1 day')).toBeVisible();
      const next = original.pendingOverdueDays === 9 ? 8 : 9;
      await field.fill(String(next));
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
      await page.reload();
      await page.getByRole('tab', { name: 'Additional Settings' }).click();
      await expect(page.getByRole('spinbutton', { name: /Pending claims are overdue after/ })).toHaveValue(String(next));
    } finally {
      await page.request.put('/api/v1/settings/expense-settings', { data: original });
    }
  });
});

test.describe('expenses (Marketing Person)', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('sees only their own claims, read-only, without export', async ({ page }) => {
    await page.goto('/expenses/requests');
    const api = (await (await page.request.get(`/api/v1/expenses?${defaultRange()}`)).json()) as ExpenseListDTO;
    expect(api.total).toBeGreaterThan(0);
    expect(new Set(api.data.map((e) => e.employee.name))).toEqual(new Set(['Arjun Nair']));
    await expect(page.getByRole('heading', { name: `Expense Requests (${api.total})` })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download claims as CSV' })).toHaveCount(0);
    await expect(page.getByRole('radio', { name: 'Awaiting My Approval' })).toHaveCount(0);
    await page.locator('tbody tr').first().click();
    const drawer = page.getByRole('dialog').filter({ has: page.getByRole('region', { name: 'History' }) });
    await expect(drawer).toContainText('Arjun Nair');
    await expect(drawer.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Mark as Paid' })).toHaveCount(0);
    // The API refuses approval and export, not just the UI.
    expect((await page.request.post(`/api/v1/expenses/${api.data[0]!.id}/decision`, { data: { decision: 'approve' } })).status()).toBe(403);
    expect((await page.request.get(`/api/v1/expenses.csv?${defaultRange()}`)).status()).toBe(403);
    await noPageOverflow(page);

    await page.goto('/expenses');
    await expect(page.getByRole('region', { name: 'Total Pending Expenses' })).toBeVisible();
    const detail = (await (await page.request.get(`/api/v1/expenses/${api.data[0]!.id}`)).json()) as ExpenseDetailDTO;
    expect(detail.canDecide).toBe(false);
  });
});
