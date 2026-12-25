import { test, expect, type Page } from '@playwright/test';
import { apiUrl } from './api';

const TITLE = 'Toets Taalwissel';

test.describe('Edits after another device changed the active language', () => {
  let collectionId: string;
  let lessonId: string;

  const setActiveLanguage = (page: Page, value: string) =>
    page.request.put(apiUrl('/api/settings/targetLanguage'), { data: { value } });

  const storedRow = async (page: Page, path: string) =>
    (await page.request.get(apiUrl(`${path}?language=af`))).json();

  test.beforeEach(async ({ page }) => {
    const collection = await page.request.post(apiUrl('/api/collections'), {
      data: { title: TITLE, author: 'Toets', language: 'af' },
    });
    ({ id: collectionId } = await collection.json());
    const lesson = await page.request.post(apiUrl(`/api/collections/${collectionId}/lessons`), {
      data: { title: 'Hoofstuk 1', textContent: 'Die son skyn helder.' },
    });
    ({ id: lessonId } = await lesson.json());
  });

  test.afterEach(async ({ page }) => {
    await setActiveLanguage(page, 'af');
    await page.request.delete(apiUrl(`/api/collections/${collectionId}?language=af`));
  });

  test('the reader saves the new text of the lesson', async ({ page }) => {
    await page.goto(`/read/${lessonId}`);
    await page.getByTestId('edit-text-button').click();
    await setActiveLanguage(page, 'de');

    await page.getByTestId('edit-text-textarea').fill('Die maan skyn helder.');
    await page.getByTestId('edit-text-save').click();

    await expect(page.locator('article')).toContainText('maan');
    expect((await storedRow(page, `/api/lessons/${lessonId}`)).textContent).toBe(
      'Die maan skyn helder.',
    );
  });

  test('the collection page saves and shows the new titles and the group', async ({ page }) => {
    const group = await page.request.post(apiUrl('/api/groups'), { data: { name: TITLE } });
    const { id: groupId } = await group.json();
    await page.goto(`/collection/${collectionId}`);
    await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
    await setActiveLanguage(page, 'de');

    await page.getByTestId('edit-collection').click();
    await page.locator('#collection-title').fill(`${TITLE} Nuut`);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('heading', { level: 1, name: `${TITLE} Nuut` })).toBeVisible();

    await page.getByTestId(`edit-lesson-${lessonId}`).click();
    await page.locator('#lesson-title').fill('Hoofstuk Nuut');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Hoofstuk Nuut')).toBeVisible();

    await page.getByTestId('group-select').selectOption(groupId);
    await expect(page.getByTestId('group-select')).toHaveValue(groupId);

    expect(await storedRow(page, `/api/collections/${collectionId}`)).toMatchObject({
      title: `${TITLE} Nuut`,
      groupId,
    });
    expect((await storedRow(page, `/api/lessons/${lessonId}`)).title).toBe('Hoofstuk Nuut');
    await page.request.delete(apiUrl(`/api/groups/${groupId}`));
  });
});
