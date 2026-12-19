import { getFormatter } from '@/i18n';
import type { Correction, JournalEntry } from '@/lib/data-layer';

export function formatDate(dateStr: string) {
  const d = new Date(dateStr.includes('T') ? dateStr : dateStr + 'T00:00:00');
  return getFormatter().dateTime(d, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** "Thu 4", the day marker on the timeline. The month header carries the rest. */
export function formatTimelineDay(dateStr: string) {
  const d = new Date(dateStr.includes('T') ? dateStr : dateStr + 'T00:00:00');
  return getFormatter().dateTime(d, { weekday: 'short', day: 'numeric' });
}

/** "September 2026" — a month divider on the timeline. */
export function formatMonth(dateStr: string) {
  const d = new Date(dateStr.slice(0, 10) + 'T00:00:00');
  return getFormatter().dateTime(d, { month: 'long', year: 'numeric' });
}

/** The first line of the body with content, or an empty string. */
export function firstLine(body: string): string {
  return (
    body
      .split('\n')
      .find((line) => line.trim())
      ?.trim() ?? ''
  );
}

/**
 * What to call an entry: the learner's title when they wrote one, otherwise
 * the first line of the text. Empty when the entry has neither.
 */
export function entryLabel(entry: { title: string | null; body: string }): string {
  return entry.title?.trim() || firstLine(entry.body);
}

export function formatDateTime(isoStr: string) {
  const d = new Date(isoStr);
  return (
    getFormatter().dateTime(d, { weekday: 'short', day: 'numeric', month: 'short' }) +
    ' ' +
    getFormatter().dateTime(d, { hour: '2-digit', minute: '2-digit' })
  );
}

export type JournalBadge = 'draft' | 'saved' | 'perfect' | 'corrections';

export function journalBadge(entry: {
  status: JournalEntry['status'];
  corrections: Correction[] | null;
}): JournalBadge {
  if (entry.status === 'draft') return 'draft';
  if (entry.corrections === null) return 'saved';
  if (entry.corrections.length === 0) return 'perfect';
  return 'corrections';
}

export function splitDateParts(dateStr: string): { day: string; month: string; year: string } {
  const [year, month, day] = dateStr.slice(0, 10).split('-');
  return { day: day ?? '', month: month ?? '', year: year ?? '' };
}

/**
 * A draft the editor may change. A draft that already has a correction (only a
 * restore can make one) stays as it is, so the correction still fits the text.
 */
export function isEditableDraft(entry: {
  status: JournalEntry['status'];
  corrections: Correction[] | null;
}): boolean {
  return entry.status === 'draft' && entry.corrections === null;
}

/**
 * An id for a page before it reaches the server. `crypto.randomUUID` needs a
 * secure context, and a self-hosted box on plain http is not one.
 */
export function newEntryId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch {
      /* fall through */
    }
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
