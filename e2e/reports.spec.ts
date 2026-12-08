import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { CustomReportsDTO, ReportDef, ReportOptionsDTO, ReportScheduleDTO } from '@fieldops/shared';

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
/** The download dialog opens on the last 7 days. */
const last7 = () => ({ from: addDays(todayKey(), -6), to: todayKey() });

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`);
}
async function noPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
/** Names are per viewport: the E2E database is shared by all projects. */
const unique = (info: TestInfo, what: string) => `E2E ${what} ${info.project.name}`;
const csvLines = (text: string) => text.replace(/^﻿/, '').split('\r\n').filter(Boolean);

async function downloadFrom(page: Page, click: () => Promise<void>) {
  const download = page.waitForEvent('download');
  await click();
  const file = await download;
  return { name: file.suggestedFilename(), body: await readFile((await file.path())!) };
}

/** Removes this viewport's custom reports, folders and schedules (left behind if an earlier run was interrupted). */
async function purge(page: Page, names: { reports?: string[]; folders?: string[]; schedules?: string[] }) {
  if (names.schedules?.length) {
    const all = (await (await page.request.get('/api/v1/reports/schedules')).json()) as ReportScheduleDTO[];
    for (const s of all.filter((x) => names.schedules!.includes(x.name))) await page.request.delete(`/api/v1/reports/schedules/${s.id}`);
  }
  if (names.reports?.length || names.folders?.length) {
    const data = (await (await page.request.get('/api/v1/reports/custom')).json()) as CustomReportsDTO;
    for (const r of data.reports.filter((x) => names.reports?.includes(x.name))) await page.request.delete(`/api/v1/reports/custom/${r.id}`);
    for (const f of data.folders.filter((x) => names.folders?.includes(x.name))) await page.request.delete(`/api/v1/reports/folders/${f.id}`);
  }
}

async function choose(page: Page, scope: ReturnType<Page['getByRole']>, combobox: string, option: string) {
  await scope.getByRole('combobox', { name: combobox }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

test.describe('reports (admin)', () => {
  test('catalogue: groups, unavailable reports explained, CSV and XLSX match the API', async ({ page }) => {
    await page.goto('/reports');
    const catalogue = (await (await page.request.get('/api/v1/reports/catalogue')).json()) as ReportDef[];
    expect(catalogue.length).toBe(15);
    for (const group of ['Attendance', 'Location', 'Productivity', 'Sales', 'Expenses', 'Leaves']) await expect(page.getByRole('region', { name: group })).toBeVisible();
    const photos = page.getByRole('button', { name: /^Photos Archive/ });
    await expect(photos).toBeDisabled();
    await expect(photos).toContainText('Not available yet');
    await expect(page.getByRole('button', { name: /^Targets/ })).toBeEnabled();
    await noPageOverflow(page);
    expect(await seriousViolations(page)).toEqual([]);

    // Order Reports as CSV: the file is the API's output for the same period.
    await page.getByRole('button', { name: /^Order Reports/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Download Order Reports' });
    await dialog.getByRole('radio', { name: 'CSV' }).check();
    expect(await seriousViolations(page)).toEqual([]);
    const { from, to } = last7();
    const csv = await downloadFrom(page, () => dialog.getByRole('button', { name: 'Download' }).click());
    expect(csv.name).toBe(`order-reports-${from}-to-${to}.csv`);
    const api = await page.request.get(`/api/v1/reports/download?report=orders&from=${from}&to=${to}&format=csv`);
    expect(api.status()).toBe(200);
    const lines = csvLines(csv.body.toString('utf8'));
    expect(lines).toEqual(csvLines(await api.text()));
    expect(lines[0]).toContain('Order Invoice Number,Employee Name,Employee ID,Team,Client Name');
    expect(lines.length).toBeGreaterThan(1); // seeded orders fall in the last 7 days
    await expect(dialog).toBeHidden();

    // Attendance Summary as XLSX: a spreadsheet (zip) named for the period.
    await page.getByRole('button', { name: /^Summary/ }).click();
    const xdialog = page.getByRole('dialog', { name: 'Download Summary' });
    await expect(xdialog.getByRole('radio', { name: 'Excel (XLSX)' })).toBeChecked();
    const xlsx = await downloadFrom(page, () => xdialog.getByRole('button', { name: 'Download' }).click());
    expect(xlsx.name).toBe(`summary-${from}-to-${to}.xlsx`);
    expect(xlsx.body.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(xlsx.body.toString('latin1')).toContain('xl/worksheets/sheet1.xml');
  });

  test('the API validates periods, reports and filters', async ({ page }) => {
    const t = todayKey();
    const get = (q: string) => page.request.get(`/api/v1/reports/download?${q}`);
    const tooLong = await get(`report=location-details&from=${addDays(t, -10)}&to=${t}&format=csv`);
    expect(tooLong.status()).toBe(400);
    expect(JSON.stringify(await tooLong.json())).toContain('Choose at most 7 days for this report');
    const backwards = await get(`report=orders&from=${t}&to=${addDays(t, -1)}&format=csv`);
    expect(JSON.stringify(await backwards.json())).toContain('End date must be on or after the start date');
    expect((await get(`report=nope&from=${t}&to=${t}&format=csv`)).status()).toBe(400);
    expect((await get(`report=orders&from=${t}&to=${t}&format=pdf`)).status()).toBe(400);
    const badStatus = await get(`report=orders&from=${t}&to=${t}&format=csv&status=bogus`);
    expect(JSON.stringify(await badStatus.json())).toContain('Choose statuses from the list');
    // Reports without reliable data say so instead of producing a file.
    const photos = await get(`report=photos-archive&from=${t}&to=${t}&format=csv`);
    expect(photos.status()).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await photos.json())).toContain('archive download (photos bundled by task) is not built yet');
  });

  test('custom reports: folder, chosen columns in order, download, move and delete', async ({ page }, info) => {
    const folderName = unique(info, 'folder');
    const reportName = unique(info, 'orders');
    const cleanUp = () => purge(page, { reports: [reportName], folders: [folderName] });
    await cleanUp();
    try {
      await page.goto('/reports/custom');
      await page.getByRole('button', { name: 'Add folder' }).click();
      const fdialog = page.getByRole('dialog', { name: 'Add folder' });
      await fdialog.getByRole('textbox', { name: 'Folder name' }).fill(folderName);
      await fdialog.getByRole('button', { name: 'Add Folder' }).click();
      await expect(fdialog).toBeHidden();
      const folders = page.getByRole('navigation', { name: 'Report folders' });
      const folderLink = folders.getByRole('button', { name: new RegExp(String.raw`^${folderName} \d+$`) });
      await folderLink.click();

      await page.getByRole('button', { name: 'Create Report' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Create custom report' });
      await dialog.getByRole('textbox', { name: 'Report name' }).fill(reportName);
      await expect(dialog.getByRole('combobox', { name: 'Folder' })).toContainText(folderName);
      await choose(page, dialog, 'Based on', 'Order Reports');
      await dialog.getByRole('button', { name: 'Clear' }).click();
      // Saving without columns is refused with a message.
      await dialog.getByRole('button', { name: 'Create Report' }).click();
      await expect(dialog.getByText('Choose at least one column')).toBeVisible();
      for (const c of ['Order Invoice Number', 'Client Name', 'Sub Total']) await dialog.getByRole('checkbox', { name: c, exact: true }).check();
      await dialog.getByRole('button', { name: 'Move Sub Total up' }).click();
      await expect(dialog.getByRole('list', { name: 'Column order' }).getByRole('listitem')).toHaveText([/^1\. Order Invoice Number/, /^2\. Sub Total/, /^3\. Client Name/]);
      await dialog.getByRole('radio', { name: 'CSV' }).check();
      expect(await seriousViolations(page)).toEqual([]);
      await dialog.getByRole('button', { name: 'Create Report' }).click();
      await expect(dialog).toBeHidden();

      const row = page.getByRole('row').filter({ hasText: reportName });
      await expect(row).toContainText('Order · Order Reports');
      await expect(folderLink).toContainText('1');

      await row.getByRole('button', { name: `Download ${reportName}` }).click();
      const ddialog = page.getByRole('dialog', { name: `Download ${reportName}` });
      await expect(ddialog.getByRole('radio', { name: 'CSV' })).toBeChecked();
      const file = await downloadFrom(page, () => ddialog.getByRole('button', { name: 'Download' }).click());
      expect(file.name).toMatch(/\.csv$/);
      const lines = csvLines(file.body.toString('utf8'));
      expect(lines[0]).toBe('Order Invoice Number,Sub Total,Client Name');
      const { from, to } = last7();
      const full = csvLines(await (await page.request.get(`/api/v1/reports/download?report=orders&from=${from}&to=${to}&format=csv`)).text());
      expect(lines).toHaveLength(full.length);

      // Move to Uncategorised.
      await row.getByRole('button', { name: `Actions for ${reportName}` }).click();
      await page.getByRole('menuitem', { name: 'Move' }).click();
      const mdialog = page.getByRole('dialog', { name: 'Move report' });
      await choose(page, mdialog, 'Folder', 'Uncategorised');
      await mdialog.getByRole('button', { name: 'Move' }).click();
      await expect(mdialog).toBeHidden();
      await expect(page.getByRole('row').filter({ hasText: reportName })).toHaveCount(0);
      await folders.getByRole('button', { name: /^Uncategorised/ }).click();
      await expect(page.getByRole('row').filter({ hasText: reportName })).toBeVisible();
      await noPageOverflow(page);

      // Delete the report, then the folder.
      await page.getByRole('row').filter({ hasText: reportName }).getByRole('button', { name: `Actions for ${reportName}` }).click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      await page.getByRole('dialog', { name: 'Delete custom report?' }).getByRole('button', { name: 'Delete' }).click();
      await expect(page.getByRole('row').filter({ hasText: reportName })).toHaveCount(0);
      await folders.getByRole('button', { name: `Actions for folder ${folderName}` }).click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      await page.getByRole('dialog', { name: 'Delete folder?' }).getByRole('button', { name: 'Delete' }).click();
      await expect(folderLink).toHaveCount(0);
    } finally {
      await cleanUp();
    }
  });

  test('scheduled reports: add, run now, download the run file, pause and delete', async ({ page }, info) => {
    const name = unique(info, 'weekly orders');
    await purge(page, { schedules: [name] });
    try {
      await page.goto('/reports/scheduled');
      await expect(page.getByText('Email delivery is not configured')).toBeVisible();
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Add schedule' });
      await dialog.getByRole('textbox', { name: 'Schedule name' }).fill(name);
      await choose(page, dialog, 'Report', 'Order Reports');
      await choose(page, dialog, 'Frequency', 'Weekly');
      await choose(page, dialog, 'Day of the week', 'Monday');
      await dialog.getByLabel('Time').fill('07:30');
      await expect(dialog.getByRole('combobox', { name: 'Period covered' })).toContainText('Last week');
      await dialog.getByRole('radio', { name: 'CSV' }).check();
      expect(await seriousViolations(page)).toEqual([]);
      await dialog.getByRole('button', { name: 'Add Schedule' }).click();
      await expect(dialog).toBeHidden();

      const row = page.getByRole('row').filter({ hasText: name });
      await expect(row).toContainText('Every Monday at 07:30');
      await expect(row).toContainText('Last week');
      await expect(row).toContainText('CSV');
      const api = ((await (await page.request.get('/api/v1/reports/schedules')).json()) as ReportScheduleDTO[]).find((s) => s.name === name)!;
      expect(api.nextRunAt).not.toBeNull();

      await row.getByRole('button', { name: `Actions for ${name}` }).click();
      await page.getByRole('menuitem', { name: 'Run now' }).click();
      await expect(page.getByText('Report generated').first()).toBeVisible();
      await expect(row).toContainText('Succeeded');

      await row.getByRole('button', { name: `Actions for ${name}` }).click();
      await page.getByRole('menuitem', { name: 'Run history' }).click();
      const drawer = page.getByRole('dialog', { name: `Run history: ${name}` });
      const runs = drawer.getByRole('list', { name: 'Runs' }).getByRole('listitem');
      await expect(runs).toHaveCount(1);
      await expect(runs.first()).toContainText('Run now');
      const file = await downloadFrom(page, () => runs.first().getByRole('button', { name: /^Download the file from/ }).click());
      expect(file.name).toMatch(/\.csv$/);
      const lines = csvLines(file.body.toString('utf8'));
      expect(lines[0]).toContain('Order Invoice Number');
      await drawer.getByRole('button', { name: 'Run Now' }).click();
      await expect(runs).toHaveCount(2);
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();

      await row.getByRole('switch', { name: `Pause ${name}` }).click();
      await expect(row).toContainText('Paused');
      await expect(row.getByRole('switch', { name: `Resume ${name}` })).not.toBeChecked();
      await noPageOverflow(page);

      await row.getByRole('button', { name: `Actions for ${name}` }).click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      await page.getByRole('dialog', { name: 'Delete schedule?' }).getByRole('button', { name: 'Delete' }).click();
      await expect(page.getByRole('row').filter({ hasText: name })).toHaveCount(0);
    } finally {
      await purge(page, { schedules: [name] });
    }
  });
});

test.describe('reports (Marketing Person)', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('downloads only their own and reportees’ data; folders and others’ reports are refused', async ({ page }) => {
    await page.goto('/reports');
    await expect(page.getByRole('region', { name: 'Attendance' })).toBeVisible();
    const opts = (await (await page.request.get('/api/v1/reports/options')).json()) as ReportOptionsDTO;
    const people = new Set(opts.employees.map((e) => e.name));
    expect(people.has('Arjun Nair')).toBe(true);
    expect(people.has('Meera Iyer')).toBe(false);

    const { from, to } = last7();
    const res = await page.request.get(`/api/v1/reports/download?report=attendance-summary&from=${from}&to=${to}&format=csv`);
    expect(res.status()).toBe(200);
    const rows = csvLines(await res.text()).slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(people.has(r.split(',')[0]!)).toBe(true);

    // Filters only narrow their scope: asking for someone outside it yields no rows, never theirs.
    const outsider = await page.request.get(`/api/v1/reports/download?report=attendance-summary&from=${from}&to=${to}&format=csv&employeeId=00000000-0000-4000-8000-000000000000`);
    expect(outsider.status()).toBe(200);
    expect(csvLines(await outsider.text())).toHaveLength(1);

    // Folders need reports:edit; the button is absent and the API refuses.
    await page.goto('/reports/custom');
    await expect(page.getByRole('button', { name: 'Create Report' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add folder' })).toHaveCount(0);
    expect((await page.request.post('/api/v1/reports/folders', { data: { name: 'Not allowed' } })).status()).toBe(403);

    // Schedules list only their own.
    await page.goto('/reports/scheduled');
    const schedules = (await (await page.request.get('/api/v1/reports/schedules')).json()) as ReportScheduleDTO[];
    for (const s of schedules) expect(s.owner).toBe('Arjun Nair');
    await noPageOverflow(page);
    expect(await seriousViolations(page)).toEqual([]);
  });
});
