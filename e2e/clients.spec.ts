import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { ClientDTO, Paginated } from '@fieldops/shared';

async function toastOrResult(page: Page, text: string | RegExp) {
  // Toasts last 4 s; callers also check the lasting result, so a missed toast on a slow machine isn't fatal.
  await page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout: 4000 }).catch(() => undefined);
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`);
}

/** Unique per run and viewport: the E2E database is shared by all projects. */
const uid = (project: string) => `${project}-${Date.now().toString(36)}`;

test.describe('clients & sites (admin)', () => {
  test('create a client with a map pin, edit it, move it to Sites, then delete the site', async ({ page }, info) => {
    const name = `E2E Client ${uid(info.project.name)}`;
    await page.goto('/clients-sites/clients');
    await page.getByRole('button', { name: 'Create Client' }).click();
    const form = page.getByRole('dialog', { name: 'New Client' });
    await form.getByRole('button', { name: 'Create Client' }).click();
    await expect(form.getByText('Name is required', { exact: true })).toBeVisible();
    await expect(form.getByText('Contact name is required')).toBeVisible();

    await form.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    await form.getByLabel('Contact name').fill('Test Contact');
    await form.getByRole('textbox', { name: 'Contact number' }).fill('90000 55555');
    await form.getByLabel('City').fill('Pune');
    await form.getByLabel('Category').fill('Retailer');
    // Place the pin by clicking the map, then check the coordinates were filled in.
    await form.getByRole('region', { name: /click to place the pin/ }).click();
    await expect(form.getByLabel('Latitude')).not.toHaveValue('');
    await form.getByRole('button', { name: 'Create Client' }).click();
    await expect(form).toBeHidden();
    await toastOrResult(page, 'Client created');

    await page.getByLabel(/Search clients/).fill(name);
    const row = page.locator('tbody tr').filter({ hasText: name });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('+91 9000055555');
    await row.click();
    const edit = page.getByRole('dialog', { name: 'Edit Client' });
    await edit.getByLabel('Description').fill('Updated by E2E');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit).toBeHidden();
    await expect(row).toContainText('Updated by E2E');

    await row.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Move to site' }).click();
    const move = page.getByRole('dialog', { name: 'Move this client to Sites?' });
    await move.getByRole('combobox', { name: 'Site type' }).click();
    await page.getByRole('option', { name: 'Warehouse' }).click();
    await move.getByRole('button', { name: 'Move to Sites' }).click();
    await expect(move).toBeHidden();
    await expect(page.locator('tbody tr').filter({ hasText: name })).toHaveCount(0);

    await page.goto(`/clients-sites/sites?q=${encodeURIComponent(name)}`);
    const site = page.locator('tbody tr').filter({ hasText: name });
    await expect(site).toContainText('Warehouse');
    await site.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: 'Delete this site?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('tbody tr').filter({ hasText: name })).toHaveCount(0);
  });

  test('sites convert to geofences and back; purpose chips filter the list', async ({ page }, info) => {
    const name = `E2E Depot ${uid(info.project.name)}`;
    await page.goto('/clients-sites/sites');
    await page.getByRole('button', { name: 'Add Site' }).click();
    const form = page.getByRole('dialog', { name: 'New Site' });
    await form.getByLabel('Site name').fill(name);
    await form.getByLabel('Latitude').fill('18.51');
    await form.getByLabel('Longitude').fill('73.85');
    await form.getByLabel('Radius (metres)').fill('5');
    await form.getByRole('button', { name: 'Create Site' }).click();
    await expect(form.getByText('At least 10 m')).toBeVisible();
    await form.getByLabel('Radius (metres)').fill('150');
    await form.getByRole('button', { name: 'Create Site' }).click();
    await expect(form).toBeHidden();

    await page.getByLabel(/Search sites/).fill(name);
    const row = page.locator('tbody tr').filter({ hasText: name });
    await expect(row).toContainText('150 m');
    // Select all only once the search has narrowed the table to this site.
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await page.getByRole('checkbox', { name: /select all/i }).check();
    await page.getByRole('button', { name: 'Convert to Geofence' }).click();
    const dlg = page.getByRole('dialog', { name: 'Convert this site to a geofence?' });
    await dlg.getByRole('radio', { name: /Territory/ }).check();
    await dlg.getByRole('button', { name: 'Convert' }).click();
    await expect(dlg).toBeHidden();
    await expect(row).toHaveCount(0);

    await page.goto(`/clients-sites/geofences?q=${encodeURIComponent(name)}`);
    const fence = page.locator('tbody tr').filter({ hasText: name });
    await expect(fence).toContainText('Territory');
    await page.getByRole('radio', { name: /Work Restriction/ }).click();
    await expect(page.locator('tbody tr').filter({ hasText: name })).toHaveCount(0);
    await page.getByRole('radio', { name: /Territory/ }).click();
    await expect(fence).toHaveCount(1);
    await fence.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Convert to site' }).click();
    await page.getByRole('dialog', { name: 'Convert this geofence to a site?' }).getByRole('button', { name: 'Convert' }).click();
    await expect(page.locator('tbody tr').filter({ hasText: name })).toHaveCount(0);
    await page.goto(`/clients-sites/sites?q=${encodeURIComponent(name)}`);
    await expect(page.locator('tbody tr').filter({ hasText: name })).toContainText('150 m');
  });

  test('map view lists located clients, notes the rest, and opens details', async ({ page }) => {
    await page.goto('/clients-sites/clients?view=map');
    await expect(page.getByText(/clients without a map position are not shown/)).toBeVisible();
    const list = page.getByRole('list', { name: 'clients on the map' });
    await expect(list.getByRole('button').first()).toBeVisible();
    await page.getByLabel('Find clients on the map').fill('Bluebell');
    const first = list.getByRole('button').first();
    await expect(first).toContainText('Bluebell');
    await first.click();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    const picked = (await first.locator('span').first().innerText()).trim();
    await page.getByRole('button', { name: 'Open selected' }).click();
    await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(picked);
  });

  test('filters by category and exports the filtered list as CSV', async ({ page }) => {
    await page.goto('/clients-sites/clients');
    await expect(page.getByRole('heading', { name: /^Clients \(\d+\)$/ })).toBeVisible();
    await page.getByRole('button', { name: /^Filter clients/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Filter clients' });
    await drawer.getByRole('button', { name: 'Category' }).click();
    await page.getByRole('option', { name: 'Pharmacy' }).getByRole('checkbox').check();
    await page.keyboard.press('Escape');
    await drawer.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('button', { name: 'Filter clients (1 active)' })).toBeVisible();
    const rows = page.locator('tbody tr');
    await expect(rows.first()).toContainText('Pharmacy');
    for (const text of await rows.allInnerTexts()) expect(text).toContain('Pharmacy');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download clients as CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^clients-.*\.csv$/);
  });

  for (const path of ['/clients-sites/clients', '/clients-sites/sites', '/clients-sites/geofences']) {
    test(`no serious accessibility violations on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('tbody tr').first()).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test('no serious accessibility violations in the client form', async ({ page }) => {
    await page.goto('/clients-sites/clients');
    await page.getByRole('button', { name: 'Create Client' }).click();
    await expect(page.getByRole('dialog', { name: 'New Client' })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe('clients & sites (Marketing Person)', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('sees only visible clients, read-only unless they created it, without delete or export', async ({ page, baseURL }, info) => {
    const list = (await (await page.request.get('/api/v1/clients?pageSize=100')).json()) as Paginated<ClientDTO>;
    expect(list.total).toBeGreaterThan(0);
    for (const c of list.data) expect(['everyone', 'teams', 'employees']).toContain(c.visibility);

    await page.goto('/clients-sites/clients');
    await expect(page.getByRole('heading', { name: `Clients (${list.total})` })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download clients as CSV' })).toHaveCount(0);
    // A client the admin created opens view-only.
    const theirs = list.data.find((c) => !c.editable)!;
    await page.getByLabel(/Search clients/).fill(theirs.name);
    // Exact name: search matches word by word, so "Cedar Medicals 6" also finds "Cedar Medicals 61".
    await page.locator('tbody tr').filter({ has: page.getByText(theirs.name, { exact: true }) }).click();
    const view = page.getByRole('dialog', { name: theirs.name });
    await expect(view).toContainText('View only');
    await expect(view.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await view.getByRole('button', { name: 'Close' }).last().click();

    // Their own client: editable, and no Delete in its menu.
    const name = `E2E Rep Client ${uid(info.project.name)}`;
    const created = await page.request.post('/api/v1/clients', { headers: { Origin: baseURL! }, data: { name, contactName: 'Rep Contact' } });
    expect(created.status()).toBe(201);
    await page.getByLabel(/Search clients/).fill(name);
    const row = page.locator('tbody tr').filter({ hasText: name });
    await row.getByRole('button', { name: `Actions for ${name}` }).click();
    await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
  });
});
