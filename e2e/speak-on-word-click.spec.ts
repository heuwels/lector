import { test, expect, type Page } from '@playwright/test';
import { apiUrl } from './api';

// The speak-on-word-click preference (Settings → Text-to-Speech). Tapping a
// word in the reader speaks it unless the learner turns that off. The speaker
// buttons in the drawer and in practice are explicit actions and stay working.

const TITLE = 'Speak on word click E2E';

// Count the speech requests the page makes. The stub replaces the whole
// SpeechSynthesis interface, so a call is observable without real audio.
function installSpeechCounter(page: Page) {
  return page.addInitScript(() => {
    const win = window as typeof window & { __speechCalls?: string[] };
    win.__speechCalls = [];
    const synth = {
      // Chromium rejects a voice object that it did not create.
      getVoices: () => [],
      speak: (utterance: SpeechSynthesisUtterance) => {
        win.__speechCalls!.push(utterance.text);
      },
      cancel: () => {},
      pause: () => {},
      resume: () => {},
      pending: false,
      speaking: false,
      paused: false,
      onvoiceschanged: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    };
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      get: () => synth,
    });
  });
}

async function speechCalls(page: Page): Promise<string[]> {
  return page.evaluate(
    () => (window as unknown as { __speechCalls?: string[] }).__speechCalls ?? [],
  );
}

async function importLesson(page: Page, textContent: string) {
  const response = await page.request.post(apiUrl('/api/collections'), {
    data: { title: TITLE, language: 'af' },
  });
  const { id } = await response.json();
  await page.request.post(apiUrl(`/api/collections/${id}/lessons`), {
    data: { title: 'Les', textContent },
  });
  const lessons = await (await page.request.get(apiUrl(`/api/collections/${id}/lessons`))).json();
  await page.goto(`/read/${lessons[0].id}`);
  await page.waitForLoadState('networkidle');
  return { collectionId: id as string, lessonId: lessons[0].id as string };
}

async function reset(page: Page) {
  await page.request.put(apiUrl('/api/settings/targetLanguage'), { data: { value: 'af' } });
  await page.request.put(apiUrl('/api/settings/enabledLanguages'), { data: { value: ['af'] } });
}

test.describe('Speak on word click', () => {
  let collectionId: string;

  test.beforeEach(async ({ page }) => {
    await reset(page);
    installSpeechCounter(page);
    await page.addInitScript(() => {
      window.localStorage.setItem('lector-tts-mode', 'browser');
    });
  });

  test.afterEach(async ({ page }) => {
    if (collectionId) await page.request.delete(apiUrl(`/api/collections/${collectionId}`));
    await page.evaluate(() => window.localStorage.removeItem('lector-tts-speak-on-click'));
    await reset(page);
  });

  test('tapping a word speaks it by default, and stops after the toggle goes off', async ({
    page,
  }) => {
    const lesson = await importLesson(page, 'Die hond loop.');
    collectionId = lesson.collectionId;
    const word = page.locator('article span.cursor-pointer', { hasText: 'hond' });
    await expect(word).toBeVisible();

    // Default: the tap speaks the word.
    await word.click();
    await expect(page.getByTestId('translation-drawer')).toHaveClass(/translate-x-0/);
    await expect.poll(() => speechCalls(page)).toContain('hond');

    // Turn the toggle off in Settings.
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');
    const tts = page.getByTestId('tts-settings');
    await expect(tts.getByTestId('speak-on-word-click-on')).toBeVisible();
    await tts.getByTestId('speak-on-word-click-off').click();
    await expect(tts.getByTestId('speak-on-word-click-off')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Back in the reader, the tap opens the drawer but stays silent.
    await page.goto(`/read/${lesson.lessonId}`);
    await page.waitForLoadState('networkidle');
    const callsBefore = await speechCalls(page);
    await page.locator('article span.cursor-pointer', { hasText: 'loop' }).click();
    await expect(page.getByTestId('translation-drawer')).toHaveClass(/translate-x-0/);
    await page.waitForTimeout(300);
    expect(await speechCalls(page)).toEqual(callsBefore);

    // The drawer's own speaker button still speaks: an explicit action.
    await page
      .getByTestId('translation-drawer')
      .getByRole('button', { name: 'Hear pronunciation' })
      .first()
      .click();
    await expect.poll(() => speechCalls(page), { timeout: 5000 }).not.toEqual(callsBefore);
  });

  test('the toggle persists across a reload', async ({ page }) => {
    ({ collectionId } = await importLesson(page, 'Die hond loop.'));
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');
    const tts = page.getByTestId('tts-settings');
    await tts.getByTestId('speak-on-word-click-off').click();

    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(
      page.getByTestId('tts-settings').getByTestId('speak-on-word-click-off'),
    ).toHaveAttribute('aria-pressed', 'true');
    const stored = await page.evaluate(() =>
      window.localStorage.getItem('lector-tts-speak-on-click'),
    );
    expect(stored).toBe('0');
  });
});
