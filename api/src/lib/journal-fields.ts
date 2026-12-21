/**
 * Shared rules for the journal columns that the API writes from more than one
 * place (the journal routes and the backup restore), so a restored row can
 * always be saved again by the editor.
 */

export const MAX_TITLE_LENGTH = 120;

/**
 * Trim a title and cut it to MAX_TITLE_LENGTH UTF-16 units (the unit the
 * editor's `maxLength` and the PUT check count). A cut never leaves half of a
 * surrogate pair. Blank becomes null.
 */
export function normalizeTitle(raw: string): string | null {
  let title = raw.trim();
  if (title.length > MAX_TITLE_LENGTH) {
    title = title.slice(0, MAX_TITLE_LENGTH);
    const last = title.charCodeAt(title.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) title = title.slice(0, -1);
    title = title.trimEnd();
  }
  return title || null;
}

/** Parse stored JSON text. Bad text yields null instead of an exception. */
export function parseStoredJson(raw: string | null | undefined): unknown {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export type JournalCritique = {
  strengths: string[];
  weaknesses: string[];
};

export function parseCritique(raw: unknown): JournalCritique | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const strings = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      : [];
  const strengths = strings(record.strengths);
  const weaknesses = strings(record.weaknesses);
  if (strengths.length === 0 && weaknesses.length === 0) return null;
  return { strengths, weaknesses };
}

/** Stored corrections as an array, or null when there is none or it cannot be read. */
export function parseStoredCorrections(raw: string | null | undefined): unknown[] | null {
  const value = parseStoredJson(raw);
  return Array.isArray(value) ? value : null;
}
