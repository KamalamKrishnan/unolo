import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { LeaveOptionsDTO, NotificationListDTO } from '@fieldops/shared';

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
/** As the notification text shows a day, e.g. "14 Dec 2026". */
const dayLabel = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`);
}
async function noPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Each viewport uses its own days so the shared E2E database never sees overlapping requests. */
const PROJECT_OFFSET: Record<string, number> = { desktop: 0, tablet: 4, mobile: 8 };
const reasonFor = (info: TestInfo) => `E2E notification ${info.project.name}`;

type Req = { id: string; fromDate: string; toDate: string; reason: string; canCancel: boolean };

/** Withdraws this viewport's requests left by an interrupted run. */
async function withdraw(rep: APIRequestContext, origin: string, reason: string) {
  for (const status of ['pending', 'approved']) {
    const list = (await (await rep.get(`/api/v1/leaves/requests?status=${status}&pageSize=100`)).json()) as { data: Req[] };
    for (const r of list.data.filter((x) => x.reason === reason && x.canCancel)) await rep.post(`/api/v1/leaves/requests/${r.id}/cancel`, { headers: { Origin: origin } });
  }
}

/** The rep (Arjun Nair, reporting to the admin) applies for one day of casual leave; returns the request and its day. */
async function applyLeave(rep: APIRequestContext, origin: string, info: TestInfo) {
  const options = (await (await rep.get('/api/v1/leaves/options')).json()) as LeaveOptionsDTO;
  const casual = options.types.find((t) => t.leaveType.name === 'Casual Leave')!;
  let day = addDays(todayKey(), 9 + (PROJECT_OFFSET[info.project.name] ?? 0));
  for (let i = 0; i < 10; i++, day = addDays(day, 1)) {
    const res = await rep.post('/api/v1/leaves/requests', { headers: { Origin: origin }, data: { leaveTypeId: casual.leaveType.id, fromDate: day, toDate: day, reason: reasonFor(info) } });
    if (res.status() === 201) return { id: ((await res.json()) as Req).id, day };
  }
  throw new Error('Could not find a working day to apply for');
}

async function unreadCount(page: Page) {
  return ((await (await page.request.get('/api/v1/notifications/unread-count')).json()) as { total: number }).total;
}

test.describe('notifications', () => {
  test('a leave request reaches the manager’s bell, opens the request, and the decision reaches the employee', async ({ page, browser, baseURL }, info) => {
    const origin = baseURL!;
    const repCtx = await browser.newContext({ storageState: 'e2e/.auth/mp.json' });
    try {
      await withdraw(repCtx.request, origin, reasonFor(info));
      const { id, day } = await applyLeave(repCtx.request, origin, info);

      // The admin is the rep's reporting manager: the request waits for them.
      await page.goto('/leaves');
      const unread = await unreadCount(page);
      expect(unread).toBeGreaterThan(0);
      const bell = page.getByRole('button', { name: `Notifications, ${unread} unread` });
      await expect(bell).toBeVisible();
      await bell.click();
      const panel = page.getByRole('dialog', { name: 'Notifications' });
      await expect(panel.getByRole('heading', { name: 'Notifications' })).toBeVisible();
      await expect(panel.getByRole('group', { name: 'Filter notifications by category' }).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
      const item = panel.getByRole('link').filter({ hasText: 'Leave request from Arjun Nair' }).filter({ hasText: dayLabel(day) }).first();
      await expect(item).toBeVisible();
      await expect(panel.getByRole('heading', { name: 'Today' })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      await noPageOverflow(page);

      await item.click();
      await expect(panel).toBeHidden();
      await expect(page).toHaveURL(/\/leaves\/requests\?q=EMP1001$/);
      await expect(page.getByRole('row').filter({ hasText: reasonFor(info) })).toBeVisible();
      await expect.poll(() => unreadCount(page)).toBe(unread - 1);
      await expect(page.getByRole('button', { name: `Notifications, ${unread - 1} unread` })).toBeVisible();

      // Approving tells the employee; they see it on the notifications page and it links to their approved requests.
      expect((await page.request.post(`/api/v1/leaves/requests/${id}/decision`, { headers: { Origin: origin }, data: { decision: 'approve' } })).status()).toBe(200);
      const rp = await repCtx.newPage();
      await rp.goto('/notifications?category=leaves');
      const approved = rp.getByRole('listitem').filter({ hasText: 'Leave request approved' }).filter({ hasText: dayLabel(day) }).first();
      await expect(approved).toBeVisible();
      await expect(approved).toContainText('Approved by Meera Iyer');
      await approved.getByRole('button', { name: 'Mark as read' }).click();
      await expect(approved.getByRole('button', { name: 'Mark as unread' })).toBeVisible();
      await approved.getByRole('link').click();
      await expect(rp).toHaveURL(/\/leaves\/requests\?status=approved&q=EMP1001$/);
      await expect(rp.getByRole('row').filter({ hasText: reasonFor(info) })).toContainText('Approved');
    } finally {
      await withdraw(repCtx.request, origin, reasonFor(info));
      await repCtx.close();
    }
  });

  test('notifications page: filters, mark all as read, preferences, and privacy', async ({ page, baseURL }) => {
    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    const chips = page.getByRole('group', { name: 'Filter notifications by category' });
    // The admin can view every module, so every category is offered.
    for (const c of ['All', 'Leaves', 'Attendance', 'Expense', 'Geofence', 'GPS', 'Orders', 'Tasks']) await expect(chips.getByRole('button', { name: new RegExp(`^${c}`) })).toBeVisible();
    await chips.getByRole('button', { name: /^Leaves/ }).click();
    await expect(page).toHaveURL(/category=leaves/);
    await page.getByRole('switch', { name: 'Unread only' }).click();
    await expect(page).toHaveURL(/unread=true/);
    expect(await seriousViolations(page)).toEqual([]);
    await noPageOverflow(page);

    const markAll = page.getByRole('button', { name: 'Mark all as read' });
    if (await markAll.isEnabled()) {
      await markAll.click();
      await expect(page.getByText(/marked as read/)).toBeVisible();
    }
    await expect(page.getByText('No unread notifications')).toBeVisible();
    const list = (await (await page.request.get('/api/v1/notifications?category=leaves&unread=true')).json()) as NotificationListDTO;
    expect(list.data).toEqual([]);

    // Preferences: switches per category; nothing changes until saved.
    await page.getByRole('button', { name: 'Edit Preferences' }).click();
    const dlg = page.getByRole('dialog', { name: 'Notification preferences' });
    await expect(dlg.getByRole('switch', { name: 'Leaves notifications' })).toBeChecked();
    await expect(dlg).toContainText('Email and SMS delivery are not configured');
    await dlg.getByRole('switch', { name: 'GPS notifications' }).click();
    await expect(dlg.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(await seriousViolations(page)).toEqual([]);
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await expect(dlg).toBeHidden();
    expect(((await (await page.request.get('/api/v1/notifications/preferences')).json()) as { muted: string[] }).muted).toEqual([]);

    // Someone else's notification can't be changed.
    const all = (await (await page.request.get('/api/v1/notifications?limit=1')).json()) as NotificationListDTO;
    if (all.data[0]) {
      const ctx = await page.context().browser()!.newContext({ storageState: 'e2e/.auth/mp.json' });
      try {
        const res = await ctx.request.post(`/api/v1/notifications/${all.data[0].id}/read`, { headers: { Origin: baseURL! }, data: { read: false } });
        expect(res.status()).toBe(404);
      } finally {
        await ctx.close();
      }
    }
  });

  test('links open the related record: an expense claim drawer from ?open=', async ({ page }) => {
    const claims = (await (await page.request.get(`/api/v1/expenses?from=${addDays(todayKey(), -29)}&to=${todayKey()}`)).json()) as { data: { id: string; category: string }[] };
    test.skip(!claims.data.length, 'No expense claims in the E2E data');
    await page.goto(`/expenses/requests?open=${claims.data[0]!.id}`);
    const drawer = page.getByRole('dialog').filter({ has: page.getByRole('region', { name: 'History' }) });
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page).not.toHaveURL(/open=/);
  });
});
