import { test, expect } from '@playwright/test';

// The Spanish interface at each breakpoint (#592). Spanish runs about 20
// percent longer than English, so a row that fits in English can overflow.
// The key is the one in src/i18n/config.ts.
const KEY = 'lector-interface-language';

const WIDTHS = [375, 768, 1280];
const ROUTES = ['/', '/vocab', '/practice', '/stats', '/journal', '/settings'];

test.describe('Spanish interface layout', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((key) => localStorage.setItem(key, 'es'), KEY);
  });

  for (const width of WIDTHS) {
    test(`no page is wider than the screen at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const overflow: string[] = [];
      for (const route of ROUTES) {
        await page.goto(route);
        await expect(page.locator('html')).toHaveAttribute('lang', 'es');
        await page.waitForLoadState('networkidle');
        const extra = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        if (extra > 0) overflow.push(`${route}: ${extra}px`);
        // A container that hides its overflow cuts a wide button off without a scroll bar.
        const clipped = await page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLElement>('button, [role="tab"]'))
            .filter((element) => element.offsetParent !== null)
            .filter((element) => {
              const box = element.getBoundingClientRect();
              let parent = element.parentElement;
              while (parent && getComputedStyle(parent).overflowX === 'visible') {
                parent = parent.parentElement;
              }
              const limit = Math.min(
                parent ? parent.getBoundingClientRect().right : window.innerWidth,
                window.innerWidth,
              );
              // A closed drawer waits off the screen. Only a button that is partly visible is cut off.
              return box.left < limit && box.right > limit + 1;
            })
            .map((element) => element.innerText.trim() || element.getAttribute('aria-label')),
        );
        for (const name of clipped) overflow.push(`${route}: button "${name}" is cut off`);
      }
      expect(overflow).toEqual([]);
    });
  }
});
