import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { AttendanceEmployeeOption, LiveDTO, TimelineDTO } from '@fieldops/shared';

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

async function toast(page: Page, text: string | RegExp) {
  await expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
}

async function seriousViolations(page: Page) {
  // Map tiles are third-party imagery; the map region itself has an accessible name.
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  const isDecorative = (n: { html: string }) => n.html.includes('data-decorative="avatar"');
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ ...v, nodes: v.id === 'color-contrast' ? v.nodes.filter((n) => !isDecorative(n)) : v.nodes }))
    .filter((v) => v.nodes.length > 0)
    .map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`);
}

/** Someone with a seeded route yesterday (seeded routes cover the last 7 days of punches). */
async function employeeWithRoute(request: APIRequestContext) {
  const day = addDays(todayKey(), -1);
  const people = (await (await request.get('/api/v1/dashboard/employees')).json()) as AttendanceEmployeeOption[];
  for (const p of people) {
    const t = (await (await request.get(`/api/v1/dashboard/timeline?employeeId=${p.id}&date=${day}`)).json()) as TimelineDTO;
    if (t.events.some((e) => e.kind === 'halt')) return { person: p, day, timeline: t };
  }
  throw new Error('no seeded route yesterday');
}

test.describe('dashboard (admin)', () => {
  test('overview shows the live cards, filters employees and downloads attendance status', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Realtime Dashboard' })).toBeVisible();
    for (const name of [/^Real Time Status/, /^Punched In \(Inactive\)/, /^Staffing Strength/, /^Teamwise Attendance/, /^Daily Average Working Hours/])
      await expect(page.getByRole('heading', { name })).toBeVisible();
    const employees = page.getByRole('heading', { name: /^Employees \(\d+\)$/ });
    await expect(employees).toBeVisible();

    await page.getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Punched In' }).click();
    const table = page.getByRole('table', { name: 'Employees and their punch status today' });
    for (const text of await table.locator('tbody tr').allInnerTexts()) if (!text.includes('No employees match')) expect(text).toContain('Punched In');

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Attendance Status' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^attendance-status-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  test('live location: search narrows the list and the timeline link opens that person', async ({ page }) => {
    const live = (await (await page.request.get('/api/v1/dashboard/live')).json()) as LiveDTO;
    const someone = live.rows.find((r) => r.lastLocation) ?? live.rows[0]!;
    await page.goto('/dashboard/live-location');
    await expect(page.getByRole('heading', { name: /^Employees \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole('region', { name: /^Map of last known locations/ })).toBeVisible();
    await page.getByLabel('Search employees by name, ID or phone').fill(someone.employee.code);
    const list = page.getByRole('list', { name: 'Employees' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText(someone.employee.name);
    await expect(page).toHaveURL(new RegExp(`q=${someone.employee.code}`));
    await list.getByRole('link', { name: `Timeline of ${someone.employee.name}` }).click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/timeline\\?employeeId=${someone.employee.id}`));
    await expect(page.getByRole('heading', { name: someone.employee.name, level: 2 })).toBeVisible();
  });

  test('timeline: metrics, stops and playback for a past day', async ({ page }) => {
    const { person, day, timeline } = await employeeWithRoute(page.request);
    await page.goto(`/dashboard/timeline?employeeId=${person.id}&date=${day}`);
    await expect(page.getByRole('heading', { name: person.name, level: 2 })).toBeVisible();
    await expect(page.getByText(`${timeline.metrics.distanceKm} km`).first()).toBeVisible();
    const events = page.getByRole('list', { name: 'Day timeline' });
    await expect(events.getByRole('listitem').filter({ hasText: /Stop \d+: Halt/ }).first()).toBeVisible();
    await expect(events).toContainText('Punch In');

    await page.getByRole('button', { name: 'Next stop' }).click();
    await expect(page.getByText(/^Stop 1 of \d+$/)).toBeVisible();
    await expect(events.getByRole('button', { pressed: true })).toHaveCount(1);

    await page.getByRole('button', { name: 'Play' }).click();
    const slider = page.getByRole('slider', { name: 'Playback position' });
    await expect(slider).toBeVisible();
    await page.getByRole('button', { name: 'Pause' }).click().catch(() => undefined); // short routes may finish first
    await page.getByRole('button', { name: 'Stop playback' }).click();
    await expect(slider).toHaveCount(0);
  });

  test('card view: the battery filter only keeps matching cards', async ({ page }) => {
    await page.goto('/dashboard/card-view');
    await expect(page.getByRole('heading', { name: /^Employees \(\d+\)$/ })).toBeVisible();
    await page.getByRole('combobox', { name: 'Battery' }).click();
    await page.getByRole('option', { name: 'Above 50%' }).click();
    await expect(page).toHaveURL(/battery=high/);
    for (const text of await page.getByRole('article').allInnerTexts()) expect(text).toMatch(/Battery\s*(5[1-9]|[6-9]\d|100)%/);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page).not.toHaveURL(/battery=/);
  });

  test('compliance: view the people with bad settings yesterday and remind them', async ({ page }) => {
    await page.goto('/dashboard/compliance');
    const card = page.locator('section', { has: page.getByRole('heading', { name: 'No of People having bad location settings yesterday' }) });
    const count = Number(await card.locator('p.text-3xl').innerText());
    expect(count).toBeGreaterThan(0); // seeded
    await card.getByRole('button', { name: 'View Names' }).click();
    await expect(page.getByRole('heading', { name: `Compliance Status (${count})` })).toBeVisible();
    await card.getByRole('button', { name: 'Notify All' }).click();
    await toast(page, /Reminder sent|Already reminded/);
    await page.getByRole('button', { name: /Show everyone/ }).click();
    await expect(page.getByRole('heading', { name: /^Compliance Status \((\d+)\)$/ })).not.toHaveText(`Compliance Status (${count})`);
  });

  test('site attendance waits for the Sites module', async ({ page }) => {
    await page.goto('/dashboard/site-attendance');
    await expect(page.getByText('Site Attendance is not built yet')).toBeVisible();
    await expect(page.getByRole('main').getByText(/Clients & Sites/).first()).toBeVisible();
  });

  for (const path of ['/', '/dashboard/live-location', '/dashboard/timeline', '/dashboard/card-view', '/dashboard/compliance']) {
    test(`no serious accessibility violations on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
});

test.describe('dashboard (Marketing Person)', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('sees only themselves, with no download or reminder controls', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Employees (1)' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Employees and their punch status today' })).toContainText('Arjun Nair');
    await expect(page.getByRole('button', { name: 'Attendance Status' })).toHaveCount(0);

    await page.goto('/dashboard/compliance');
    await expect(page.getByRole('heading', { name: 'Compliance Status (1)' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Notify/ })).toHaveCount(0);

    await page.goto('/dashboard/timeline');
    // Opens their own timeline by default.
    await expect(page.getByRole('heading', { name: 'Arjun Nair', level: 2 })).toBeVisible();
  });
});
