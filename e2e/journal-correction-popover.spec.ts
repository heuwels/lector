import { test, expect } from '@playwright/test';

// The fix popover of a marked word must close on a press outside it and on
// Escape. The journal list is stubbed so the spec needs no AI correction call.
const ENTRY = {
  id: 'e2e-correction-popover',
  body: 'Gister ek het na die stoor gaan.',
  correctedBody: 'Gister het ek na die winkel gegaan.',
  corrections: [
    {
      original: 'Gister ek het',
      corrected: 'Gister het ek',
      explanation: 'V2 word order',
      type: 'word_order',
    },
    { original: 'stoor', corrected: 'winkel', explanation: 'Word choice', type: 'word_choice' },
  ],
  status: 'submitted',
  wordCount: 7,
  entryDate: '2099-03-01',
  createdAt: '2099-03-01T08:00:00.000Z',
  updatedAt: '2099-03-01T08:00:00.000Z',
};

test.describe('Journal correction popover', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(/\/api\/journal\?/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([ENTRY]),
      });
    });
    await page.goto('/journal');
    await page.getByText(ENTRY.body).first().click();
    await page.getByRole('button', { name: 'Corrections', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Your text' })).toBeVisible();
  });

  test('closes on a press outside the marked text', async ({ page }) => {
    const popover = page.getByTestId('correction-popover');
    await page.getByRole('button', { name: 'stoor', exact: true }).click();
    await expect(popover).toContainText('Word choice');

    // A press inside the popover keeps it open.
    await popover.click();
    await expect(popover).toBeVisible();

    await page.getByRole('heading', { name: 'Your text' }).click();
    await expect(popover).toHaveCount(0);
  });

  test('moves to another marked word, and closes on Escape', async ({ page }) => {
    const popover = page.getByTestId('correction-popover');
    await page.getByRole('button', { name: 'stoor', exact: true }).click();
    await expect(popover).toContainText('Word choice');

    await page.getByRole('button', { name: 'Gister ek het', exact: true }).click();
    await expect(popover).toHaveCount(1);
    await expect(popover).toContainText('V2 word order');

    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
    // Escape closes only the popover. The entry stays open.
    await expect(page.getByRole('heading', { name: 'Your text' })).toBeVisible();
  });
});
