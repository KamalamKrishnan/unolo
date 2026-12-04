import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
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
const label = (key: string) => `${key.slice(8)}-${key.slice(5, 7)}-${key.slice(0, 4)}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A Tuesday–Thursday from the 3rd of next month on: never a seeded holiday, always selectable after one "next month" click. */
function nextMonthWeekday() {
  const t = todayKey();
  const first = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7), 3)); // month index is 0-based, so this is next month
  while (![2, 3, 4].includes(first.getUTCDay())) first.setUTCDate(first.getUTCDate() + 1);
  return first;
}
/** react-day-picker's accessible day name, e.g. "Tuesday, January 5th, 2027". */
function dayButtonName(d: Date) {
  const n = d.getUTCDate();
  const suffix = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { ...o, timeZone: 'UTC' }).format(d);
  return new RegExp(`${f({ weekday: 'long' })}, ${f({ month: 'long' })} ${n}${suffix}, ${d.getUTCFullYear()}`);
}

async function toast(page: Page, text: string | RegExp) {
  await expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const isDecorative = (n: { html: string }) => n.html.includes('data-decorative="avatar"');
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ ...v, nodes: v.id === 'color-contrast' ? v.nodes.filter((n) => !isDecorative(n)) : v.nodes }))
    .filter((v) => v.nodes.length > 0)
    .map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`);
}

test.describe('leaves (admin)', () => {
  test('overview shows pending counts, both charts and who is on leave', async ({ page }) => {
    await page.goto('/leaves');
    await expect(page.getByText('Pending leave requests')).toBeVisible();
    // Card headings include their info button ("About …") in the accessible name.
    await expect(page.getByRole('heading', { name: /^Approved Leaves by Type About/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Approved Leaves About/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /On Leave Today \(\d+\)/ })).toBeVisible();
    await page.getByRole('combobox', { name: 'Year' }).click();
    await page.getByRole('option', { name: String(+todayKey().slice(0, 4) - 1) }).click();
    await expect(page).toHaveURL(/year=\d{4}/);
  });

  test('balance: adjust, see it in transactions, then reverse it; download CSV', async ({ page }) => {
    const reason = `E2E ${uid()}`;
    await page.goto('/leaves/balance?q=Lakshmi');
    await expect(page.getByRole('heading', { name: 'Leave Balance (1)' })).toBeVisible();

    for (const [action, note] of [
      ['Add days', reason],
      ['Deduct days', `${reason} reversed`],
    ] as const) {
      await page.getByRole('button', { name: 'Adjust Casual Leave balance of Lakshmi Shetty' }).click();
      const dlg = page.getByRole('dialog', { name: 'Adjust Leave Balance' });
      await expect(dlg.getByText(/Casual Leave: [\d.]+ available/)).toBeVisible();
      await dlg.getByRole('combobox', { name: 'Action' }).click();
      await page.getByRole('option', { name: action }).click();
      await dlg.getByLabel('Days').fill('1');
      await dlg.getByLabel('Reason').fill(note);
      await dlg.getByRole('button', { name: 'Save' }).click();
      await toast(page, 'Balance adjusted');
    }

    await page.getByRole('button', { name: 'View Casual Leave transactions of Lakshmi Shetty' }).click();
    const drawer = page.getByRole('dialog', { name: 'Transactions' });
    const list = drawer.getByRole('list', { name: 'Balance transactions' });
    await expect(list.getByRole('listitem').filter({ hasText: `${reason} reversed` })).toContainText('−1 day');
    await expect(list.getByRole('listitem').filter({ hasText: reason }).first()).toContainText('Adjusted');
    await page.keyboard.press('Escape');

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^leave-balances-.*\.csv$/);
  });

  test('a validation error from the server shows in the adjust form', async ({ page }) => {
    await page.goto('/leaves/balance?q=Lakshmi');
    await page.getByRole('button', { name: 'Adjust Sick Leave balance of Lakshmi Shetty' }).click();
    const dlg = page.getByRole('dialog', { name: 'Adjust Leave Balance' });
    await dlg.getByRole('combobox', { name: 'Action' }).click();
    await page.getByRole('option', { name: 'Deduct days' }).click();
    await dlg.getByLabel('Days').fill('300');
    await dlg.getByLabel('Reason').fill('Too much');
    await dlg.getByRole('button', { name: 'Save' }).click();
    await expect(dlg.getByRole('alert').filter({ hasText: 'This would make the balance negative' })).toBeVisible();
    await expect(dlg.getByRole('alert').filter({ hasText: /At most [\d.]+ can be deducted/ })).toBeVisible();
  });

  test('the muster shows approved leave as L', async ({ page }) => {
    // Seeded: Arjun Nair has two approved days of Casual Leave 9–20 days ago.
    const t = todayKey();
    await page.goto(`/attendance/muster?from=${addDays(t, -24)}&to=${addDays(t, -9)}&q=Arjun`);
    await expect(page.getByRole('button', { name: /^L · Arjun Nair, / }).first()).toBeVisible();
  });

  test('comp off: the list shows seeded credits by status', async ({ page }) => {
    await page.goto('/leaves/comp-off');
    await expect(page.getByRole('heading', { name: /Comp Off Credit Request \(\d+\)/ })).toBeVisible();
    await page.getByRole('radio', { name: 'All', exact: true }).click();
    await expect(page.getByRole('row').filter({ hasText: 'Isha Das' }).first()).toContainText('Approved');
  });

  for (const path of ['/leaves', '/leaves/requests', '/leaves/balance', '/leaves/comp-off']) {
    test(`no serious accessibility violations on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test('no serious accessibility violations in the apply form', async ({ page }) => {
    await page.goto('/leaves/requests');
    await page.getByRole('button', { name: 'Apply Leave' }).click();
    await expect(page.getByRole('dialog', { name: 'Apply Leave' })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe('leaves (Marketing Person → admin)', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('sees only their own balance and no admin controls', async ({ page }) => {
    await page.goto('/leaves/balance');
    await expect(page.getByRole('heading', { name: 'Leave Balance (1)' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Casual Leave' })).toContainText('Arjun Nair');
    await expect(page.getByRole('button', { name: 'Adjust leave balance' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download' })).toHaveCount(0);
  });

  test('applies for leave, an admin approves it, then it is cancelled', async ({ page, browser, baseURL }) => {
    const day = nextMonthWeekday();
    const key = day.toISOString().slice(0, 10);
    const reason = `E2E ${uid()}`;
    const origin = { Origin: baseURL! };
    // Withdraw leftovers from earlier runs on the same day.
    for (const status of ['pending', 'approved']) {
      const list = await (await page.request.get(`/api/v1/leaves/requests?status=${status}&pageSize=100`)).json();
      for (const r of list.data as { id: string; fromDate: string; toDate: string; canCancel: boolean }[])
        if (r.fromDate <= key && r.toDate >= key && r.canCancel) await page.request.post(`/api/v1/leaves/requests/${r.id}/cancel`, { headers: origin });
    }

    await page.goto('/leaves/requests');
    await page.getByRole('button', { name: 'Apply Leave' }).click();
    const dlg = page.getByRole('dialog', { name: 'Apply Leave' });
    await expect(dlg).toContainText('Arjun Nair');
    await dlg.getByRole('combobox', { name: 'Leave type' }).click();
    await page.getByRole('option', { name: /^Casual Leave · / }).click();
    await dlg.getByRole('button', { name: /^From/ }).click();
    const cal = page.getByRole('dialog', { name: 'Choose date' });
    await cal.getByRole('button', { name: /next month/i }).click();
    await cal.getByRole('button', { name: dayButtonName(day) }).click();
    await expect(dlg.getByText('1 day will be charged')).toBeVisible();
    await dlg.getByRole('combobox', { name: 'Session' }).click();
    await page.getByRole('option', { name: 'First half' }).click();
    await expect(dlg.getByText('0.5 day will be charged')).toBeVisible();
    await dlg.getByLabel('Reason').fill(reason);
    await dlg.getByRole('button', { name: 'Apply', exact: true }).click();
    await toast(page, 'Leave applied');
    const mine = page.getByRole('row').filter({ hasText: reason });
    await expect(mine).toContainText('Pending');
    await expect(mine).toContainText('First half');

    const admin = await browser.newContext({ storageState: 'e2e/.auth/admin.json' });
    const ap = await admin.newPage();
    try {
      await ap.goto('/leaves/requests?q=Arjun');
      await ap.getByRole('row').filter({ hasText: reason }).getByRole('button', { name: `Approve leave of Arjun Nair from ${label(key)}` }).click();
      await toast(ap, 'Request approved');
    } finally {
      await admin.close();
    }

    await page.goto('/leaves/requests?status=approved');
    await expect(mine).toContainText('Approved');
    await mine.getByRole('button', { name: `Cancel leave of Arjun Nair from ${label(key)}` }).click();
    await page.getByRole('dialog', { name: 'Cancel this request?' }).getByRole('button', { name: 'Cancel request' }).click();
    await toast(page, 'Request cancelled');
    await expect(page.getByRole('row').filter({ hasText: reason })).toHaveCount(0);
  });

  test('a comp off the server refuses shows the reason in the form', async ({ page }) => {
    await page.goto('/leaves/comp-off');
    await page.getByRole('button', { name: 'Request', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: 'Request Comp Off Credit' });
    await expect(dlg).toContainText('Arjun Nair');
    await dlg.getByLabel('Reason').fill('Worked late');
    await dlg.getByRole('button', { name: 'Submit' }).click();
    // Yesterday (the default) is a working day, a weekly off without a punch, or a day already claimed: all refused.
    await expect(dlg).toContainText(/Not a weekly off or holiday|No punch-in on this day|already requested/);
    await expect(dlg).toBeVisible();
  });
});
