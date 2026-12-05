import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { OrderDetailDTO, OrderKpisDTO, OrderListDTO, OrderSkuListDTO, Paginated, OrderSummaryRowDTO, ReceiptTemplateDTO, TaskDetailDTO, TeamOrderSettingsDTO } from '@fieldops/shared';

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
/** The Orders page opens on yesterday → today. */
const defaultRange = () => `from=${addDays(todayKey(), -1)}&to=${todayKey()}`;
const inr = (v: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(Number(v));

async function toastOrResult(page: Page, text: string | RegExp) {
  // Toasts last 4 s; callers also check the lasting result, so a missed toast on a slow machine isn't fatal.
  await page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout: 4000 }).catch(() => undefined);
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`);
}

/** Unique per run and viewport: the E2E database is shared by all projects. */
const uid = (project: string) => `${project}-${Date.now().toString(36)}`.toUpperCase();

/** Places an order through the development simulator, as the mobile app would. */
async function simulate(page: Page, body: object = {}) {
  const res = await page.request.post('/api/v1/orders/simulate', { data: body });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as OrderDetailDTO;
}
async function employeeId(page: Page, name: string) {
  const opts = (await (await page.request.get('/api/v1/orders/options')).json()) as { employees: { id: string; name: string }[] };
  return opts.employees.find((e) => e.name.startsWith(name))!.id;
}
async function openOrder(page: Page, invoice: string) {
  await page.goto('/orders/list');
  await page.getByLabel(/Search orders/).fill(invoice);
  const row = page.locator('tbody tr').filter({ hasText: invoice });
  await expect(row).toHaveCount(1);
  await row.click();
  const drawer = page.getByRole('dialog', { name: invoice });
  await expect(drawer).toBeVisible();
  return { row, drawer };
}

test.describe('orders & products (admin)', () => {
  test('add a product with validation, edit it, export it, then delete it', async ({ page }, info) => {
    const code = `E2E-${uid(info.project.name)}`;
    await page.goto('/orders/products');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Add Product' });
    await form.getByRole('button', { name: 'Add Product' }).click();
    await expect(form.getByText('SKU ID is required')).toBeVisible();

    await form.getByRole('textbox', { name: 'SKU Name' }).fill(`E2E Juice ${code}`);
    await form.getByRole('textbox', { name: 'SKU ID' }).fill(code);
    await form.getByRole('combobox', { name: 'Category' }).fill('E2E Drinks');
    await form.getByRole('textbox', { name: 'List Price' }).fill('49.5');
    // Tax % is required once tax applies.
    await form.getByRole('switch', { name: 'Tax applicable' }).click();
    await form.getByRole('button', { name: 'Add Product' }).click();
    await expect(form.getByText('Enter a tax % above 0')).toBeVisible();
    await form.getByRole('textbox', { name: 'Tax %' }).fill('12');
    await form.getByRole('button', { name: 'Add Product' }).click();
    await expect(form).toBeHidden();
    await toastOrResult(page, 'Product added');

    await page.getByLabel(/Search products/).fill(code);
    const row = page.locator('tbody tr').filter({ hasText: code });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('₹49.50');
    await expect(row).toContainText('12%');

    // A duplicate SKU ID (any case) is refused on the field.
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const dup = page.getByRole('dialog', { name: 'Add Product' });
    await dup.getByRole('textbox', { name: 'SKU Name' }).fill('Duplicate');
    await dup.getByRole('textbox', { name: 'SKU ID' }).fill(code.toLowerCase());
    await dup.getByRole('textbox', { name: 'List Price' }).fill('1');
    await dup.getByRole('button', { name: 'Add Product' }).click();
    await expect(dup.getByText('Already used')).toBeVisible();
    await dup.getByRole('button', { name: 'Cancel' }).click();

    await row.click();
    const edit = page.getByRole('dialog', { name: 'Edit Product' });
    await edit.getByRole('textbox', { name: 'List Price' }).fill('55');
    await edit.getByRole('switch', { name: 'Discount applicable' }).click();
    await edit.getByRole('textbox', { name: 'Max Discount Rate %' }).fill('5');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit).toBeHidden();
    await expect(row).toContainText('₹55.00');
    await expect(row).toContainText('5%');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download products as CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^products-.*\.csv$/);
    const csv = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8');
    expect(csv).toContain(`E2E Juice ${code},${code},,E2E Drinks,55.00,Yes,12.00,Yes,5.00`);

    await row.getByRole('button', { name: `Actions for E2E Juice ${code}` }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: 'Delete this product?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('tbody tr').filter({ hasText: code })).toHaveCount(0);
  });

  test('a simulated order appears with its totals; approve it and view the receipt', async ({ page }) => {
    await page.goto('/orders/list');
    await page.getByRole('button', { name: 'Simulate order' }).click();
    const modal = page.getByRole('dialog', { name: /Simulate order/ });
    await modal.getByRole('button', { name: 'Place Order' }).click();
    await expect(modal.getByText('Choose an employee')).toBeVisible();
    await modal.getByRole('combobox', { name: 'Employee' }).click();
    await page.getByRole('option', { name: /^Kavya/ }).click();
    await modal.getByRole('button', { name: 'Place Order' }).click();
    await expect(modal).toBeHidden();

    // The new order opens in the drawer.
    const drawer = page.getByRole('dialog', { name: /^INV-\d{6}$/ });
    await expect(drawer).toBeVisible();
    const invoice = (await drawer.getByRole('heading').first().innerText()).trim();
    const order = (await (await page.request.get(`/api/v1/orders?${defaultRange()}&search=${invoice}`)).json()) as OrderListDTO;
    const o = order.data[0]!;
    await expect(drawer).toContainText('Pending');
    await expect(drawer).toContainText(inr(o.total));
    await expect(drawer).toContainText(o.employee.name);

    await drawer.getByRole('button', { name: 'Approve' }).click();
    await expect(drawer).toContainText('Approved');
    await expect(drawer.getByRole('button', { name: 'Approve' })).toBeHidden();

    await drawer.getByRole('button', { name: 'View Receipt' }).click();
    const receipt = page.getByRole('dialog', { name: `Receipt ${invoice}` });
    await expect(receipt.getByRole('article', { name: 'Receipt' })).toContainText(`Invoice ${invoice}`);
    await expect(receipt).toContainText(o.client.name);
    await expect(receipt).toContainText('Balance Due');
    await expect(receipt.getByRole('button', { name: 'Print' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(receipt).toBeHidden();
    await page.keyboard.press('Escape');

    const row = page.locator('tbody tr').filter({ hasText: invoice });
    await expect(row).toContainText('Approved');
  });

  test('reject needs a reason; cancelling keeps the order out of totals', async ({ page }) => {
    const kavya = await employeeId(page, 'Kavya');
    const a = await simulate(page, { employeeId: kavya });
    const { drawer } = await openOrder(page, a.invoiceNumber);
    await drawer.getByRole('button', { name: 'Reject' }).click();
    const reject = page.getByRole('dialog', { name: `Reject ${a.invoiceNumber}?` });
    await reject.getByRole('button', { name: 'Reject Order' }).click();
    await expect(reject.getByText('Give a reason for rejecting')).toBeVisible();
    await reject.getByRole('textbox', { name: 'Reason' }).fill('Out of stock');
    await reject.getByRole('button', { name: 'Reject Order' }).click();
    await expect(reject).toBeHidden();
    await expect(drawer).toContainText('Rejected');
    await expect(drawer).toContainText('Out of stock');
    await expect(drawer.getByRole('button', { name: 'Cancel Order' })).toBeHidden();
    await page.keyboard.press('Escape');

    const b = await simulate(page, { employeeId: kavya });
    const before = ((await (await page.request.get(`/api/v1/orders?${defaultRange()}`)).json()) as OrderListDTO).totals;
    const opened = await openOrder(page, b.invoiceNumber);
    await opened.drawer.getByRole('button', { name: 'Cancel Order' }).click();
    const cancel = page.getByRole('dialog', { name: `Cancel ${b.invoiceNumber}?` });
    await cancel.getByRole('button', { name: 'Cancel Order' }).click();
    await expect(cancel).toBeHidden();
    await expect(opened.drawer).toContainText('Cancelled');
    const after = ((await (await page.request.get(`/api/v1/orders?${defaultRange()}`)).json()) as OrderListDTO).totals;
    expect(after.quantity).toBe(before.quantity - b.quantity);
  });

  test('SKU Details, status filter and totals match the API; orders export as CSV', async ({ page }) => {
    await page.goto('/orders/list');
    const api = (await (await page.request.get(`/api/v1/orders?${defaultRange()}&status=pending`)).json()) as OrderListDTO;
    await page.getByRole('button', { name: /^Filter orders/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Filter orders' });
    await drawer.getByRole('button', { name: 'Order Status' }).click();
    await page.getByRole('option', { name: 'Pending' }).getByRole('checkbox').check();
    await page.keyboard.press('Escape');
    await drawer.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('heading', { name: `Orders (${api.total})` })).toBeVisible();
    expect(api.total).toBeGreaterThan(0);
    await expect(page.locator('tbody tr').filter({ hasText: 'INV-' }).first()).toBeVisible();
    for (const text of await page.locator('tbody tr').allInnerTexts()) expect(text).toContain('Pending');
    await expect(page.getByText(`Total Quantity ${api.totals.quantity}`)).toBeVisible();
    await expect(page.getByText(`Total Value ${inr(api.totals.value)}`)).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download orders as CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^orders-.*\.csv$/);
    const csv = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8');
    expect(csv.split('\r\n')[0]).toContain('Order Invoice Number');
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(api.total + 1);

    const sku = (await (await page.request.get(`/api/v1/orders/sku?${defaultRange()}&status=pending`)).json()) as OrderSkuListDTO;
    await page.getByRole('radio', { name: 'SKU Details' }).click();
    await expect(page.getByRole('heading', { name: `Orders (${sku.total})` })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'SKU Name' })).toBeVisible();
    await expect(page.getByText(`Total Quantity ${sku.totals.quantity}`)).toBeVisible();
    // A line opens its order.
    await page.locator('tbody tr').filter({ hasText: 'INV-' }).first().click();
    await expect(page.getByRole('dialog', { name: /^INV-\d{6}$/ })).toBeVisible();
  });

  test('overview figures match the API; the summary exports', async ({ page }) => {
    await page.goto('/orders');
    const k = (await (await page.request.get('/api/v1/orders/overview/kpis')).json()) as OrderKpisDTO;
    const card = page.getByRole('region', { name: "Today's Orders" });
    await expect(card).toContainText(String(k.today.orders));
    await expect(card).toContainText(`${k.yesterday.orders} Yesterday`);
    await expect(page.getByText(`${inr(k.yesterday.value)} Yesterday`)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Top performing products' }).getByRole('listitem').first()).toBeVisible();

    await page.getByRole('combobox', { name: 'Orders overview metric' }).click();
    await page.getByRole('option', { name: 'Order Value' }).click();
    await expect(page.getByRole('img', { name: /^Order Value per day/ })).toBeVisible();

    const from = addDays(todayKey(), -6);
    const summary = (await (await page.request.get(`/api/v1/orders/overview/summary?from=${from}&to=${todayKey()}`)).json()) as Paginated<OrderSummaryRowDTO>;
    await expect(page.getByRole('heading', { name: new RegExp(`^Orders Summary \\(${summary.total}\\)`) })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Orders summary by product' }).locator('tbody tr').first()).toContainText(summary.data[0]!.name);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download orders summary as CSV' }).click();
    expect((await download).suggestedFilename()).toMatch(/^orders-summary-.*\.csv$/);
  });

  test('receipt template: edit and save the title, then reset to default', async ({ page }, info) => {
    const title = `E2E RECEIPT ${uid(info.project.name)}`;
    await page.goto('/orders/receipt-template');
    await page.getByRole('button', { name: 'Edit receipt title' }).click();
    const modal = page.getByRole('dialog', { name: 'Edit receipt title' });
    await modal.getByRole('textbox', { name: 'Receipt title' }).fill('');
    await modal.getByRole('button', { name: 'Done' }).click();
    await expect(modal.getByText('Receipt title is required')).toBeVisible();
    await modal.getByRole('textbox', { name: 'Receipt title' }).fill(title);
    await modal.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Unsaved changes')).toBeHidden();
    await page.reload();
    await expect(page.getByRole('article', { name: 'Receipt' })).toContainText(title);

    await page.getByRole('button', { name: 'Reset to Default' }).click();
    await page.getByRole('dialog', { name: 'Reset the receipt template?' }).getByRole('button', { name: 'Reset to Default' }).click();
    await expect(page.getByRole('article', { name: 'Receipt' })).not.toContainText(title);
    const t = (await (await page.request.get('/api/v1/orders/receipt-template')).json()) as ReceiptTemplateDTO;
    expect(t).toMatchObject({ title: 'RECEIPT', isDefault: true });
  });

  test('settings: a team setting saves at once and is enforced; copy validates; OTP and recipients are unavailable', async ({ page }) => {
    await page.goto('/settings/orders');
    await expect(page.getByRole('combobox', { name: 'OTP verification' })).toBeDisabled();
    await expect(page.getByRole('combobox', { name: 'Custom recipients' })).toBeDisabled();
    await expect(page.getByText('Unavailable: OTP needs SMS, which isn’t configured.')).toBeVisible();

    const teams = (await (await page.request.get('/api/v1/settings/orders')).json()) as TeamOrderSettingsDTO[];
    const team = teams.find((t) => t.team.name === 'East Zone')!;
    const original = { collectionEnabled: team.collectionEnabled, discountAllowed: team.discountAllowed, onlyFromTasks: team.onlyFromTasks };
    try {
      await page.getByRole('combobox', { name: 'Assigning To' }).click();
      await page.getByRole('option', { name: 'East Zone' }).click();
      await page.getByRole('combobox', { name: 'Collection module' }).click();
      await page.getByRole('option', { name: 'Disable' }).click();
      await expect(page.getByRole('combobox', { name: 'Collection module' })).toHaveText(/Disable/);
      await expect
        .poll(async () => ((await (await page.request.get('/api/v1/settings/orders')).json()) as TeamOrderSettingsDTO[]).find((t) => t.team.id === team.team.id)!.collectionEnabled)
        .toBe(false);

      // The order API now refuses collections from East Zone employees.
      const opts = (await (await page.request.get('/api/v1/orders/options')).json()) as { employees: { id: string }[] };
      const east = await page.request.get(`/api/v1/employees?teamId=${team.team.id}&pageSize=10`);
      const eastIds = new Set(((await east.json()) as { data: { id: string }[] }).data.map((e) => e.id));
      const someone = opts.employees.find((e) => eastIds.has(e.id))!;
      for (let i = 0; i < 3; i++) expect((await simulate(page, { employeeId: someone.id })).payments).toEqual([]);

      await page.getByRole('button', { name: 'Copy Team Settings' }).click();
      const copy = page.getByRole('dialog', { name: 'Copy Team Settings' });
      await copy.getByRole('button', { name: 'Copy Settings' }).click();
      await expect(copy.getByText('Choose at least one team')).toBeVisible();
      await copy.getByRole('button', { name: 'Cancel' }).click();
    } finally {
      await page.request.put(`/api/v1/settings/orders/${team.team.id}`, { data: original });
    }
  });

  test('a task drawer lists the orders placed from it', async ({ page }) => {
    // Seeded orders link to completed tasks; find one placed in the last week.
    const list = (await (await page.request.get(`/api/v1/orders?from=${addDays(todayKey(), -6)}&to=${todayKey()}&pageSize=100`)).json()) as OrderListDTO;
    const linked = list.data.find((o) => o.task);
    expect(linked, 'a seeded order linked to a task').toBeTruthy();
    const task = (await (await page.request.get(`/api/v1/tasks/${linked!.task!.id}`)).json()) as TaskDetailDTO;
    await page.goto(`/tasks/management?from=${task.date}&to=${task.date}`);
    expect(task.internalId, 'seeded tasks have an Internal Task ID').toBeTruthy();
    await page.getByLabel(/Search tasks/).fill(task.internalId!);
    // Wait for the search to narrow the table before clicking (an earlier row may be another task).
    const rows = page.locator('tbody tr');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(task.internalId!);
    await rows.first().click();
    const section = page.getByRole('region', { name: 'Orders from this task' });
    await expect(section).toContainText(linked!.invoiceNumber);
  });

  for (const path of ['/orders', '/orders/list', '/orders/products', '/orders/receipt-template', '/settings/orders']) {
    test(`no serious accessibility violations on ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test('no serious accessibility violations in the order drawer and product form', async ({ page }) => {
    await page.goto('/orders/list');
    await page.locator('tbody tr').filter({ hasText: 'INV-' }).first().click();
    await expect(page.getByRole('dialog', { name: /^INV-\d{6}$/ })).toBeVisible();
    await page.waitForTimeout(400);
    expect(await seriousViolations(page)).toEqual([]);
    await page.goto('/orders/products');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Add Product' })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe('orders & products (Marketing Person)', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('sees only their own orders, products read-only, no export or approval; can cancel their own pending order', async ({ page }) => {
    await page.goto('/orders/list');
    await expect(page.locator('tbody tr').filter({ hasText: 'INV-' }).first()).toBeVisible();
    for (const text of await page.locator('tbody tr').allInnerTexts()) expect(text).toContain('Arjun Nair');
    await expect(page.getByRole('button', { name: /Download orders/ })).toHaveCount(0);

    // Placed as themselves through the simulator, then cancelled from the drawer.
    const mine = await simulate(page, {});
    expect(mine.employee.name).toBe('Arjun Nair');
    const { drawer } = await openOrder(page, mine.invoiceNumber);
    await expect(drawer.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Cancel Order' }).click();
    await page.getByRole('dialog', { name: `Cancel ${mine.invoiceNumber}?` }).getByRole('button', { name: 'Cancel Order' }).click();
    await expect(drawer).toContainText('Cancelled');
    await page.keyboard.press('Escape');

    await page.goto('/orders/products');
    await expect(page.locator('tbody tr').filter({ hasText: 'DEMO-SKU' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Download products/ })).toHaveCount(0);
    await page.locator('tbody tr').filter({ hasText: 'DEMO-SKU' }).first().click();
    const view = page.getByRole('dialog');
    await expect(view).toContainText('View only.');
    await expect(view.getByRole('textbox', { name: 'SKU Name' })).toBeDisabled();
    await page.keyboard.press('Escape');

    // No receipt template editing and no Settings → Orders.
    await expect(page.getByRole('link', { name: 'Receipt Template' })).toHaveCount(0);
    expect((await page.request.put('/api/v1/orders/receipt-template', { data: { title: 'X', companyName: 'Y' } })).status()).toBe(403);
    expect((await page.request.get('/api/v1/settings/orders')).status()).toBe(403);
  });
});
