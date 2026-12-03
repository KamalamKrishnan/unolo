import { expect, test, type Page } from '@playwright/test';

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function toast(page: Page, text: string | RegExp) {
  await expect(page.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
}

test.describe('settings', () => {
  test('account: change timezone with the searchable picker, then restore it', async ({ page }) => {
    await page.goto('/settings');
    const tz = page.getByRole('combobox', { name: 'Timezone', exact: true });
    await expect(tz).toContainText('Asia/Kolkata');
    await tz.click();
    await page.getByRole('textbox', { name: 'Search timezones' }).fill('dubai');
    await page.keyboard.press('Enter');
    await expect(tz).toContainText('Asia/Dubai');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await toast(page, 'Account settings saved');
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Timezone', exact: true })).toContainText('Asia/Dubai');
    await page.getByRole('combobox', { name: 'Timezone', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search timezones' }).fill('kolkata');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await toast(page, 'Account settings saved');
  });

  test('account: upload a logo, see it in the sidebar, then remove it', async ({ page }) => {
    await page.goto('/settings');
    await page.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG_1x1 });
    await toast(page, 'Logo updated');
    await expect(page.getByRole('img', { name: 'Current company logo' })).toBeVisible();
    await page.getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('dialog', { name: 'Remove the company logo?' }).getByRole('button', { name: 'Remove' }).click();
    await toast(page, 'Logo removed');
    await expect(page.getByRole('img', { name: 'Current company logo' })).toHaveCount(0);
  });

  test('account: rejects a file that is too large', async ({ page }) => {
    await page.goto('/settings');
    await page.locator('input[type=file]').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(300 * 1024, 1) });
    await expect(page.getByRole('alert').filter({ hasText: 'The limit is 250 KB' })).toBeVisible();
  });

  test('modules: turning a module off hides it from the sidebar', async ({ page }) => {
    await page.goto('/settings/modules');
    const targets = page.getByRole('switch', { name: 'Targets module' });
    await expect(targets).toBeChecked();
    try {
      await targets.click();
      await page.getByRole('dialog', { name: 'Turn off Targets?' }).getByRole('button', { name: 'Turn off' }).click();
      await toast(page, 'Targets turned off');
      await page.goto('/');
      if ((page.viewportSize()?.width ?? 1440) < 768) await page.getByRole('button', { name: 'Open navigation' }).click();
      await expect(page.getByRole('complementary', { name: 'Main navigation' }).last().getByRole('link', { name: 'Targets' })).toHaveCount(0);
      await page.goto('/targets');
      await expect(page.getByText("You don't have access to this page")).toBeVisible();
    } finally {
      await page.goto('/settings/modules');
      const sw = page.getByRole('switch', { name: 'Targets module' });
      if (!(await sw.isChecked())) {
        await sw.click();
        await toast(page, 'Targets turned on');
      }
    }
  });

  test('custom field appears on the employee form, then is deleted', async ({ page }) => {
    const name = `E2E field ${uid()}`;
    await page.goto('/settings/custom-fields');
    await page.getByRole('button', { name: 'Add' }).click();
    const modal = page.getByRole('dialog', { name: 'Add Custom Field (Employees)' });
    await modal.getByLabel(/^Field name/).fill(name);
    await modal.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Field added');

    await page.goto('/organization/employees/new');
    await page.getByRole('button', { name: 'Custom Fields' }).click();
    await expect(page.getByLabel(name)).toBeVisible();
    await page.getByRole('link', { name: 'Back to employees' }).click();

    await page.goto('/settings/custom-fields');
    await page.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: /Delete “/ }).getByRole('button', { name: 'Delete' }).click();
    await toast(page, 'Field deleted');
  });

  test('site type: validation and create', async ({ page }) => {
    await page.goto('/settings/site-types');
    await page.getByRole('button', { name: 'Add Site Type' }).click();
    const modal = page.getByRole('dialog', { name: 'Add Site Type' });
    await modal.getByLabel(/^Enter Site Type/).fill('ab');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal.getByText('Use at least 3 characters')).toBeVisible();
    const name = `Depot ${uid()}`;
    await modal.getByLabel(/^Enter Site Type/).fill(name);
    await modal.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Site type added');
    await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
  });

  test('expense category with limits, toggle advances', async ({ page }) => {
    const name = `Parking ${uid()}`;
    await page.goto('/settings/expense');
    await page.getByRole('button', { name: 'Create Category' }).click();
    const modal = page.getByRole('dialog', { name: 'Create Category' });
    await modal.getByLabel(/^Category name/).fill(name);
    await modal.getByLabel('Limit per claim').fill('500');
    await modal.getByLabel('Monthly limit per employee').fill('100');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal.getByText('Monthly limit must be at least the per-claim limit')).toBeVisible();
    await modal.getByLabel('Monthly limit per employee').fill('3000');
    await modal.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Category created');
    const sw = page.getByRole('switch', { name: `${name}: enable for advances` });
    await sw.click();
    await expect(sw).toBeChecked();
  });

  test('leaves: create a leave type and a policy that uses it', async ({ page }) => {
    const type = `Study Leave ${uid()}`;
    await page.goto('/settings/leaves-holidays');
    await page.getByRole('button', { name: 'Create New' }).click();
    const lt = page.getByRole('dialog', { name: 'Create Leave Type' });
    await lt.getByLabel(/^Leave type/).fill(type);
    await lt.getByRole('button', { name: 'Submit' }).click();
    await toast(page, 'Leave type created');

    await page.getByRole('tab', { name: /Leave Policy/ }).click();
    await page.getByRole('button', { name: 'Create New' }).click();
    const lp = page.getByRole('dialog', { name: 'Create Leave Policy' });
    const policy = `Policy ${uid()}`;
    await lp.getByLabel(/^Policy name/).fill(policy);
    await lp.getByRole('button', { name: 'Save' }).click();
    await expect(lp.getByText('Add at least one leave type')).toBeVisible();
    await lp.getByRole('button', { name: 'Add leave type' }).click();
    await lp.getByRole('combobox', { name: 'Leave type, row 1' }).click();
    await page.getByRole('option', { name: type }).click();
    await lp.getByLabel('Days per year, row 1').fill('5');
    await lp.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Leave policy created');
    await expect(page.getByRole('row', { name: new RegExp(policy) })).toContainText(`${type} (5)`);
  });

  test('task template: build a form, save, and see it in the list', async ({ page }) => {
    const name = `Audit ${uid()}`;
    await page.goto('/settings/tasks');
    await page.getByRole('button', { name: 'Create Task Template' }).click();
    await page.getByLabel(/^Task name/).fill(name);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Add at least one field')).toBeVisible();
    await page.getByRole('button', { name: 'Number' }).click();
    await page.getByLabel('Field 1 name').fill('Units counted');
    await page.getByRole('button', { name: 'Dropdown' }).click();
    await page.getByLabel('Field 2 name').fill('Outcome');
    await page.getByRole('button', { name: 'Save' }).click();
    await toast(page, 'Task template created');
    await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('2 fields');
  });

  test('API token: shown once, then revoked', async ({ page }) => {
    const name = `CI key ${uid()}`;
    await page.goto('/settings/api-tokens');
    await page.getByRole('button', { name: 'Create New Key' }).click();
    const modal = page.getByRole('dialog', { name: 'Create New Key' });
    await modal.getByLabel(/^Key name/).fill(name);
    await modal.getByLabel('Organization').check();
    await modal.getByRole('button', { name: 'Create key' }).click();
    const shown = page.getByRole('dialog', { name: 'Copy your new key' });
    await expect(shown.getByRole('textbox', { name: 'New API key' })).toHaveValue(/^fo_live_/);
    const key = await shown.getByRole('textbox', { name: 'New API key' }).inputValue();
    await shown.getByRole('button', { name: 'Done' }).click();

    const res = await page.request.get('/api/v1/employees', { headers: { Authorization: `Bearer ${key}` } });
    expect(res.status()).toBe(200);

    const row = page.getByRole('row', { name: new RegExp(name) });
    await row.getByRole('button', { name: 'Revoke' }).click();
    await page.getByRole('dialog', { name: /Revoke “/ }).getByRole('button', { name: 'Revoke' }).click();
    await toast(page, 'Key revoked');
    const after = await page.request.get('/api/v1/employees', { headers: { Authorization: `Bearer ${key}` } });
    expect(after.status()).toBe(401);
  });
});
