import { test, expect } from '@playwright/test';
import { apiUrl } from './api';

test.describe('Connect an assistant (MCP)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const res = await page.request.get(apiUrl('/api/tokens'));
    for (const t of await res.json()) {
      if (t.name.startsWith('E2E MCP')) await page.request.delete(apiUrl(`/api/tokens/${t.id}`));
    }
  });

  test('shows the endpoint, and an MCP client saves a lesson that the library lists', async ({
    page,
  }, testInfo) => {
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');

    const connect = page.getByTestId('connect-assistant');
    await expect(connect.getByText('Connect an assistant')).toBeVisible();
    await expect(connect.getByText(/\/api\/mcp$/)).toBeVisible();
    await expect(connect.getByText(/Bearer <your token>/).first()).toBeVisible();

    await page.getByRole('button', { name: 'Generate Token' }).click();
    await page.getByPlaceholder('e.g. CLI, Automation, Backup script').fill('E2E MCP Assistant');
    await page.getByRole('button', { name: 'Create Token' }).click();
    const token = (await page.locator('code').filter({ hasText: /^ltr_/ }).textContent())!.trim();
    await expect(connect.getByText(`Bearer ${token}`).first()).toBeVisible();

    // Dismiss the one-time token so the screenshot shows no credential.
    await page.getByText("I've saved this token").click();
    await connect.scrollIntoViewIfNeeded();
    await testInfo.attach('connect-an-assistant', {
      body: await connect.screenshot(),
      contentType: 'image/png',
    });

    const endpoint = apiUrl('/api/mcp');
    const call = (id: number, method: string, params?: object) =>
      page.request.post(endpoint, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        data: { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) },
      });

    const list = await call(1, 'tools/list');
    expect(list.status()).toBe(200);
    const tools = (await list.json()).result.tools.map((t: { name: string }) => t.name);
    expect(tools).toEqual([
      'get_progress',
      'list_words',
      'list_lessons',
      'get_lesson',
      'create_lesson',
      'mark_words',
    ]);

    const title = `E2E MCP lesson ${Date.now()}`;
    const created = await call(2, 'tools/call', {
      name: 'create_lesson',
      arguments: { title, text: 'Die kat sit op die mat.' },
    });
    const result = (await created.json()).result;
    expect(result.isError).toBeFalsy();

    const bad = await page.request.post(endpoint, {
      headers: { Authorization: 'Bearer ltr_wrong' },
      data: { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    });
    expect(bad.status()).toBe(401);

    await page.goto('/');
    await expect(page.getByText(title).first()).toBeVisible();
    await testInfo.attach('library-with-mcp-lesson', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.request.delete(apiUrl(`/api/collections/${result.structuredContent.collectionId}`));
    const tokens = await (await page.request.get(apiUrl('/api/tokens'))).json();
    for (const t of tokens) {
      if (t.name === 'E2E MCP Assistant') await page.request.delete(apiUrl(`/api/tokens/${t.id}`));
    }
  });
});
