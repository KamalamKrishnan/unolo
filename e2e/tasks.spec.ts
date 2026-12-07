import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { AttendanceEmployeeOption, Paginated, TaskDetailDTO, TaskDTO } from '@fieldops/shared';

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
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  const isDecorative = (n: { html: string }) => n.html.includes('data-decorative="avatar"');
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ ...v, nodes: v.id === 'color-contrast' ? v.nodes.filter((n) => !isDecorative(n)) : v.nodes }))
    .filter((v) => v.nodes.length > 0)
    .map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`);
}

/** A unique reference per test and viewport (the E2E database is shared by all projects in a run). */
const ref = (project: string) => `E2E-${project}-${Date.now()}`;

test.describe('tasks (admin)', () => {
  test('create, edit, complete with the device simulator, then delete a task', async ({ page }, info) => {
    const id = ref(info.project.name);
    await page.goto('/tasks/management');
    await page.getByRole('button', { name: 'New Task' }).click();
    const form = page.getByRole('dialog', { name: 'New Task' });
    await form.getByRole('button', { name: 'Create Task' }).click();
    await expect(form.getByText('Choose an employee')).toBeVisible();

    await form.getByRole('combobox', { name: 'Task type' }).click();
    await page.getByRole('option', { name: 'Payment Collection' }).click();
    await form.getByRole('combobox', { name: 'Employee' }).click();
    await page.getByRole('textbox', { name: /search/i }).fill('Kavya');
    // Click the option once it is listed: the employee list can still be loading on a slow machine.
    await page.getByRole('option', { name: /Kavya Iyer/ }).click();
    await expect(form.getByRole('combobox', { name: 'Employee' })).toContainText('Kavya Iyer');
    // Late tonight, so it reads as Not Yet Started for the rest of the day.
    await form.getByLabel('Start time').fill('23:00');
    await form.getByLabel('End time').fill('23:30');
    await form.getByLabel('Address').fill('E2E Demo Site');
    await form.getByLabel('Internal Task ID').fill(id);
    await form.getByRole('button', { name: 'Create Task' }).click();
    await toast(page, 'Task created');

    await page.getByLabel('Search tasks by employee, task type, address or ID').fill(id);
    // Match the new task by its ID: until the search applies, the table can still show a seeded Kavya Iyer task.
    await expect(page.getByRole('row').filter({ hasText: 'Kavya Iyer' }).filter({ hasNotText: id })).toHaveCount(0);
    const row = page.getByRole('row').filter({ hasText: 'Kavya Iyer' }).filter({ hasText: id });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Payment Collection');
    await row.click();
    const drawer = page.getByRole('dialog', { name: 'Payment Collection' });
    await expect(drawer).toContainText(id);
    await expect(drawer).toContainText('11:00 PM – 11:30 PM');

    await drawer.getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit Task' });
    await edit.getByLabel('End time').fill('23:45');
    await edit.getByRole('button', { name: 'Save' }).click();
    // Check the lasting result: the 4-second toast can come and go unseen on a loaded machine.
    await expect(edit).toBeHidden();
    await expect(drawer).toContainText('11:00 PM – 11:45 PM');

    await drawer.getByRole('button', { name: 'Simulate start' }).click();
    await toast(page, 'Task started');
    await expect(drawer).toContainText('In Progress');
    await expect(drawer.getByRole('button', { name: 'Edit' })).toHaveCount(0); // locked once started

    await drawer.getByRole('button', { name: 'Simulate completion' }).click();
    const complete = page.getByRole('dialog', { name: 'Complete task (device simulator)' });
    await complete.getByRole('button', { name: 'Complete Task' }).click();
    await expect(complete.getByText('Amount collected is required')).toBeVisible();
    await complete.getByLabel('Amount collected').fill('2500');
    await complete.getByRole('combobox', { name: 'Payment mode' }).click();
    await page.getByRole('option', { name: 'UPI' }).click();
    await complete.getByRole('button', { name: 'Complete Task' }).click();
    await toast(page, 'Task completed');
    await expect(drawer).toContainText('Completed');
    await expect(drawer.getByRole('region', { name: 'Collection' })).toContainText('2500');
    await expect(drawer.getByRole('region', { name: 'Collection' })).toContainText('UPI');

    await drawer.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: 'Delete this task?' }).getByRole('button', { name: 'Delete' }).click();
    await toast(page, 'Task deleted');
    await expect(page.getByRole('row').filter({ hasText: 'Kavya Iyer' })).toHaveCount(0);
  });

  test('bulk reschedule and reassign the selected tasks', async ({ page, baseURL }, info) => {
    const origin = { Origin: baseURL! };
    const id = ref(info.project.name);
    const people = (await (await page.request.get('/api/v1/tasks/employees?search=Sneha')).json()) as AttendanceEmployeeOption[];
    const day = addDays(todayKey(), 3);
    for (const n of [1, 2]) {
      const r = await page.request.post('/api/v1/tasks', { headers: origin, data: { employeeId: people[0]!.id, date: day, startTime: `0${n + 7}:00`, endTime: `0${n + 7}:30`, internalId: `${id}-${n}` } });
      expect(r.status()).toBe(201);
    }
    await page.goto(`/tasks/management?from=${day}&to=${day}&q=${id}`);
    await expect(page.getByRole('heading', { name: 'Tasks (2)' })).toBeVisible();
    await page.getByRole('checkbox', { name: /select all/i }).check();
    await page.getByRole('button', { name: 'Reschedule' }).click();
    const dlg = page.getByRole('dialog', { name: 'Reschedule Tasks' });
    await dlg.getByLabel('Start time').fill('14:00');
    await dlg.getByLabel('End time').fill('14:45');
    await dlg.getByRole('button', { name: 'Reschedule' }).click();
    await toast(page, '2 tasks rescheduled.');
    // The schedule moved to today (the dialog's default date), so look there.
    await page.goto(`/tasks/management?q=${id}`);
    await expect(page.getByRole('heading', { name: 'Tasks (2)' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Tasks' })).toContainText('2:00 PM – 2:45 PM');

    await page.getByRole('checkbox', { name: /select all/i }).check();
    await page.getByRole('button', { name: 'Reassign' }).click();
    const re = page.getByRole('dialog', { name: 'Reassign Tasks' });
    await re.getByRole('combobox', { name: 'Employee' }).click();
    await page.getByRole('textbox', { name: /search/i }).fill('Zoya');
    await page.getByRole('option', { name: /Zoya Ali/ }).click();
    await re.getByRole('button', { name: 'Reassign' }).click();
    await toast(page, '2 tasks reassigned.');
    await expect(page.getByRole('row').filter({ hasText: 'Zoya Ali' })).toHaveCount(2);
  });

  test('overview shows the status summary, charts and the per-employee table, and filters by date', async ({ page }) => {
    await page.goto('/tasks');
    await expect(page.getByRole('heading', { name: 'Tasks Overview', level: 1 })).toBeVisible();
    for (const name of [/^Task Status/, /^Started on Time/, /^Average Duration/, /^Top Performing Employees/, /^Tasks Overview/, /^Task Distribution/, 'Task Summary'])
      await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible(); // cards; the page title (h1) shares the chart's name
    await expect(page.getByRole('img', { name: /^Tasks per day from/ })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Top performing employees' }).getByRole('listitem').first()).toBeVisible();
    await expect(page.getByRole('table', { name: 'Task summary by employee' })).toBeVisible();
    // Compare with the API for the same default range (last 7 days).
    const api = await (await page.request.get(`/api/v1/tasks/overview?from=${addDays(todayKey(), -6)}&to=${todayKey()}`)).json();
    await expect(page.getByText(`completed · ${api.counts.completed} of ${api.counts.total} tasks`)).toBeVisible();
  });

  test('routes and PJP requests are planned for the second pass, on top of Clients & Sites', async ({ page }) => {
    for (const path of ['/tasks/routes', '/tasks/pjp-requests']) {
      await page.goto(path);
      await expect(page.getByText(/is not built yet/)).toBeVisible();
      await expect(page.getByRole('main').getByText(/Clients & Sites/).first()).toBeVisible();
    }
  });

  test('the dashboard shows today’s task status', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /^Task Status Overview/ })).toBeVisible();
    await expect(page.getByText(/tasks today/)).toBeVisible();
  });

  for (const path of ['/tasks', '/tasks/management']) {
    test(`no serious accessibility violations on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test('no serious accessibility violations in the task drawer and form', async ({ page }) => {
    await page.goto('/tasks/management');
    // A loaded task row (not a loading placeholder).
    await page.locator('tbody tr').filter({ hasText: /Not Yet Started|Delayed|In Progress|Completed/ }).first().click(); // body rows only: the header has "Start Delayed Time"
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await seriousViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'New Task' }).click();
    await expect(page.getByRole('dialog', { name: 'New Task' })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe('tasks (Marketing Person)', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('sees only their own and their team’s tasks, without delete or export, and can start their own task', async ({ page, baseURL }, info) => {
    const today = todayKey();
    const list = (await (await page.request.get(`/api/v1/tasks?from=${today}&to=${today}&pageSize=100`)).json()) as Paginated<TaskDTO>;
    expect(list.data.length).toBeGreaterThan(0);
    for (const t of list.data) expect(t.employee === null ? t.team?.name : t.employee.name).toMatch(/Arjun Nair|North Zone/);

    await page.goto('/tasks/management');
    await expect(page.getByRole('heading', { name: /^Tasks \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download' })).toHaveCount(0);
    await page.getByRole('checkbox', { name: /select all/i }).check();
    await expect(page.getByRole('button', { name: 'Reschedule' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await page.getByRole('checkbox', { name: /select all/i }).uncheck();

    // Their own task for late tonight (each viewport makes its own, as the E2E database is shared).
    const me = ((await (await page.request.get('/api/v1/tasks/employees')).json()) as AttendanceEmployeeOption[]).find((e) => e.self)!;
    const created = await page.request.post('/api/v1/tasks', { headers: { Origin: baseURL! }, data: { employeeId: me.id, date: today, startTime: '23:30', endTime: '23:50', internalId: ref(info.project.name) } });
    expect(created.status()).toBe(201);
    const detail = (await created.json()) as TaskDetailDTO;
    await page.getByLabel('Search tasks by employee, task type, address or ID').fill(detail.internalId!);
    // Click the row only once the search has narrowed the table to that task.
    await page.getByRole('row').filter({ hasText: detail.internalId! }).click();
    const drawer = page.getByRole('dialog', { name: detail.template?.name ?? 'Default task' });
    await drawer.getByRole('button', { name: 'Simulate start' }).click();
    await toast(page, 'Task started');
    await expect(drawer).toContainText('In Progress');
  });
});
