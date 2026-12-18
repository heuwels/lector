import { test, expect } from '@playwright/test';

// The interface language (#592). The key is the one in src/i18n/config.ts.
const KEY = 'lector-interface-language';

test.describe('Interface language', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings');
    await page.evaluate((key) => localStorage.removeItem(key), KEY);
    await page.reload();
  });

  test('the control changes the interface to Spanish and back', async ({ page }) => {
    const control = page.getByTestId('interface-language');
    await expect(control).toHaveValue('en');
    await expect(page.getByTestId('interface-language-partial')).toHaveCount(0);

    await control.selectOption('es');
    await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
    await expect(page.locator('aside').getByRole('link', { name: 'Biblioteca' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Apariencia' })).toBeVisible();
    await expect(page.getByTestId('interface-language-partial')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');

    // The selection stays after a new page load.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
    await expect(page.getByTestId('interface-language')).toHaveValue('es');

    await page.getByTestId('interface-language').selectOption('en');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.locator('aside').getByRole('link', { name: 'Library' })).toBeVisible();
    await expect(page.getByTestId('interface-language-partial')).toHaveCount(0);
  });

  test('the practice hint names the language of meanings in Spanish', async ({ page }) => {
    await page.getByTestId('interface-language').selectOption('es');
    await expect(page.getByText('Oculta por defecto la traducción al inglés')).toBeVisible();
  });
});

test.describe('Interface language of a Spanish browser', () => {
  test.use({ locale: 'es-ES' });

  // Spanish is a partial locale, so the browser language does not select it.
  test('stays English until the user selects Spanish', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.getByTestId('interface-language')).toHaveValue('en');
  });
});
