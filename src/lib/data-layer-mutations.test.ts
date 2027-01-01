import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('./api-base', () => ({ apiFetch }));
vi.mock('./language-cache', () => ({
  activeTenantId: () => 'local',
  readLanguageCache: () => 'af',
}));

import {
  blacklistClozeSentence,
  bulkUpdateWordStates,
  createGroup,
  deleteCollection,
  deleteJournalEntry,
  seedSentenceBank,
  setSetting,
  syncAnkiReviews,
  updateCollection,
  updateLesson,
  updateLessonProgress,
} from './data-layer';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => apiFetch.mockReset());

describe('user-triggered mutation failures', () => {
  it.each([
    ['collection', () => deleteCollection('collection-1')],
    ['lesson', () => updateLesson('lesson-1', { title: 'Updated' })],
    ['group', () => createGroup('Reading')],
    ['cloze', () => blacklistClozeSentence('cloze-1')],
    ['journal', () => deleteJournalEntry('entry-1')],
    ['setting', () => setSetting('timezone', 'Australia/Melbourne')],
  ])('rejects a failed %s write with the API error', async (kind, mutate) => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ error: `${kind} denied` }, 409));

    await expect(mutate()).rejects.toThrow(`${kind} denied`);
  });

  it('uses a useful fallback when the API does not return an error message', async () => {
    apiFetch.mockResolvedValueOnce(new Response(null, { status: 503 }));

    await expect(deleteCollection('collection-1')).rejects.toThrow('Could not delete collection');
  });
});

describe('edits of a row in a language that is not the active one', () => {
  it.each([
    ['lesson', updateLesson, '/api/lessons/row-1?language=de'],
    ['collection', updateCollection, '/api/collections/row-1?language=de'],
  ])('sends the language of the %s', async (_kind, update, path) => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ success: true }));

    await update('row-1', { title: 'Neu' }, 'de');

    expect(apiFetch).toHaveBeenCalledWith(path, expect.objectContaining({ method: 'PUT' }));
  });
});

describe('best-effort background mutations', () => {
  it('reports a progress-write failure without rejecting', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ error: 'offline' }, 502));

    await expect(updateLessonProgress('lesson-1', { percentComplete: 50 })).resolves.toBe(false);
  });

  it('sends a playback checkpoint with keepalive so a closing tab cannot drop it', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ success: true }));

    await updateLessonProgress('lesson-1', { playbackPosition: 42 }, { keepalive: true });

    expect(apiFetch).toHaveBeenCalledWith(
      '/api/lessons/lesson-1/progress',
      expect.objectContaining({ keepalive: true }),
    );
  });

  it('treats sentence seeding and Anki sync failures as no-ops', async () => {
    apiFetch
      .mockResolvedValueOnce(jsonResponse({ error: 'offline' }, 502))
      .mockResolvedValueOnce(jsonResponse({ error: 'offline' }, 502));

    await expect(seedSentenceBank()).resolves.toEqual({ seeded: 0, total: 0 });
    await expect(syncAnkiReviews()).resolves.toEqual({ connected: false, synced: 0 });
  });
});

describe('bulkUpdateWordStates', () => {
  it('sends onlyNew and resolves to the words the API wrote', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ success: true, count: 1, words: ['kat'] }));

    const written = await bulkUpdateWordStates(
      [
        { word: 'hond', state: 'known' },
        { word: 'kat', state: 'known' },
      ],
      { onlyNew: true },
    );

    expect(written).toEqual(['kat']);
    const body = JSON.parse(apiFetch.mock.calls[0][1].body);
    expect(body).toEqual({
      updates: [
        { word: 'hond', state: 'known' },
        { word: 'kat', state: 'known' },
      ],
      language: 'af',
      onlyNew: true,
    });
  });

  it('writes to the language the caller names', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ success: true, count: 1 }));

    await bulkUpdateWordStates([{ word: 'haus', state: 'known' }], { language: 'de' });

    expect(JSON.parse(apiFetch.mock.calls[0][1].body).language).toBe('de');
  });

  it('omits onlyNew for an ordinary import', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ success: true, count: 1 }));

    await bulkUpdateWordStates([{ word: 'hond', state: 'level2' }]);

    expect(JSON.parse(apiFetch.mock.calls[0][1].body)).not.toHaveProperty('onlyNew');
  });

  it('rejects when the API refuses the write', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ error: 'Plan limit reached' }, 429));

    await expect(
      bulkUpdateWordStates([{ word: 'hond', state: 'known' }], { onlyNew: true }),
    ).rejects.toMatchObject({ message: 'Plan limit reached', status: 429 });
  });
});
