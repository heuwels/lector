import { getTranslator } from '@/i18n/translator';
import { createJournalEntry, updateJournalDraft } from '@/lib/data-layer';
import { isNetworkFailure } from '@/lib/offline/status';
import type { DraftTransport, SaveFailure, SaveOutcome } from './save-pipeline';

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Turn a refused response into the reason the editor shows. */
export async function failureFor(res: Response): Promise<SaveFailure> {
  if (isNetworkFailure(res)) return { kind: 'offline' };
  if (res.status === 401) return { kind: 'signed-out' };
  if (res.status === 402) return { kind: 'subscription' };
  if (res.status === 429) return { kind: 'plan-limit' };
  const payload = await readJson(res);
  if (res.status === 409 && payload.entry && typeof payload.entry === 'object') {
    const entry = payload.entry as { body?: unknown; title?: unknown; updatedAt?: unknown };
    if (typeof entry.body === 'string' && typeof entry.updatedAt === 'string') {
      return {
        kind: 'conflict',
        server: {
          body: entry.body,
          title: typeof entry.title === 'string' ? entry.title : null,
          updatedAt: entry.updatedAt,
        },
      };
    }
  }
  const message = typeof payload.error === 'string' ? payload.error : `HTTP ${res.status}`;
  return { kind: 'refused', status: res.status, message };
}

/**
 * The journal API as the save pipeline sees it. Autosave writes never trigger
 * the hard 401 / 402 redirect: the editor shows the reason and keeps the text.
 */
export const journalDraftTransport: DraftTransport = {
  async create(id, draft, options) {
    const res = await createJournalEntry(draft.text, draft.title, {
      id,
      keepalive: options.keepalive,
      authRedirect: false,
    });
    if (!res.ok) return { ok: false, failure: await failureFor(res) };
    const payload = await readJson(res);
    if (typeof payload.id !== 'string') {
      return {
        ok: false,
        failure: {
          kind: 'refused',
          status: res.status,
          message: getTranslator('journal.saveFailure')('noId'),
        },
      };
    }
    const existing = payload.existing as { body?: unknown; title?: unknown } | undefined;
    return {
      ok: true,
      value: {
        id: payload.id,
        updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : '',
        ...(existing && typeof existing.body === 'string'
          ? {
              existing: {
                body: existing.body,
                title: typeof existing.title === 'string' ? existing.title : null,
              },
            }
          : {}),
      },
    };
  },
  async update(id, draft, baseUpdatedAt, options): Promise<SaveOutcome<{ updatedAt: string }>> {
    const res = await updateJournalDraft(id, draft.text, draft.title, {
      baseUpdatedAt,
      submit: options.submit,
      keepalive: options.keepalive,
      authRedirect: false,
    });
    if (!res.ok) return { ok: false, failure: await failureFor(res) };
    const payload = await readJson(res);
    return {
      ok: true,
      value: { updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : '' },
    };
  },
};
