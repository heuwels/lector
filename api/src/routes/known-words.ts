import { Hono } from 'hono';
import { db, KnownWordRow } from '../db';
import { resolveLanguage } from '../lib/active-language';
import { getCurrentUserId } from '../lib/user';
import { planLimitResponse } from '../lib/entitlements';
import { validateOptionalLanguage } from '../lib/persisted-input';
import { normalizeKnownWordUpdates, saveKnownWordStates } from '../lib/known-words';

const app = new Hono();

// GET /api/known-words - all known words as a word -> state map
app.get('/', (c) => {
  const userId = getCurrentUserId(c);
  const lang = resolveLanguage(c.req.query('language'), userId);

  const words = db
    .prepare('SELECT * FROM knownWords WHERE userId = ? AND language = ?')
    .all(userId, lang) as KnownWordRow[];
  const map: Record<string, string> = {};
  for (const w of words) {
    map[w.word] = w.state;
  }
  return c.json(map);
});

// POST /api/known-words - bulk update known words
app.post('/', async (c) => {
  const userId = getCurrentUserId(c);
  const body = await c.req.json();

  if (!Array.isArray(body.updates)) {
    return c.json({ error: 'updates array required' }, 400);
  }
  const languageError = validateOptionalLanguage(body.language);
  if (languageError) return c.json({ error: languageError }, 400);
  if (body.onlyNew !== undefined && typeof body.onlyNew !== 'boolean') {
    return c.json({ error: 'onlyNew must be a boolean' }, 400);
  }
  const onlyNew = body.onlyNew === true;

  const lang = resolveLanguage(body.language, userId);
  const normalized = normalizeKnownWordUpdates(body.updates, lang);
  if (!normalized.ok) return c.json({ error: normalized.error }, 400);

  const { verdict, saved } = saveKnownWordStates(userId, lang, normalized.words, { onlyNew });
  if (!verdict.allowed) return planLimitResponse(c, verdict);

  if (onlyNew) {
    return c.json({ success: true, count: saved.length, words: saved });
  }
  return c.json({ success: true, count: body.updates.length });
});

export default app;
