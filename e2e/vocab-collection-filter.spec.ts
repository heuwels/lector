import { test, expect } from '@playwright/test';

test('a long collection title fits the vocabulary filters on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const title = 'A'.repeat(100);
  await page.route('**/api/collections?*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: [{ id: 'long', title, language: 'af' }] });
  });

  await page.goto('/vocab');
  const filter = page.locator('select').filter({ has: page.getByText(title, { exact: true }) });
  await filter.selectOption({ label: title });
  await expect(filter).toHaveValue('long');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await filter.selectOption('all');
  await expect(filter).toHaveValue('all');
});
