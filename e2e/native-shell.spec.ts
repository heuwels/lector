import { test, expect } from '@playwright/test';

// The native app (apps/mobile) shows the web app in a WebView. It adds
// "LectorNative/<version>" to the user agent. The web app then hides its
// bottom bar, because the native tabs replace it.

test.describe('native shell', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a phone browser shows the bottom bar', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('[data-mobile-bottom-nav]')).toBeVisible();
  });

  test('the native shell hides the bottom bar and keeps the page', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 LectorNative/0.1.0',
    });
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-shell', 'native');
    await expect(page.locator('[data-mobile-bottom-nav]')).toBeHidden();
    await expect(page.locator('[data-mobile-nav-spacer]')).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Your Library', exact: true })).toBeVisible();
    await context.close();
  });
});
