import { expect, test, type Page } from '@playwright/test';

/** Unique per run and per project, because the E2E database persists between runs. */
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

async function fillEmployeeBasics(page: Page, first: string, last: string, email: string) {
  await page.getByLabel(/^First name/).fill(first);
  await page.getByLabel(/^Last name/).fill(last);
  await page.getByLabel(/^Phone/).fill('98765 43210');
  await page.getByLabel(/^Email address/).fill(email);
}

test.describe('organization: employees', () => {
  test('add an employee with login → invite link → appears in list → edit → delete', async ({ page }) => {
    const id = uid();
    const email = `e2e.${id}@example.com`;
    await page.goto('/organization/employees');
    await page.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('heading', { name: 'New employee' })).toBeVisible();

    // Validation first
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('First name is required')).toBeVisible();

    await fillEmployeeBasics(page, 'Test', `Person${id}`, email);
    await expect(page.getByText('4/45')).toBeVisible(); // live character counter for "Test"
    await page.getByRole('button', { name: 'Login & Access' }).click();
    await page.getByRole('switch', { name: 'Panel login' }).click();
    await page.getByRole('button', { name: 'Save' }).click();

    const dialog = page.getByRole('dialog', { name: 'Share the sign-in link' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox')).toHaveValue(/reset-password\?token=.+&invite=1/);
    await dialog.getByRole('button', { name: 'Done' }).click();

    await expect(page).toHaveURL(/\/organization\/employees$/);
    await page.getByRole('searchbox', { name: 'Search employees' }).fill(`Person${id}`);
    const row = page.getByRole('row', { name: new RegExp(`Person${id}`) });
    await expect(row).toBeVisible();
    await expect(row.getByText('Invite pending')).toBeVisible();

    // Edit
    await row.click();
    await expect(page.getByRole('heading', { name: `Test Person${id}` })).toBeVisible();
    await expect(page.getByLabel(/^First name/)).toHaveValue('Test');
    await page.getByLabel(/^Last name/).fill(`Edited${id}`);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/organization\/employees(\?.*)?$/);
    await page.getByRole('searchbox', { name: 'Search employees' }).fill(`Edited${id}`);
    const edited = page.getByRole('row', { name: new RegExp(`Edited${id}`) });
    await expect(edited).toBeVisible();

    // Delete via row menu with confirmation
    await edited.getByRole('button', { name: /Actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: 'Delete employee?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Employee deleted')).toBeVisible();
    await expect(page.getByText('No employees match')).toBeVisible();
  });

  test('employee form fits the screen width on every viewport', async ({ page }) => {
    await page.goto('/organization/employees/new');
    await expect(page.getByRole('heading', { name: 'New employee' })).toBeVisible();
    // Visit every section: hidden screen-reader text once leaked out of the scrolling section nav on phones.
    for (const section of ['Additional Details', 'Login & Access', 'Basic Details']) {
      await page.getByRole('button', { name: section }).click();
      const { scroll, client, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, inner: window.innerWidth }));
      expect(scroll, `${section}: page must not scroll sideways`).toBeLessThanOrEqual(client);
      // Mobile browsers zoom out (innerWidth grows) when content is wider than the device.
      expect(inner, `${section}: no zoom-out`).toBe(page.viewportSize()!.width);
    }
  });

  test('unsaved changes prompt before leaving', async ({ page }) => {
    await page.goto('/organization/employees/new');
    await page.getByLabel(/^First name/).fill('Unsaved');
    await page.getByRole('link', { name: 'Back to employees' }).click();
    const prompt = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/employees\/new$/);
    await page.getByRole('link', { name: 'Back to employees' }).click();
    await page.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard' }).click();
    await expect(page).toHaveURL(/\/organization\/employees$/);
  });

  test('search, filter, sort and pagination are reflected in the URL and the table', async ({ page }) => {
    await page.goto('/organization/employees');
    await expect(page.getByRole('heading', { name: /Employees \(\d+\)/ })).toBeVisible();

    await page.getByRole('button', { name: 'Filter employees' }).click();
    const drawer = page.getByRole('dialog', { name: 'Filter employees' });
    await drawer.getByRole('button', { name: 'Team' }).click();
    await page.getByRole('option', { name: 'North Zone' }).getByRole('checkbox').check();
    await page.keyboard.press('Escape');
    await drawer.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/teamId=/);
    // Previous rows stay visible (dimmed, aria-busy) until the filtered page arrives.
    await expect(page.getByRole('table', { name: 'Employees' })).not.toHaveAttribute('aria-busy', 'true');
    const rows = page.getByRole('table', { name: 'Employees' }).locator('tbody tr');
    await expect(rows.first()).toContainText('North Zone');
    const teamCells = await rows.locator('td:nth-child(8)').allInnerTexts();
    expect(teamCells.every((t) => t.includes('North Zone'))).toBe(true);

    await page.getByRole('table', { name: 'Employees' }).getByRole('button', { name: 'Employee ID' }).click();
    await expect(page).toHaveURL(/sort=employeeId%3Aasc|sort=employeeId:asc/);

    // URL state survives reload
    await page.reload();
    await expect(page).toHaveURL(/teamId=/);
    await expect(page.getByRole('button', { name: /Filter employees \(1 active\)/ })).toBeVisible();
  });

  test('bulk reset device shows a result and clears selection', async ({ page }) => {
    await page.goto('/organization/employees?pageSize=50');
    const table = page.getByRole('table', { name: 'Employees' });
    await table.getByRole('checkbox', { name: 'Select row' }).nth(0).check();
    await table.getByRole('checkbox', { name: 'Select row' }).nth(1).check();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Reset Device(s)' }).click();
    await page.getByRole('dialog', { name: /Reset devices for 2 employees/ }).getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByRole('status').filter({ hasText: /employee|Nothing to do/ }).first()).toBeVisible();
    await expect(page.getByText('2 selected')).toBeHidden();
  });

  test('CSV export downloads a file', async ({ page }) => {
    await page.goto('/organization/employees');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download employees as CSV' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^employees-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});

test.describe('organization: admins, roles, designations, teams', () => {
  test('create a custom role with the permission matrix', async ({ page }) => {
    const name = `Auditor ${uid()}`;
    await page.goto('/organization/roles');
    await page.getByRole('button', { name: 'Add' }).click();
    const modal = page.getByRole('dialog', { name: 'New role' });
    await modal.getByLabel(/^Role name/).fill(name);
    await modal.getByRole('checkbox', { name: 'All actions for Reports' }).check();
    await expect(modal.getByRole('checkbox', { name: 'Export Reports' })).toBeChecked();
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Role created' })).toBeVisible();
    await expect(modal).toBeHidden();
  });

  test('built-in Admin role is read-only', async ({ page }) => {
    await page.goto('/organization/roles');
    await page.getByRole('row', { name: /^Admin Built-in/ }).click();
    const modal = page.getByRole('dialog', { name: /Admin \(built-in\)/ });
    await expect(modal.getByRole('checkbox', { name: 'View Dashboard' })).toBeDisabled();
    await expect(modal.getByRole('button', { name: 'Save' })).toHaveCount(0);
  });

  test('add an admin and get an invite link; designation in use cannot be deleted', async ({ page }) => {
    const id = uid();
    await page.goto('/organization/admins');
    await page.getByRole('button', { name: 'Add' }).click();
    const drawer = page.getByRole('dialog', { name: 'New admin' });
    await drawer.getByLabel(/^Name/).fill(`Admin ${id}`);
    await drawer.getByLabel(/^Email/).fill(`admin.${id}@example.com`);
    await drawer.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('dialog', { name: 'Share the sign-in link' })).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('searchbox', { name: 'Search admins' }).fill(id);
    await expect(page.getByRole('row', { name: new RegExp(`Admin ${id}`) }).getByText('Invite pending')).toBeVisible();

    await page.goto('/organization/designations');
    const used = page.getByRole('row', { name: /Field Executive/ }).first();
    await used.getByRole('button', { name: /Actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    const confirm = page.getByRole('dialog', { name: /Delete “/ });
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(confirm.getByRole('alert')).toContainText('assigned to');
  });

  test('create a sub-team and see it in the hierarchy', async ({ page }) => {
    const name = `Pod ${uid()}`;
    await page.goto('/organization/teams');
    await page.getByRole('button', { name: 'Add' }).click();
    const modal = page.getByRole('dialog', { name: 'Add team' });
    await modal.getByLabel(/^Team name/).fill(name);
    await modal.getByRole('combobox', { name: /Parent team/ }).click();
    await page.getByRole('option', { name: 'North Zone' }).click();
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Team added')).toBeVisible();
    await page.getByRole('radio', { name: 'Team Hierarchy' }).click();
    const tree = page.getByRole('tree', { name: 'Team hierarchy' });
    await expect(tree.getByRole('treeitem', { name: /North Zone/ }).getByText(name)).toBeVisible();
  });
});
