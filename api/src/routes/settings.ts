import { Hono } from 'hono';
import { getCurrentUserId } from '../lib/user';
import { db, SettingRow } from '../db';
import { SENSITIVE_KEYS, validateSettingWrite } from '../lib/settings-keys';
import { ensureLanguageEnabled, readEnabledLanguages } from '../lib/enabled-languages';
import { isValidLanguageCode } from '../lib/languages';
import { getActiveLanguageCode } from '../lib/active-language';
import {
  getGlossLanguageInfo,
  isGlossLanguageCode,
  offeredGlossLanguages,
  readGlossLanguageDefault,
  readGlossLanguageOverrides,
  resolveGlossLanguage,
} from '../lib/gloss-language';

const app = new Hono();

// Switching language opts the account into it (#442), so the picker always
// lists the active language even when the write skipped the picker.
function optInToTargetLanguage(userId: string, value: unknown) {
  if (typeof value !== 'string' || !isValidLanguageCode(value)) return;
  ensureLanguageEnabled(userId, value);
}

// GET /api/settings
app.get('/', (c) => {
  const settings = db.prepare('SELECT * FROM settings WHERE userId = ?').all(getCurrentUserId(c)) as SettingRow[];
  const result: Record<string, unknown> = {};
  for (const s of settings) {
    if (SENSITIVE_KEYS.has(s.key)) {
      result[s.key] = true;
      continue;
    }
    try {
      result[s.key] = JSON.parse(s.value);
    } catch {
      result[s.key] = s.value;
    }
  }
  return c.json(result);
});

// PUT /api/settings
app.put('/', async (c) => {
  const body = await c.req.json();

  // Validate the whole batch before writing anything — a 400 must not leave
  // half the batch applied.
  for (const [key, value] of Object.entries(body)) {
    const err = validateSettingWrite(key, value);
    if (err) return c.json({ error: err }, 400);
  }

  const userId = getCurrentUserId(c);
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)');
  db.transaction(() => {
    for (const [key, value] of Object.entries(body)) {
      stmt.run(userId, key, JSON.stringify(value));
    }
    optInToTargetLanguage(userId, body.targetLanguage);
  })();

  return c.json({ success: true });
});

// GET /api/settings/gloss-languages. Registered before /:key, which would match it.
app.get('/gloss-languages', (c) => {
  const userId = getCurrentUserId(c);
  const storedDefault = readGlossLanguageDefault(userId);
  const overrides = readGlossLanguageOverrides(userId);
  const studyLanguages = [...readEnabledLanguages(userId)];
  const active = getActiveLanguageCode(userId);
  if (!studyLanguages.includes(active)) studyLanguages.push(active);
  return c.json({
    offered: offeredGlossLanguages().map((code) => {
      const { name, native } = getGlossLanguageInfo(code);
      return { code, name, native };
    }),
    default: isGlossLanguageCode(storedDefault) ? storedDefault : 'en',
    overrides,
    languages: studyLanguages.map((language) => {
      const resolved = resolveGlossLanguage(userId, language);
      return {
        language,
        override: overrides[language] ?? null,
        requested: resolved.requested,
        effective: resolved.code,
        fallbackReason: resolved.fallbackReason,
      };
    }),
  });
});

// GET /api/settings/:key
app.get('/:key', (c) => {
  const key = c.req.param('key');
  const setting = db.prepare('SELECT value FROM settings WHERE userId = ? AND key = ?').get(getCurrentUserId(c), key) as SettingRow | undefined;

  if (!setting) return c.json(null);

  if (SENSITIVE_KEYS.has(key)) {
    return c.json(true);
  }

  try {
    return c.json(JSON.parse(setting.value));
  } catch {
    return c.json(setting.value);
  }
});

// PUT /api/settings/:key
app.put('/:key', async (c) => {
  const key = c.req.param('key');
  const body = await c.req.json();

  const err = validateSettingWrite(key, body.value);
  if (err) return c.json({ error: err }, 400);

  const userId = getCurrentUserId(c);
  db.transaction(() => {
    db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      userId,
      key,
      JSON.stringify(body.value),
    );
    if (key === 'targetLanguage') optInToTargetLanguage(userId, body.value);
  })();

  return c.json({ success: true });
});

// DELETE /api/settings/:key
app.delete('/:key', (c) => {
  const key = c.req.param('key');
  db.prepare('DELETE FROM settings WHERE userId = ? AND key = ?').run(getCurrentUserId(c), key);
  return c.json({ success: true });
});

export default app;
