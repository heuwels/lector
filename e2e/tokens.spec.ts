import { test, expect } from '@playwright/test';
import { apiUrl } from './api';

test.describe('API Tokens', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    // Clean up any existing test tokens via API
    const res = await page.request.get(apiUrl('/api/tokens'));
    const tokens = await res.json();
    for (const t of tokens) {
      if (t.name.startsWith('Test') || t.name.startsWith('E2E')) {
        await page.request.delete(apiUrl(`/api/tokens/${t.id}`));
      }
    }
  });

  test('should create a token, show it once, and list it', async ({ page }) => {
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');

    // Scroll to API Tokens section
    const section = page.getByText('API Tokens');
    await expect(section.first()).toBeVisible();

    // Click Generate Token
    await page.getByRole('button', { name: 'Generate Token' }).click();

    // Fill in name
    await page.getByPlaceholder('e.g. CLI, Automation, Backup script').fill('Test Token');

    // Full Access should be checked by default
    const fullAccessCheckbox = page
      .locator('label')
      .filter({ hasText: 'Full Access' })
      .locator("input[type='checkbox']");
    await expect(fullAccessCheckbox).toBeChecked();

    // Click Create Token
    await page.getByRole('button', { name: 'Create Token' }).click();

    // Should show the one-time token display
    await expect(page.getByText('Copy this token now')).toBeVisible();

    // Token should start with ltr_
    const tokenCode = page.locator('code').filter({ hasText: /^ltr_/ });
    const tokenText = await tokenCode.textContent();
    expect(tokenText).toMatch(/^ltr_/);

    // Click "I've saved this token"
    await page.getByText("I've saved this token").click();

    // One-time display should be gone
    await expect(page.getByText('Copy this token now')).not.toBeVisible();

    // Token should appear in the list
    await expect(page.getByText('Test Token')).toBeVisible();
    await expect(page.getByText('Full Access')).toBeVisible();
  });

  test('should create a scoped token', async ({ page }) => {
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');

    await page.getByRole('button', { name: 'Generate Token' }).click();
    await page.getByPlaceholder('e.g. CLI, Automation, Backup script').fill('E2E Scoped');

    // Uncheck Full Access
    const fullAccessLabel = page.locator('label').filter({ hasText: 'Full Access' });
    await fullAccessLabel.click();

    // Check specific scopes
    await page.locator('label').filter({ hasText: 'Collections (read)' }).click();
    await page.locator('label').filter({ hasText: 'Stats (read)' }).click();

    await page.getByRole('button', { name: 'Create Token' }).click();

    // Verify token is shown
    await expect(page.getByText('Copy this token now')).toBeVisible();
    await page.getByText("I've saved this token").click();

    // Verify scope badges
    await expect(page.getByText('collections:read')).toBeVisible();
    await expect(page.getByText('stats:read')).toBeVisible();
  });

  test('should revoke a token', async ({ page }) => {
    // Create a token via API first
    await page.request.post(apiUrl('/api/tokens'), {
      data: { name: 'Test Revoke', scopes: ['*'] },
    });

    await page.goto('/settings');
    await page.waitForLoadState('networkidle');

    // Token should be listed
    await expect(page.getByText('Test Revoke')).toBeVisible();

    // Click Revoke and accept confirmation dialog
    page.on('dialog', (dialog) => dialog.accept());
    const tokenRow = page.locator('div').filter({ hasText: 'Test Revoke' }).first();
    await tokenRow.getByRole('button', { name: 'Revoke' }).click();

    // Token should be gone
    await expect(page.getByText('Test Revoke')).not.toBeVisible();
  });

  test('should disable Create button when name is empty', async ({ page }) => {
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');

    await page.getByRole('button', { name: 'Generate Token' }).click();

    // Create Token button should be disabled when name is empty
    const createBtn = page.getByRole('button', { name: 'Create Token' });
    await expect(createBtn).toBeDisabled();

    // Fill in name - button should become enabled
    await page.getByPlaceholder('e.g. CLI, Automation, Backup script').fill('Test');
    await expect(createBtn).toBeEnabled();

    // Clear name - button should be disabled again
    await page.getByPlaceholder('e.g. CLI, Automation, Backup script').fill('');
    await expect(createBtn).toBeDisabled();
  });

  test('shows how to connect an assistant, and the endpoint serves the new token', async ({
    page,
  }) => {
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');

    const connect = page.getByTestId('connect-assistant');
    await expect(connect.getByText('Connect an assistant')).toBeVisible();
    await expect(connect.getByText(/\/api\/mcp$/)).toBeVisible();
    await expect(connect.getByText(/Bearer <your token>/).first()).toBeVisible();

    await page.getByRole('button', { name: 'Generate Token' }).click();
    await page.getByPlaceholder('e.g. CLI, Automation, Backup script').fill('E2E Assistant');
    await page.getByRole('button', { name: 'Create Token' }).click();
    const token = (await page.locator('code').filter({ hasText: /^ltr_/ }).textContent())!.trim();
    await expect(connect.getByText(`Bearer ${token}`).first()).toBeVisible();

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
    await page.request.delete(apiUrl(`/api/collections/${result.structuredContent.collectionId}`));
  });
});
