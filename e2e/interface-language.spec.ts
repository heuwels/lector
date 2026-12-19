import { test, expect } from '@playwright/test';
import { apiUrl } from './api';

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
    await expect(page.getByTestId('interface-language-review')).toHaveCount(0);

    await control.selectOption('es');
    await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
    await expect(page.locator('aside').getByRole('link', { name: 'Biblioteca' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Apariencia' })).toBeVisible();
    await expect(page.getByTestId('interface-language-review')).toBeVisible();
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      /aprender idiomas/,
    );
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');

    // The selection stays after a new page load.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
    await expect(page.getByTestId('interface-language')).toHaveValue('es');

    await page.getByTestId('interface-language').selectOption('en');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.locator('aside').getByRole('link', { name: 'Library' })).toBeVisible();
    await expect(page.getByTestId('interface-language-review')).toHaveCount(0);
  });

  test('dates follow the interface language (#743)', async ({ page }) => {
    await page.getByTestId('interface-language').selectOption('es');
    await page.goto('/stats');
    const today = page.getByTestId('stats-today');
    // Playwright gives the browser the en-US locale, so Spanish uses the plain `es` tag.
    const month = new Date().toLocaleDateString('es', { month: 'long' });
    await expect(today).toContainText(`de ${month} de`);
    await expect(today).toHaveText(/^[A-ZÁÉÍÓÚ]/);

    await page.goto('/settings');
    await page.getByTestId('interface-language').selectOption('en');
    await page.goto('/stats');
    const englishMonth = new Date().toLocaleDateString('en-US', { month: 'long' });
    await expect(page.getByTestId('stats-today')).toContainText(englishMonth);
  });

  test('the practice hint names the language of meanings in Spanish', async ({ page }) => {
    await page.getByTestId('interface-language').selectOption('es');
    await expect(page.getByText('Oculta por defecto la traducción al inglés')).toBeVisible();
  });
});

test.describe('Interface language of a Spanish browser', () => {
  test.use({ locale: 'es-ES' });

  // Spanish is a complete locale, so the browser language selects it (#592).
  test('a lang parameter in a link selects Spanish and the Spanish meanings', async ({ page }) => {
    try {
      await page.goto('/?lang=es');
      await expect(page.locator('aside').getByRole('link', { name: 'Biblioteca' })).toBeVisible();
      await expect(page).not.toHaveURL(/lang=/);
      await expect
        .poll(async () => (await page.request.get(apiUrl('/api/settings/glossLanguage'))).json())
        .toBe('es');

      // A second link does not change a default that the account has.
      await page.request.put(apiUrl('/api/settings/glossLanguage'), { data: { value: 'de' } });
      await page.evaluate((key) => localStorage.removeItem(key), KEY);
      await page.goto('/?lang=es');
      await expect(page.locator('aside').getByRole('link', { name: 'Biblioteca' })).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('lector-signup-language')))
        .toBeNull();
      expect(await (await page.request.get(apiUrl('/api/settings/glossLanguage'))).json()).toBe(
        'de',
      );
    } finally {
      // The other specs expect English meanings.
      await page.request.put(apiUrl('/api/settings/glossLanguage'), { data: { value: 'en' } });
      await page.evaluate((key) => localStorage.removeItem(key), KEY);
    }
  });

  test('follows the browser language until the user selects another', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
    await expect(page.getByTestId('interface-language')).toHaveValue('es');

    await page.getByTestId('interface-language').selectOption('en');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await page.evaluate((key) => localStorage.removeItem(key), KEY);
  });
});
