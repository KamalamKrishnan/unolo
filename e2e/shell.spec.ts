import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

async function openNav(page: Page) {
  if (isMobile(page)) await page.getByRole('button', { name: 'Open navigation' }).click();
  return page.getByRole('complementary', { name: 'Main navigation' }).last();
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page must not scroll horizontally').toBeLessThanOrEqual(0);
}

test.describe('application shell', () => {
  test('every sidebar module navigates and highlights', async ({ page }) => {
    await page.goto('/');
    const modules = ['Attendance', 'Leaves', 'Organization', 'Tasks', 'Targets', 'Order', 'Expenses', 'Clients & Sites', 'Reports', 'Dashboard'];
    for (const name of modules) {
      const nav = await openNav(page);
      await nav.getByRole('link', { name, exact: true }).click();
      await expect(page.getByRole('main')).toBeVisible();
      const navAfter = await openNav(page);
      await expect(navAfter.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
      if (isMobile(page)) await page.keyboard.press('Escape');
      await noHorizontalOverflow(page);
    }
  });

  test('module tabs change route and show planned-screen state', async ({ page }) => {
    await page.goto('/tasks');
    await page.getByRole('navigation', { name: 'Tasks sections' }).getByRole('link', { name: 'Routes' }).click();
    await expect(page).toHaveURL(/\/tasks\/routes$/);
    await expect(page.getByText('Routes is not built yet')).toBeVisible();
  });

  test('settings swaps the sidebar and back link returns', async ({ page }) => {
    await page.goto('/settings');
    const nav = await openNav(page);
    await expect(nav.getByRole('link', { name: 'Leaves & Holidays' })).toBeVisible();
    await nav.getByRole('link', { name: 'SMS' }).click();
    await expect(page.getByText('SMS is not configured')).toBeVisible();
    const nav2 = await openNav(page);
    await nav2.getByRole('link', { name: /back to app/i }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('unknown route shows 404', async ({ page }) => {
    await page.goto('/does-not-exist');
    await expect(page.getByText('Page not found')).toBeVisible();
  });

  test('sidebar collapse persists (desktop/tablet)', async ({ page }) => {
    test.skip(isMobile(page), 'mobile uses overlay navigation');
    await page.goto('/');
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    const aside = page.getByRole('complementary', { name: 'Main navigation' });
    await expect(aside).toHaveCSS('width', '64px');
    await page.reload();
    await expect(page.getByRole('complementary', { name: 'Main navigation' })).toHaveCSS('width', '64px');
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await expect(page.getByRole('complementary', { name: 'Main navigation' })).toHaveCSS('width', '224px');
  });

  test('notifications popover and account drawer open, stay in viewport, close with Esc', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Notifications/ }).click();
    const pop = page.getByRole('dialog', { name: 'Notifications' });
    await expect(pop).toBeVisible();
    await expect(pop.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    await expect(pop.getByRole('group', { name: 'Filter notifications by category' })).toBeVisible();
    await expect(pop.getByRole('link', { name: 'View all notifications' })).toBeVisible();
    await expectInViewport(page, pop);
    await page.keyboard.press('Escape');
    await expect(pop).toBeHidden();

    await page.getByRole('button', { name: /Account menu/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Account' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Billing')).toBeVisible();
    await expect(drawer.getByText('Not configured').first()).toBeVisible();
    // Not clicked here: logging out would revoke the shared stored session (see auth.spec.ts).
    await expect(drawer.getByRole('button', { name: 'Log out' })).toBeEnabled();
    await page.waitForTimeout(300); // let the 200ms slide-in finish before measuring
    await expectInViewport(page, drawer);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('support shows not-configured dialog, not fake success', async ({ page }) => {
    await page.goto('/');
    const nav = await openNav(page);
    await nav.getByRole('button', { name: 'Support' }).click();
    await expect(page.getByText('Support chat is not configured')).toBeVisible();
  });

});

test.describe('as a Marketing Person', () => {
  test.use({ storageState: 'e2e/.auth/mp.json' });

  test('navigation hides admin modules and direct URLs are forbidden', async ({ page }) => {
    await page.goto('/');
    const nav = await openNav(page);
    await expect(nav.getByRole('link', { name: 'Tasks' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Organization' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Reports' })).toBeVisible(); // Reports on own and reportees' data (Stage 2)
    await expect(nav.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    if (isMobile(page)) await page.keyboard.press('Escape');
    await page.goto('/organization/employees');
    await expect(page.getByText("You don't have access to this page")).toBeVisible();
    await page.goto('/settings');
    await expect(page.getByText("You don't have access to this page")).toBeVisible();
  });
});

async function expectInViewport(page: Page, locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox();
  const vp = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.y).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1);
}

test.describe('component behaviour (design system page)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/design-system');
  });

  test('form modal validates, traps focus, stays in viewport', async ({ page }) => {
    await page.getByRole('button', { name: 'Form modal' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add Site Type' });
    await expect(dialog).toBeVisible();
    await expectInViewport(page, dialog);
    await expect(dialog.getByLabel(/Site type/)).toBeFocused();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('This must be between 3 and 50 characters');
    await dialog.getByLabel(/Site type/).fill('Warehouse');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Site type added')).toBeVisible();
  });

  test('long modal scrolls inside the viewport', async ({ page }) => {
    await page.getByRole('button', { name: 'Long content modal' }).click();
    const dialog = page.getByRole('dialog', { name: 'Leave policy details' });
    await expectInViewport(page, dialog);
    await expect(dialog.getByRole('button', { name: 'Close', exact: true }).last()).toBeVisible();
  });

  test('confirm dialog shows server error inline and keeps dialog open', async ({ page }) => {
    await page.getByRole('button', { name: 'Confirm that fails' }).click();
    const dialog = page.getByRole('dialog', { name: 'Revoke access?' });
    await dialog.getByRole('button', { name: 'Revoke' }).click();
    await expect(dialog.getByRole('alert')).toContainText('rejected');
    await expect(dialog).toBeVisible();
  });

  test('table: search, sort, paginate, select, bulk delete with confirmation', async ({ page }) => {
    const table = page.getByRole('table', { name: 'Employees (synthetic sample)' });
    await expect(table.locator('tbody tr')).toHaveCount(10);
    await expect(page.getByText('1–10 of 37')).toBeVisible();

    await page.locator('#table').getByRole('button', { name: 'Go to next page' }).click();
    await expect(page.getByText('11–20 of 37')).toBeVisible();

    await table.getByRole('button', { name: 'Employee ID' }).click();
    await expect(table.getByRole('columnheader', { name: 'Employee ID' })).toHaveAttribute('aria-sort', 'ascending');

    await page.locator('#table').getByRole('searchbox', { name: 'Search Here..' }).fill('EMP1001');
    await expect(table.locator('tbody tr')).toHaveCount(1);
    await page.locator('#table').getByRole('searchbox', { name: 'Search Here..' }).fill('');

    await table.getByRole('checkbox', { name: 'Select row' }).nth(0).check();
    await table.getByRole('checkbox', { name: 'Select row' }).nth(1).check();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.locator('#table').getByRole('button', { name: 'Delete', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete 2 employees?' });
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(confirm).toBeHidden();
    await expect(page.getByText('1–10 of 35')).toBeVisible();
    await expect(page.getByText('2 selected')).toBeHidden();
  });

  test('filter drawer applies only on Apply', async ({ page }) => {
    await page.getByRole('button', { name: 'Filter employees' }).click();
    const drawer = page.getByRole('dialog', { name: 'Filters' });
    await drawer.getByRole('button', { name: 'Team' }).click();
    await page.getByRole('option', { name: 'North Zone' }).getByRole('checkbox').check();
    await page.keyboard.press('Escape'); // close option popover
    await drawer.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('button', { name: 'Filter employees (1 active)' })).toBeVisible();
    const rows = page.getByRole('table', { name: 'Employees (synthetic sample)' }).locator('tbody tr');
    await expect(rows.first()).toContainText('North Zone');
  });

  test('dropdown menu opens with keyboard and stays on screen', async ({ page }) => {
    const trigger = page.getByRole('button', { name: 'Row actions' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expectInViewport(page, menu);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('select and date picker open and choose values', async ({ page }) => {
    await page.getByRole('combobox', { name: /Team/ }).click();
    await page.getByRole('option', { name: 'East Zone' }).click();
    await expect(page.getByRole('combobox', { name: /Team/ })).toContainText('East Zone');

    const dateBtn = page.getByLabel('Joining date');
    await dateBtn.click();
    await expect(page.getByRole('dialog', { name: 'Choose date' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('keyboard focus is visible on interactive controls', async ({ page }) => {
    // Wait until the app (not the session loader) is on screen before tabbing.
    await expect(page.getByRole('heading', { name: /design system/i })).toBeVisible();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const outline = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el ? getComputedStyle(el).outlineStyle : 'none';
    });
    expect(outline).not.toBe('none');
  });

  test('buttons do not overlap in toolbars', async ({ page }) => {
    const buttons = page.locator('#table button:visible');
    const boxes = (await buttons.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))) as DOMRect[];
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!, b = boxes[j]!;
        const overlap = a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        const nested = (a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom) || (b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom);
        expect(overlap && !nested, `buttons ${i} and ${j} overlap`).toBe(false);
      }
  });
});

test.describe('accessibility (axe)', () => {
  for (const path of ['/', '/settings', '/design-system']) {
    test(`no serious violations on ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.waitForTimeout(1500);
      const results = await new AxeBuilder({ page }).exclude('.leaflet-container').analyze();
      // Avatar initials are aria-hidden decoration duplicating the adjacent name (WCAG 1.4.3 exemption).
      const isDecorative = (n: { html: string }) => n.html.includes('data-decorative="avatar"');
      const serious = results.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => ({ ...v, nodes: v.id === 'color-contrast' ? v.nodes.filter((n) => !isDecorative(n)) : v.nodes }))
        .filter((v) => v.nodes.length > 0);
      expect(serious.map((v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target}`)).toEqual([]);
    });
  }
});
