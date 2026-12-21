import { expect, test } from '@playwright/test';

test('remembers the vocabulary growth range after reloading Stats', async ({ page }) => {
  await page.goto('/stats');

  const selector = page.getByTestId('stats-range-selector');
  for (const name of ['30d', 'All']) {
    const range = selector.getByRole('button', { name, exact: true });
    await range.click();
    await page.reload();
    await expect(range).toHaveAttribute('aria-pressed', 'true');
  }
});
