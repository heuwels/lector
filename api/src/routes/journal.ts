import type { SQLQueryBindings } from 'bun:sqlite';
import { Hono } from 'hono';
import { db, JournalEntryRow } from '../db';
import { resolveLanguage } from '../lib/active-language';
import { countTypedWords, getLanguageConfig } from '../lib/languages';
import { getCurrentUserId } from '../lib/user';
import { correctJournalText } from '../lib/journal-correct';
import {
  entitlements,
  planLimitResponse,
  type AtomicLimitCheck,
  type UsageReservation,
} from '../lib/entitlements';
import { randomUUID } from 'crypto';
import {
  aggregateGrowthCheck,
  batchGrowthCheck,
  growingRowCheck,
  journalContentBytes,
} from '../lib/storage-limits';
import { validateDateKey, validateOptionalLanguage } from '../lib/persisted-input';
import { getTodayDate, requestTimeZone } from '../lib/dates';
import {
  MAX_TITLE_LENGTH,
  parseCritique,
  parseStoredCorrections,
  parseStoredJson,
  type JournalCritique,
} from '../lib/journal-fields';

const app = new Hono();

const CLIENT_ENTRY_ID = /^[A-Za-z0-9-]{8,64}$/;

export { MAX_TITLE_LENGTH, parseCritique };
export type { JournalCritique };

/**
 * Validate an optional title. Returns the trimmed title (or null for blank),
 * or an error string.
 */
function parseTitle(raw: unknown): { title: string | null } | { error: string } {
  if (raw === undefined || raw === null) return { title: null };
  if (typeof raw !== 'string') return { error: 'title must be a string' };
  const title = raw.trim();
  if (title.length > MAX_TITLE_LENGTH) {
    return { error: `title must be ${MAX_TITLE_LENGTH} characters or fewer` };
  }
  return { title: title || null };
}

// One unreadable row must not fail the whole list (#616): bad JSON reads as null.
const withParsedFields = (e: JournalEntryRow) => ({
  ...e,
  corrections: parseStoredCorrections(e.corrections),
  critique: parseCritique(parseStoredJson(e.critique)),
});

// Month and year windows start from the learner's own calendar day, never UTC.
function monthStart(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

function yearStart(today: string): string {
  return `${today.slice(0, 4)}-01-01`;
}

// GET /api/journal - list entries, optionally filtered by date
app.get('/', (c) => {
  const userId = getCurrentUserId(c);
  const lang = resolveLanguage(c.req.query('language'), userId);
  const date = c.req.query('date');
  const limit = parseInt(c.req.query('limit') || '20', 10);
  const offset = parseInt(c.req.query('offset') || '0', 10);

  if (date) {
    const entries = db
      .prepare(
        'SELECT * FROM journal_entries WHERE userId = ? AND entryDate = ? AND language = ? ORDER BY createdAt DESC',
      )
      .all(userId, date, lang) as JournalEntryRow[];
    return c.json(entries.map(withParsedFields));
  }

  const entries = db
    .prepare(
      'SELECT * FROM journal_entries WHERE userId = ? AND language = ? ORDER BY createdAt DESC LIMIT ? OFFSET ?',
    )
    .all(userId, lang, limit, offset) as JournalEntryRow[];

  return c.json(entries.map(withParsedFields));
});

// GET /api/journal/stats — word counts for submitted entries in the open language.
app.get('/stats', (c) => {
  const userId = getCurrentUserId(c);
  const lang = resolveLanguage(c.req.query('language'), userId);
  const today = getTodayDate(userId, requestTimeZone(c));
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN entryDate >= ? THEN wordCount ELSE 0 END), 0) AS month
       , COALESCE(SUM(CASE WHEN entryDate >= ? THEN wordCount ELSE 0 END), 0) AS year
       , COALESCE(SUM(wordCount), 0) AS lifetime
       FROM journal_entries
       WHERE userId = ? AND language = ? AND status = 'submitted'`,
    )
    .get(monthStart(today), yearStart(today), userId, lang) as {
    month: number;
    year: number;
    lifetime: number;
  };

  return c.json({
    month: row.month,
    year: row.year,
    lifetime: row.lifetime,
  });
});

// POST /api/journal - create a new draft entry
app.post('/', async (c) => {
  const userId = getCurrentUserId(c);
  const { body, title, entryDate, language, id: clientId } = await c.req.json();
  if (body !== undefined && typeof body !== 'string') {
    return c.json({ error: 'body must be a string' }, 400);
  }
  // The editor names a new page before it reaches the server (#616), so a
  // create that is sent again (lost answer, keepalive on unload, a reload)
  // finds the same row instead of making a second one.
  if (clientId !== undefined) {
    if (typeof clientId !== 'string' || !CLIENT_ENTRY_ID.test(clientId)) {
      return c.json({ error: 'id must be 8 to 64 letters, digits or hyphens' }, 400);
    }
    const existing = db
      .prepare('SELECT * FROM journal_entries WHERE id = ? AND userId = ?')
      .get(clientId, userId) as JournalEntryRow | undefined;
    if (existing) {
      return c.json({
        id: existing.id,
        entryDate: existing.entryDate,
        updatedAt: existing.updatedAt,
        existing: { body: existing.body, title: existing.title, status: existing.status },
      });
    }
  }
  const parsedTitle = parseTitle(title);
  if ('error' in parsedTitle) return c.json({ error: parsedTitle.error }, 400);
  const entryDateError = validateDateKey(entryDate, 'entryDate');
  if (entryDateError) return c.json({ error: entryDateError }, 400);
  const languageError = validateOptionalLanguage(language);
  if (languageError) return c.json({ error: languageError }, 400);
  const lang = resolveLanguage(language, userId);
  const date = entryDate || getTodayDate(userId, requestTimeZone(c));
  const now = new Date().toISOString();
  const bodyText = body || '';
  const wordCount = countTypedWords(bodyText, getLanguageConfig(lang));
  const id = clientId ?? randomUUID();
  const contentBytes = journalContentBytes({ title: parsedTitle.title, body: bodyText });
  const checks: AtomicLimitCheck[] = [
    { metric: 'maxJournalEntries' },
    ...(wordCount > 0 ? [{ metric: 'journalWordsPerMonth' as const, requested: wordCount }] : []),
    ...growingRowCheck('maxJournalEntryBytes', contentBytes),
    ...aggregateGrowthCheck('maxJournalTextBytesTotal', contentBytes),
    ...batchGrowthCheck(contentBytes),
  ];

  // Journal words / month (#222): check, insert, and meter in ONE transaction
  // so a failed insert never charges allowance and usage is never recorded
  // without the save landing (#222 review).
  const verdict = entitlements.reserveCount(userId, checks, () => {
    db.prepare(
      `INSERT INTO journal_entries (id, title, body, status, wordCount, entryDate, language, createdAt, updatedAt, userId)
       VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
    ).run(id, parsedTitle.title, bodyText, wordCount, date, lang, now, now, userId);
    if (wordCount > 0) entitlements.recordUsage(userId, 'journalWordsPerMonth', wordCount);
  });

  if (!verdict.allowed) return planLimitResponse(c, verdict);
  return c.json({ id, entryDate: date, updatedAt: now });
});

// GET /api/journal/:id
// By-id routes scope to the user + active language (defense-in-depth): a stale
// cross-language or cross-user id 404s rather than reading/mutating the entry.
app.get('/:id', (c) => {
  const id = c.req.param('id');
  const userId = getCurrentUserId(c);
  const lang = resolveLanguage(c.req.query('language'), userId);
  const entry = db
    .prepare('SELECT * FROM journal_entries WHERE id = ? AND userId = ? AND language = ?')
    .get(id, userId, lang) as JournalEntryRow | undefined;

  if (!entry) return c.json({ error: 'Entry not found' }, 404);

  return c.json(withParsedFields(entry));
});

// PUT /api/journal/:id - update draft body, title, status, or revision
app.put('/:id', async (c) => {
  const id = c.req.param('id');
  const userId = getCurrentUserId(c);
  const lang = resolveLanguage(c.req.query('language'), userId);
  const body = await c.req.json();

  if (body.body !== undefined && typeof body.body !== 'string') {
    return c.json({ error: 'body must be a string' }, 400);
  }
  // The title is metadata, not graded text, so a saved entry can still take one.
  const parsedTitle = body.title !== undefined ? parseTitle(body.title) : null;
  if (parsedTitle && 'error' in parsedTitle) return c.json({ error: parsedTitle.error }, 400);

  const existing = db
    .prepare('SELECT * FROM journal_entries WHERE id = ? AND userId = ? AND language = ?')
    .get(id, userId, lang) as JournalEntryRow | undefined;
  if (!existing) return c.json({ error: 'Entry not found' }, 404);

  // Optimistic check (#616): a client that sends the updatedAt it last saw
  // cannot overwrite a newer write from another tab or device. The read and
  // the UPDATE below run in one synchronous tick, so nothing lands between.
  if (body.baseUpdatedAt !== undefined) {
    if (typeof body.baseUpdatedAt !== 'string') {
      return c.json({ error: 'baseUpdatedAt must be a string' }, 400);
    }
    if (body.baseUpdatedAt !== existing.updatedAt) {
      return c.json(
        {
          error: 'This entry changed in another tab or on another device',
          code: 'journal_conflict',
          entry: withParsedFields(existing),
        },
        409,
      );
    }
  }

  if (existing.status === 'submitted' && body.body !== undefined) {
    return c.json({ error: 'Cannot edit a submitted entry' }, 400);
  }
  // Only a restore can make a draft that already has a correction. The
  // correction belongs to that exact text, so the text stays as it is.
  if (existing.corrections !== null && body.body !== undefined) {
    return c.json({ error: 'Cannot edit an entry that has a correction' }, 400);
  }

  if (body.status !== undefined && body.status !== 'draft' && body.status !== 'submitted') {
    return c.json({ error: 'status must be draft or submitted' }, 400);
  }
  if (body.status === 'draft' && existing.status === 'submitted') {
    return c.json({ error: 'Cannot reopen a submitted entry' }, 400);
  }
  if (body.revision !== undefined && typeof body.revision !== 'string') {
    return c.json({ error: 'revision must be a string' }, 400);
  }
  if (body.revision !== undefined) {
    if (existing.status !== 'submitted' && body.status !== 'submitted') {
      return c.json({ error: 'Save the entry before you add a revision' }, 400);
    }
    if (existing.corrections === null) {
      return c.json({ error: 'Ask for a correction before you add a revision' }, 400);
    }
  }

  const now = new Date().toISOString();
  const updates: string[] = ['updatedAt = ?'];
  const values: SQLQueryBindings[] = [now];
  let grown = 0;
  const nextRow = { ...existing };

  if (parsedTitle) {
    updates.push('title = ?');
    nextRow.title = parsedTitle.title;
    values.push(parsedTitle.title);
  }

  if (body.body !== undefined) {
    updates.push('body = ?', 'wordCount = ?');
    const wordCount = countTypedWords(body.body, getLanguageConfig(lang));
    // Meter only GROWTH (#222): editing down and re-typing must not
    // double-charge the month's allowance. `existing.wordCount` was read above
    // in the same synchronous tick (no await since), so it can't be stale.
    grown = wordCount - existing.wordCount;
    nextRow.body = body.body;
    values.push(body.body, wordCount);
  }

  if (body.status === 'submitted' && existing.status === 'draft') {
    updates.push("status = 'submitted'");
  }

  if (body.revision !== undefined) {
    updates.push('revision = ?');
    nextRow.revision = body.revision;
    values.push(body.revision);
  }

  const nextContentBytes = journalContentBytes(nextRow);

  values.push(id);
  values.push(userId);
  values.push(lang);

  // Persist and meter in ONE transaction so growth is charged only once the
  // UPDATE has actually landed — a failed update never burns allowance, and
  // the old code's record-before-write ordering is gone (#222 review).
  const previousContentBytes = journalContentBytes(existing);
  const checks: AtomicLimitCheck[] = [
    ...(grown > 0 ? [{ metric: 'journalWordsPerMonth' as const, requested: grown }] : []),
    ...growingRowCheck('maxJournalEntryBytes', nextContentBytes, previousContentBytes),
    ...aggregateGrowthCheck('maxJournalTextBytesTotal', nextContentBytes, previousContentBytes),
    ...batchGrowthCheck(Math.max(0, nextContentBytes - previousContentBytes)),
  ];
  const verdict = entitlements.reserveCount(userId, checks, () => {
    db.prepare(
      `UPDATE journal_entries SET ${updates.join(', ')} WHERE id = ? AND userId = ? AND language = ?`,
    ).run(...values);
    if (grown > 0) entitlements.recordUsage(userId, 'journalWordsPerMonth', grown);
  });
  if (!verdict.allowed) return planLimitResponse(c, verdict);

  return c.json({ success: true, updatedAt: now });
});

// DELETE /api/journal/:id
app.delete('/:id', (c) => {
  const id = c.req.param('id');
  const userId = getCurrentUserId(c);
  const lang = resolveLanguage(c.req.query('language'), userId);
  const entry = db
    .prepare('SELECT id FROM journal_entries WHERE id = ? AND userId = ? AND language = ?')
    .get(id, userId, lang);

  if (!entry) return c.json({ error: 'Entry not found' }, 404);

  db.prepare('DELETE FROM journal_entries WHERE id = ? AND userId = ? AND language = ?').run(
    id,
    userId,
    lang,
  );
  return c.json({ success: true });
});

// POST /api/journal/:id/correct — run the LLM correction on an entry and persist
// it (correctedBody + corrections, status → submitted).
app.post('/:id/correct', async (c) => {
  const id = c.req.param('id');
  const userId = getCurrentUserId(c);
  const lang = resolveLanguage(c.req.query('language'), userId);
  const entry = db
    .prepare('SELECT * FROM journal_entries WHERE id = ? AND userId = ? AND language = ?')
    .get(id, userId, lang) as JournalEntryRow | undefined;

  if (!entry) return c.json({ error: 'Entry not found' }, 404);
  if (!entry.body.trim()) return c.json({ error: 'Entry body is empty' }, 400);
  if (entry.corrections !== null) {
    return c.json({ error: 'Entry already has a correction' }, 400);
  }

  // Reserve the managed-LLM request before the provider call, refund on failure
  // (#222 review) — a check-then-record leaves a concurrent-request window.
  const llmVerdict = entitlements.reserve(userId, 'llmRequestsPerMonth');
  if (!llmVerdict.allowed) return planLimitResponse(c, llmVerdict);
  let reservation: UsageReservation | null = llmVerdict.reservation;

  try {
    const data = (await correctJournalText(userId, entry.body, entry.language, {
      byok: reservation.byok,
    })) as {
      correctedBody?: string;
      corrections?: unknown;
      critique?: unknown;
    };

    const correctedBody = typeof data.correctedBody === 'string' ? data.correctedBody : null;
    // A successful run always stores an array. null on the row means no run yet (#496).
    const correctionsList = Array.isArray(data.corrections) ? data.corrections : [];
    const corrections = JSON.stringify(correctionsList);
    const critique = parseCritique(data.critique);
    const critiqueJson = critique ? JSON.stringify(critique) : null;
    const previousContentBytes = journalContentBytes(entry);
    const nextContentBytes = journalContentBytes({
      body: entry.body,
      correctedBody,
      corrections,
      critique: critiqueJson,
    });
    const checks: AtomicLimitCheck[] = [
      ...growingRowCheck('maxJournalEntryBytes', nextContentBytes, previousContentBytes),
      ...aggregateGrowthCheck('maxJournalTextBytesTotal', nextContentBytes, previousContentBytes),
      ...batchGrowthCheck(Math.max(0, nextContentBytes - previousContentBytes)),
    ];
    const now = new Date().toISOString();
    let written = false;
    const storageVerdict = entitlements.reserveCount(userId, checks, () => {
      // The body guard keeps a correction off text the learner edited while the LLM ran.
      const result = db
        .prepare(
          `UPDATE journal_entries
           SET correctedBody = ?, corrections = ?, critique = ?, status = 'submitted', updatedAt = ?
           WHERE id = ? AND userId = ? AND language = ? AND body = ?`,
        )
        .run(correctedBody, corrections, critiqueJson, now, id, userId, lang, entry.body);
      written = result.changes > 0;
    });
    if (!storageVerdict.allowed) {
      // A correction the learner cannot save is not useful consumption. Return
      // the reserved allowance just as we do when the provider call fails.
      entitlements.refund(reservation);
      reservation = null;
      return planLimitResponse(c, storageVerdict);
    }

    // The provider ran, so the usage counts. A refund on a conflict would let a
    // client repeat an edit during each run and make provider calls without limit.
    reservation = null;

    if (!written) {
      const exists = db
        .prepare('SELECT 1 FROM journal_entries WHERE id = ? AND userId = ? AND language = ?')
        .get(id, userId, lang);
      if (!exists) return c.json({ error: 'Entry not found' }, 404);
      return c.json(
        {
          error: 'This entry changed while the correction ran. Ask for a correction again.',
          code: 'journal_conflict',
        },
        409,
      );
    }

    return c.json({ correctedBody, corrections: correctionsList, critique });
  } catch (error) {
    if (reservation) entitlements.refund(reservation);
    console.error('Journal correction error:', error);
    return c.json({ error: error instanceof Error ? error.message : 'Correction failed' }, 500);
  }
});

export default app;
