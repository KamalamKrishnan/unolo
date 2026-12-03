import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const TZ = 'Asia/Kolkata'; // seeded company timezone

function dayKey(offset: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const d = new Date(`${p.year}-${p.month}-${p.day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
const label = (key: string) => `${key.slice(8)}-${key.slice(5, 7)}-${key.slice(0, 4)}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

test.describe('attendance (admin)', () => {
  test('muster: mark a day from the cell menu, then clear the override', async ({ page }) => {
    const y = dayKey(-1);
    await page.goto(`/attendance/muster?from=${dayKey(-6)}&to=${dayKey(0)}&q=Isha`);
    await expect(page.getByRole('heading', { name: /Attendance Muster \(1\)/ })).toBeVisible();
    const cell = page.getByRole('button', { name: new RegExp(`^[A-Z-]+ · Isha Das, ${escape(label(y))}: .*Change$`) });
    await cell.click();
    await page.getByRole('menuitem', { name: 'Mark Absent' }).click();
    await toast(page, 'Absent marked');
    await expect(cell).toHaveAccessibleName(/^A · .*marked by an admin/);
    await cell.click();
    await page.getByRole('menuitem', { name: 'Clear override' }).click();
    await toast(page, 'Override cleared');
    await expect(cell).not.toHaveAccessibleName(/marked by an admin/);
  });

  test('muster: mass action marks several days at once', async ({ page }) => {
    await page.goto(`/attendance/muster?from=${dayKey(-3)}&to=${dayKey(-2)}&q=Lakshmi`);
    await page.getByRole('button', { name: 'Mass Action' }).click();
    const bar = page.getByRole('region', { name: 'Mass action' });
    for (const k of [dayKey(-3), dayKey(-2)]) await page.getByRole('button', { name: new RegExp(`^[A-Z-]+ · Lakshmi Shetty, ${escape(label(k))}:`) }).click();
    await expect(bar).toContainText('2 days selected');
    await bar.getByRole('button', { name: 'Mark Half Day' }).click();
    await toast(page, /Half Day marked/);
    await bar.getByRole('button', { name: 'Select All', exact: true }).click();
    await bar.getByRole('button', { name: 'Clear override' }).click();
    await toast(page, 'Override cleared');
  });

  test('shifts: add, then delete a shift; save a weekly pattern', async ({ page }) => {
    const name = `E2E ${uid()}`.slice(0, 20);
    await page.goto('/attendance/shifts');
    await page.getByRole('button', { name: 'Add Shift' }).click();
    const dlg = page.getByRole('dialog', { name: 'Add Shift' });
    await dlg.getByLabel('Shift name').fill(name);
    await dlg.getByLabel('Start time').fill('10:00');
    await dlg.getByLabel('End time').fill('19:00');
    await dlg.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Shift added');
    await expect(page.getByRole('region', { name: 'Shift definitions' })).toContainText(name);

    await page.getByRole('button', { name: `Actions for shift ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: `Delete shift “${name}”?` }).getByRole('button', { name: 'Delete' }).click();
    await toast(page, 'Shift deleted');

    await page.getByRole('button', { name: 'Edit weekly shifts for Lakshmi Shetty' }).click();
    const pat = page.getByRole('dialog', { name: 'Assign Weekly Shifts' });
    await expect(pat.getByRole('combobox', { name: 'Monday' })).toBeVisible();
    await pat.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Weekly shifts saved');
  });

  test('roster: set a weekly off for a future day, then go back to the pattern', async ({ page }) => {
    const d = dayKey(2);
    await page.goto(`/attendance/rosters?from=${d}&to=${dayKey(4)}&q=Isha`);
    const cell = page.getByRole('button', { name: new RegExp(`^Isha Das, ${escape(label(d))}: .*Change$`) });
    await cell.click();
    await page.getByRole('menuitem', { name: 'Weekly Off' }).click();
    await toast(page, 'Roster updated');
    await expect(cell).toHaveAccessibleName(/Weekly Off \(rostered\)/);
    await cell.click();
    await page.getByRole('menuitem', { name: 'Use weekly pattern' }).click();
    await toast(page, 'Roster updated');
    await expect(cell).not.toHaveAccessibleName(/rostered/);
  });

  test('punches: the device simulator records a punch that appears in the list', async ({ page }) => {
    const today = dayKey(0);
    // Punches alternate IN/OUT, so look at the latest one to know which comes next.
    const res = await page.request.get(`/api/v1/attendance/punches?from=${today}&to=${today}&search=Kavya&pageSize=10`);
    const latest = (await res.json()).data[0]?.type as 'IN' | 'OUT' | undefined;
    const next = latest === 'IN' ? 'Punch Out' : 'Punch In';

    await page.goto('/attendance/punches');
    await page.getByRole('button', { name: 'Simulate punch' }).click();
    const dlg = page.getByRole('dialog', { name: 'Device simulator' });
    await dlg.getByRole('combobox', { name: 'Employee' }).click();
    await page.getByRole('textbox', { name: /search/i }).fill('Kavya');
    await page.keyboard.press('Enter');
    await dlg.getByRole('radio', { name: next }).check();
    await dlg.getByLabel('Site name').fill('E2E Depot');
    await dlg.getByRole('button', { name: next }).click();
    await toast(page, next === 'Punch In' ? 'Punched in' : 'Punched out');
    const row = page.getByRole('row').filter({ hasText: 'Kavya Iyer' }).filter({ hasText: 'E2E Depot' }).first();
    await expect(row).toContainText('Simulator');
  });

  test('overview shows today’s totals and charts', async ({ page }) => {
    await page.goto('/attendance');
    await expect(page.getByRole('heading', { name: /Real time Status \(\d+\)/ })).toBeVisible();
    await expect(page.getByRole('img', { name: /Attendance over the last 7 days/ })).toBeVisible();
    await expect(page.getByRole('table', { name: "Today's punch status" })).toBeVisible();
  });

  for (const path of ['/attendance', '/attendance/muster', '/attendance/regularisation']) {
    test(`no serious accessibility violations on ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.waitForTimeout(1500);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
});

test.describe('attendance (Marketing Person → admin)', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('sees only their own muster row and no admin controls', async ({ page }) => {
    await page.goto('/attendance/muster');
    await expect(page.getByRole('heading', { name: /Attendance Muster \(1\)/ })).toBeVisible();
    await expect(page.getByRole('rowheader').filter({ hasText: 'Arjun Nair' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mass Action' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download attendance as CSV' })).toHaveCount(0);
  });

  test('requests a regularisation that an admin approves', async ({ page, browser, baseURL }) => {
    const y = dayKey(-1);
    const reason = `E2E ${uid()}`;
    const origin = { Origin: baseURL! };
    // Withdraw a leftover pending request for the same day from an earlier run.
    const list = await (await page.request.get('/api/v1/attendance/regularisations?status=pending&pageSize=100')).json();
    for (const r of list.data as { id: string; date: string; canCancel: boolean }[])
      if (r.date === y && r.canCancel) await page.request.post(`/api/v1/attendance/regularisations/${r.id}/cancel`, { headers: origin });

    await page.goto('/attendance/regularisation');
    await page.getByRole('button', { name: 'Request', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: 'Request Regularisation' });
    await expect(dlg).toContainText('Arjun Nair');
    await dlg.getByLabel('Reason').fill(reason);
    await dlg.getByRole('button', { name: 'Submit' }).click();
    await toast(page, 'Request submitted');
    await expect(page.getByRole('row').filter({ hasText: reason })).toContainText('Pending');

    const admin = await browser.newContext({ storageState: 'e2e/.auth/admin.json' });
    const ap = await admin.newPage();
    try {
      await ap.goto('/attendance/regularisation?q=Arjun');
      const row = ap.getByRole('row').filter({ hasText: reason });
      await row.getByRole('button', { name: `Approve request from Arjun Nair for ${label(y)}` }).click();
      await toast(ap, 'Request approved');
      await ap.goto(`/attendance/muster?from=${y}&to=${y}&q=Arjun`);
      await expect(ap.getByRole('button', { name: new RegExp(`^P · Arjun Nair, ${escape(label(y))}: .*approved regularisation`) })).toBeVisible();
    } finally {
      await admin.close();
    }
  });
});
