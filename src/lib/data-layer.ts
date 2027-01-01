/**
 * Data Layer — persistence via the Hono API.
 *
 * All persistence goes through apiFetch() to the Hono API directly; the Next.js
 * `/api/*` proxy routes were removed in #188. Shared domain types live in
 * src/types.
 */

import {
  DEFAULT_LANGUAGE,
  foldWord,
  getLanguageConfig,
  isValidLanguageCode,
  lookupByVocabKeys,
} from './languages';
import { apiFetch, apiUrl } from './api-base';
import type { Messages } from '@/i18n/messages';
import { getTranslator } from '@/i18n/translator';
import { activeTenantId, readLanguageCache } from './language-cache';
import {
  cachedQuery,
  clearTenantQueries,
  invalidateQueries,
  subscribeInvalidation,
  type QueryKey,
} from './query-cache';
import {
  classifyResponse,
  enqueue,
  pendingItems,
  pendingWordStates,
  type QueueItem,
  type QueuedOp,
  type SendOutcome,
} from './offline/queue';
import {
  deleteSnapshot,
  loadSnapshot,
  patchKnownWordsSnapshot,
  saveSnapshot,
  type SnapshotKey,
  type SnapshotKind,
} from './offline/snapshots';
import { isNetworkFailure } from './offline/status';

// Active language helper — reads the tenant-keyed cache (#281), falls back
// to the default (SSR, cloud pre-session, or simply nothing cached yet).
export function getActiveLanguage(): string {
  return readLanguageCache() || DEFAULT_LANGUAGE;
}

/** The active language's full pack (non-hook twin of useActiveLanguage). */
export function getActivePack() {
  const code = getActiveLanguage();
  return getLanguageConfig(isValidLanguageCode(code) ? code : DEFAULT_LANGUAGE);
}

function langParam(prefix: '?' | '&' = '?'): string {
  return `${prefix}language=${getActiveLanguage()}`;
}

/** `language` is the language of the row. Without it, the API uses the active one of the account. */
function rowLanguageParam(language?: string): string {
  return language ? `?language=${language}` : '';
}

function activeLanguageQueryKey(
  scope: string,
  params?: QueryKey['params'],
  language: string = getActiveLanguage(),
): QueryKey | null {
  const tenant = activeTenantId();
  if (tenant === null) return null;
  return { tenant, language, scope, params };
}

function activeTenantQueryKey(scope: string, params?: QueryKey['params']): QueryKey | null {
  const tenant = activeTenantId();
  if (tenant === null) return null;
  return { tenant, scope, params };
}

function invalidateActiveScope(scope: string): void {
  const tenant = activeTenantId();
  if (tenant !== null) invalidateQueries({ tenant, scope });
}

const COLLECTIONS_QUERY_SCOPE = 'collections';
const VOCAB_QUERY_SCOPE = 'vocab';
const DAILY_STATS_QUERY_SCOPE = 'stats:daily';
const FLUENCY_STATS_QUERY_SCOPE = 'stats:fluency';
const READING_STATS_QUERY_SCOPE = 'stats:reading';
const READINGS_QUERY_SCOPE = 'readings';

function invalidateCollections(): void {
  invalidateActiveScope(COLLECTIONS_QUERY_SCOPE);
}

function invalidateVocab(): void {
  invalidateActiveScope(VOCAB_QUERY_SCOPE);
}

function invalidateDailyStats(): void {
  invalidateActiveScope(DAILY_STATS_QUERY_SCOPE);
}

function invalidateFluencyStats(): void {
  invalidateActiveScope(FLUENCY_STATS_QUERY_SCOPE);
}

function invalidateReadingStats(): void {
  invalidateActiveScope(READING_STATS_QUERY_SCOPE);
}

/** The error a failed write throws. `status` is the HTTP status of the response. */
export type ApiError = Error & { status: number };

/** A key of the `shared.dataLayer` messages. */
type DataLayerMessage = keyof Messages['shared']['dataLayer'];

/** The text of a message, in the interface language at the time of the call. */
function messageText(key: DataLayerMessage): string {
  return getTranslator('shared.dataLayer')(key);
}

async function apiError(res: Response, fallback: DataLayerMessage): Promise<ApiError> {
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { error?: unknown };
  const message = typeof body.error === 'string' ? body.error : messageText(fallback);
  return Object.assign(new Error(message), { status: res.status });
}

async function requireOk(res: Response, fallback: DataLayerMessage): Promise<void> {
  if (!res.ok) throw await apiError(res, fallback);
}

// ============================================================================
// On-device copies (#682)
// ============================================================================

/** The API is out of reach and the device has no saved copy of the data. */
export class OfflineDataError extends Error {
  constructor(message = messageText('offlinePage')) {
    super(message);
    this.name = 'OfflineDataError';
  }
}

function snapshotKey(kind: SnapshotKind, id: string): SnapshotKey | null {
  const tenant = activeTenantId();
  return tenant === null ? null : { tenant, kind, id };
}

function rememberSnapshot(key: SnapshotKey | null, value: unknown): void {
  if (key) void saveSnapshot(key, value).catch(() => {});
}

async function savedSnapshot<T>(key: SnapshotKey | null): Promise<T | undefined> {
  if (!key) return undefined;
  return loadSnapshot<T>(key).catch(() => undefined);
}

/**
 * GET `path` and keep a copy on the device. When the API is out of reach or
 * answers 5xx, return the saved copy. `whenMissing` gives the result for a 4xx,
 * or when there is no copy.
 */
async function getWithSnapshot<T>(
  key: SnapshotKey | null,
  path: string,
  whenMissing: (res: Response) => T,
): Promise<T> {
  const res = await apiFetch(path);
  if (isNetworkFailure(res) || res.status >= 500) {
    const saved = await savedSnapshot<T>(key);
    return saved !== undefined ? saved : whenMissing(res);
  }
  if (!res.ok) {
    if (res.status === 404 && key) void deleteSnapshot(key).catch(() => {});
    return whenMissing(res);
  }
  const value = (await res.json()) as T;
  rememberSnapshot(key, value);
  return value;
}

// Re-export the shared domain types for convenience
export type {
  WordState,
  VocabType,
  ClozeMasteryLevel,
  ClozeSource,
  ClozeCollection,
  Collection,
  CollectionGroup,
  Lesson,
  LessonSummary,
  VocabEntry,
  KnownWord,
  ClozeSentence,
  DailyStats,
  Settings,
  TranscriptSegment,
  AudioTranscriptSegment,
  TranscriptionStatus,
} from '@/types';

export type { ReadingStats } from './stats-derive';

import type {
  WordState,
  Collection,
  CollectionGroup,
  Lesson,
  LessonSummary,
  SimplifiedLesson,
  VocabEntry,
  KnownWord,
  ClozeSentence,
  DailyStats,
  ClozeCollection,
  ClozeMasteryLevel,
  AudioTranscriptSegment,
  WordCoverage,
} from '@/types';

// ============================================================================
// Helper Functions - Collections
// ============================================================================

export async function getAllCollections(): Promise<Collection[]> {
  return cachedQuery(activeLanguageQueryKey(COLLECTIONS_QUERY_SCOPE), async () => {
    const language = getActiveLanguage();
    return getWithSnapshot<Collection[]>(
      snapshotKey('collections', language),
      `/api/collections?language=${language}`,
      () => [],
    );
  });
}

/** Reads the list from the API again, past the query cache. */
export async function refreshCollections(): Promise<Collection[]> {
  invalidateCollections();
  return getAllCollections();
}

/** Known-word coverage by collection id. Empty when the API is out of reach. */
export async function getLibraryCoverage(): Promise<Record<string, WordCoverage>> {
  const res = await apiFetch(`/api/collections/coverage?language=${getActiveLanguage()}`);
  if (!res.ok) return {};
  return ((await res.json()) as { collections: Record<string, WordCoverage> }).collections;
}

export interface CollectionCoverage {
  collection: WordCoverage | null;
  lessons: Record<string, WordCoverage>;
}

export async function getCollectionCoverage(id: string): Promise<CollectionCoverage> {
  const res = await apiFetch(`/api/collections/${id}/coverage`);
  if (!res.ok) return { collection: null, lessons: {} };
  return res.json();
}

export async function analyseCollection(id: string): Promise<void> {
  const res = await apiFetch(`/api/collections/${id}/complexity`, { method: 'POST' });
  await requireOk(res, 'complexityFailed');
  invalidateCollections();
}

export async function getCollection(
  id: string,
  language?: string,
): Promise<Collection | undefined> {
  return getWithSnapshot<Collection | undefined>(
    snapshotKey('collection', id),
    `/api/collections/${id}${rowLanguageParam(language)}`,
    () => undefined,
  );
}

export async function createCollection(data: {
  title: string;
  author?: string;
  groupId?: string | null;
}): Promise<string> {
  const res = await apiFetch('/api/collections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, language: getActiveLanguage() }),
  });
  if (!res.ok) throw await apiError(res, 'collectionCreateFailed');
  const { id } = await res.json();
  invalidateCollections();
  invalidateReadingStats();
  return id;
}

export async function reorderCollections(ids: string[]): Promise<void> {
  const res = await apiFetch('/api/collections/reorder', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  await requireOk(res, 'collectionsReorderFailed');
  invalidateCollections();
}

export async function deleteCollection(id: string): Promise<void> {
  const res = await apiFetch(`/api/collections/${id}`, { method: 'DELETE' });
  await requireOk(res, 'collectionDeleteFailed');
  invalidateCollections();
  invalidateReadingStats();
}

export async function updateCollection(
  id: string,
  data: { title?: string; author?: string; groupId?: string | null },
  language?: string,
): Promise<void> {
  const res = await apiFetch(`/api/collections/${id}${rowLanguageParam(language)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  await requireOk(res, 'collectionUpdateFailed');
  invalidateCollections();
  invalidateReadingStats();
}

// ============================================================================
// Helper Functions - Groups
// ============================================================================

export async function getAllGroups(): Promise<CollectionGroup[]> {
  return getWithSnapshot<CollectionGroup[]>(snapshotKey('groups', 'all'), '/api/groups', () => []);
}

export async function createGroup(name: string): Promise<string> {
  const res = await apiFetch('/api/groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  await requireOk(res, 'groupCreateFailed');
  const { id } = await res.json();
  return id;
}

export async function updateGroup(
  id: string,
  data: { name?: string; sortOrder?: number },
): Promise<void> {
  const res = await apiFetch(`/api/groups/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  await requireOk(res, 'groupUpdateFailed');
  invalidateCollections();
}

export async function deleteGroup(id: string): Promise<void> {
  const res = await apiFetch(`/api/groups/${id}`, { method: 'DELETE' });
  await requireOk(res, 'groupDeleteFailed');
  invalidateCollections();
}

// ============================================================================
// Helper Functions - Lessons
// ============================================================================

export async function getLessonsForCollection(collectionId: string): Promise<LessonSummary[]> {
  return getWithSnapshot<LessonSummary[]>(
    snapshotKey('collection-lessons', collectionId),
    `/api/collections/${collectionId}/lessons`,
    () => [],
  );
}

/** Throws OfflineDataError when the API is out of reach and the lesson is not on the device. */
export async function getLesson(id: string, language?: string): Promise<Lesson | undefined> {
  return getWithSnapshot<Lesson | undefined>(
    snapshotKey('lesson', id),
    `/api/lessons/${id}${rowLanguageParam(language)}`,
    (res) => {
      if (isNetworkFailure(res)) {
        throw new OfflineDataError(messageText('offlineLesson'));
      }
      return undefined;
    },
  );
}

export async function getSimplifiedLesson(id: string): Promise<SimplifiedLesson | null> {
  const simplified = await getWithSnapshot<SimplifiedLesson | null>(
    snapshotKey('lesson-simplified', id),
    `/api/lessons/${id}/simplified`,
    () => null,
  );
  // The readings of a lesson also cover the words of its simplified version.
  if (simplified?.status) invalidateActiveScope(READINGS_QUERY_SCOPE);
  return simplified;
}

/**
 * Starts the LLM job for the next part, or continues one that stopped.
 * `position` is where the learner reads, from 0 to 1.
 */
export async function simplifyLesson(id: string, position: number): Promise<SimplifiedLesson> {
  const res = await apiFetch(`/api/lessons/${id}/simplified`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ position }),
  });
  await requireOk(res, 'simplifyFailed');
  invalidateActiveScope(READINGS_QUERY_SCOPE);
  return res.json();
}

export async function addLessonToCollection(
  collectionId: string,
  data: { title: string; textContent: string },
): Promise<string> {
  const res = await apiFetch(`/api/collections/${collectionId}/lessons`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw await apiError(res, 'lessonCreateFailed');
  const { id } = await res.json();
  invalidateCollections();
  invalidateReadingStats();
  return id;
}

export async function updateLesson(
  id: string,
  data: { title?: string; textContent?: string },
  language?: string,
): Promise<void> {
  const res = await apiFetch(`/api/lessons/${id}${rowLanguageParam(language)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  await requireOk(res, 'lessonUpdateFailed');
  invalidateReadingStats();
  // An edit can add words the cached readings have no entry for, so drop them
  // and let the reader fetch the set for the new text (#289 4.4).
  if (data.textContent !== undefined) invalidateActiveScope(READINGS_QUERY_SCOPE);
}

export async function deleteLesson(id: string): Promise<void> {
  const res = await apiFetch(`/api/lessons/${id}`, { method: 'DELETE' });
  await requireOk(res, 'lessonDeleteFailed');
  invalidateCollections();
  invalidateReadingStats();
}

export async function reorderLessons(collectionId: string, ids: string[]): Promise<void> {
  const res = await apiFetch(`/api/collections/${collectionId}/lessons/reorder`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  await requireOk(res, 'lessonsReorderFailed');
}

export async function updateLessonProgress(
  id: string,
  progress: { scrollPosition?: number; percentComplete?: number; playbackPosition?: number },
  options: { keepalive?: boolean } = {},
): Promise<boolean> {
  const res = await apiFetch(`/api/lessons/${id}/progress`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(progress),
    // A write issued while the learner leaves races the navigation that caused
    // it; without `keepalive` the browser cancels it and it never lands.
    ...(options.keepalive ? { keepalive: true } : {}),
  });
  // Reader scroll persistence is intentionally best-effort. A transient
  // failure must not interrupt reading or create an unhandled rejection.
  if (res.ok) {
    invalidateCollections();
    invalidateReadingStats();
  }
  return res.ok;
}

/** Marks the lesson complete. Throws when the API refuses. */
export async function completeLesson(id: string): Promise<void> {
  const res = await apiFetch(`/api/lessons/${id}/complete`, { method: 'PUT' });
  if (!res.ok) throw new Error(`Complete lesson failed: ${res.status}`);
  invalidateCollections();
  invalidateReadingStats();
}

export async function importEpub(
  file: File,
  groupId?: string | null,
): Promise<{
  collectionId: string;
  title: string;
  author: string;
  lessonCount: number;
}> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('language', getActiveLanguage());
  if (groupId) formData.append('groupId', groupId);
  const res = await apiFetch('/api/import/epub', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || messageText('epubImportFailed'));
  }
  const imported = await res.json();
  invalidateCollections();
  invalidateReadingStats();
  return imported;
}

export async function importAudio(
  file: File,
  title?: string,
  groupId?: string | null,
): Promise<{
  collectionId: string;
  lessonId: string;
  title: string;
  audioDurationMs: number | null;
  transcriptionStatus: 'pending';
}> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('language', getActiveLanguage());
  if (title) formData.append('title', title);
  if (groupId) formData.append('groupId', groupId);
  const res = await apiFetch('/api/import/audio', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || messageText('audioImportFailed'));
  }
  const imported = await res.json();
  invalidateCollections();
  invalidateReadingStats();
  return imported;
}

/** Transcript segments for listen-along (#185); empty until transcription is done. */
export async function getLessonSegments(lessonId: string): Promise<AudioTranscriptSegment[]> {
  const res = await apiFetch(`/api/lessons/${lessonId}/segments`);
  if (!res.ok) return [];
  return res.json();
}

/** Direct (range-seekable) audio URL for an audio-backed lesson — feed it to <audio src>. */
export function lessonAudioUrl(lessonId: string): string {
  return apiUrl(`/api/lessons/${lessonId}/audio`);
}

export async function retryTranscription(lessonId: string): Promise<void> {
  const res = await apiFetch(`/api/lessons/${lessonId}/retry-transcription`, { method: 'POST' });
  await requireOk(res, 'transcriptionRetryFailed');
  invalidateCollections();
}

export async function createStandaloneLesson(data: {
  title: string;
  author: string;
  textContent: string;
  groupId?: string | null;
}): Promise<{ collectionId: string; lessonId: string }> {
  // Create a collection with a single lesson
  const collectionId = await createCollection({
    title: data.title,
    author: data.author,
    groupId: data.groupId ?? null,
  });
  const res = await apiFetch(`/api/collections/${collectionId}/lessons`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: data.title, textContent: data.textContent }),
  });
  if (!res.ok) {
    // The operation spans two legacy endpoints. If the authoritative lesson
    // limit rejects the second half, remove the collection created solely for
    // this import so a capped Free account does not accumulate empty shells.
    await apiFetch(`/api/collections/${collectionId}`, { method: 'DELETE' });
    invalidateCollections();
    invalidateReadingStats();
    throw await apiError(res, 'importedLessonCreateFailed');
  }
  const { id: lessonId } = await res.json();
  invalidateCollections();
  invalidateReadingStats();
  return { collectionId, lessonId };
}

// ---------------------------------------------------------------------------
// YouTube transcript import (#334)
// ---------------------------------------------------------------------------

export interface YouTubeCaptionTrack {
  languageCode: string;
  languageName: string;
  kind: 'standard' | 'asr';
}

export interface YouTubeResolveResult {
  videoId: string;
  title: string;
  channel: string;
  tracks: YouTubeCaptionTrack[];
}

/** Discriminated result so the modal can show an actionable message per code. */
export type YouTubeResolveResponse =
  | { ok: true; data: YouTubeResolveResult }
  | { ok: false; code: string; message: string };

/** List a video's available caption tracks + metadata (no persistence). */
export async function resolveYouTubeTranscript(url: string): Promise<YouTubeResolveResponse> {
  const res = await apiFetch('/api/import/youtube/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      code: body.code || 'FETCH_FAILED',
      message: body.error || messageText('youtubeResolveFailed'),
    };
  }
  return { ok: true, data: body as YouTubeResolveResult };
}

/** Import a chosen caption track as a timestamped transcript lesson. */
export async function importYouTubeTranscript(input: {
  url: string;
  languageCode: string;
  kind: 'standard' | 'asr';
  groupId?: string | null;
}): Promise<{ collectionId: string; lessonId: string; title: string; segmentCount: number }> {
  const res = await apiFetch('/api/import/youtube', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, language: getActiveLanguage() }),
  });
  if (!res.ok) throw await apiError(res, 'transcriptImportFailed');
  const imported = await res.json();
  invalidateCollections();
  invalidateReadingStats();
  return imported;
}

// ============================================================================
// Helper Functions - Vocabulary
// ============================================================================

export async function getAllVocab(): Promise<VocabEntry[]> {
  return cachedQuery(activeLanguageQueryKey(VOCAB_QUERY_SCOPE, ['all']), async () => {
    const res = await apiFetch(`/api/vocab${langParam()}`);
    const vocab = await res.json();
    return vocab.map((v: Record<string, unknown>) => ({
      ...v,
      stateUpdatedAt: new Date(v.stateUpdatedAt as string),
      createdAt: new Date(v.createdAt as string),
    }));
  });
}

/**
 * Per-word readings for one lesson's annotation layer (#289 4.4), keyed by the
 * FOLDED word so the reader can look one up with the key it already folds for
 * word state. Empty when the language declares no annotation source.
 *
 * `language` is passed explicitly and must be the LESSON's, not the active one.
 * The reader tokenizes with the lesson's pack (MarkdownReader picks
 * `lesson.language` over `activeLang` on purpose), so keying this cache on the
 * active language would serve a zh lesson no readings whenever the client's
 * active language differs.
 *
 * The returned Map is fetched once per lesson and never patched, so callers can
 * compare it by identity — which is what keeps the reader's per-block memo
 * comparator cheap.
 */
export async function getLessonReadings(
  lessonId: string,
  language: string,
): Promise<Map<string, string>> {
  const result = await cachedQuery(
    activeLanguageQueryKey(READINGS_QUERY_SCOPE, ['lesson', lessonId], language),
    async () => {
      const res = await apiFetch(`/api/lessons/${lessonId}/readings?language=${language}`);
      // THROW rather than answer an empty map. A failure that returns `{}` is
      // indistinguishable from a lesson that genuinely has no readings, so the
      // cache stored it as a real result and the reader drew no ruby until it
      // remounted. A rejection makes `cachedQuery` drop the entry instead, so
      // the next attempt asks again.
      if (!res.ok) throw await apiError(res, 'readingsLoadFailed');
      return (await res.json()) as Record<string, string>;
    },
  );
  return new Map(Object.entries(result ?? {}));
}

export async function getVocabEntry(id: string): Promise<VocabEntry | undefined> {
  return cachedQuery(activeLanguageQueryKey(VOCAB_QUERY_SCOPE, ['id', id]), async () => {
    const res = await apiFetch(`/api/vocab/${id}`);
    if (!res.ok) return undefined;
    const data = await res.json();
    return {
      ...data,
      stateUpdatedAt: new Date(data.stateUpdatedAt),
      createdAt: new Date(data.createdAt),
    };
  });
}

export async function getVocabByText(text: string): Promise<VocabEntry | undefined> {
  // The server filters by exact text (#240) — newest row first, so [0] matches
  // what the old client-side `.find()` over the DESC-ordered list returned.
  try {
    return await cachedQuery(
      activeLanguageQueryKey(VOCAB_QUERY_SCOPE, ['text', text]),
      async () => {
        const res = await apiFetch(`/api/vocab${langParam()}&text=${encodeURIComponent(text)}`);
        // Thrown, not returned, so the cache does not keep "no entry" for a lookup that never ran.
        if (isNetworkFailure(res)) throw new OfflineDataError();
        const vocab = await res.json();
        const match = Array.isArray(vocab) ? vocab[0] : undefined;
        if (!match) return undefined;
        return {
          ...match,
          stateUpdatedAt: new Date(match.stateUpdatedAt),
          createdAt: new Date(match.createdAt),
        };
      },
    );
  } catch (error) {
    if (error instanceof OfflineDataError) return undefined;
    throw error;
  }
}

/**
 * `queueOffline`: when the API is out of reach, or older changes still wait in
 * the queue, put this change in the on-device queue and report it as saved.
 */
export interface WordWriteOptions {
  queueOffline?: boolean;
}

async function hasQueuedChanges(tenant: string): Promise<boolean> {
  return (await pendingItems(tenant).catch(() => [])).length > 0;
}

/** False when the device cannot store the change either. */
async function queueWordChange(tenant: string, op: QueuedOp): Promise<boolean> {
  try {
    await enqueue(tenant, op);
  } catch {
    return false;
  }
  invalidateVocab();
  return true;
}

function rememberWordState(language: string, text: string, state: WordState): void {
  const tenant = activeTenantId();
  if (tenant === null) return;
  void patchKnownWordsSnapshot(tenant, language, { [text]: state }).catch(() => {});
}

export async function saveVocab(
  entry: VocabEntry,
  options: WordWriteOptions = {},
): Promise<string | null> {
  const language = getActiveLanguage();
  const tenant = activeTenantId();
  const op: QueuedOp = { type: 'vocab.upsert', language, entry };
  if (options.queueOffline && tenant !== null && (await hasQueuedChanges(tenant))) {
    return (await queueWordChange(tenant, op)) ? entry.id : null;
  }

  const res = await apiFetch('/api/vocab', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...entry, language }),
  });
  if (options.queueOffline && tenant !== null && isNetworkFailure(res)) {
    return (await queueWordChange(tenant, op)) ? entry.id : null;
  }
  // null = not persisted (#232) — the reader's word-save handlers gate their
  // optimistic UI on this.
  if (!res.ok) return null;
  invalidateVocab();
  invalidateFluencyStats();
  rememberWordState(language, entry.text, entry.state);
  const { id } = await res.json();
  return id;
}

/** `text` is the folded word key. The queue needs it to show the state before the server has it. */
export async function updateVocabState(
  id: string,
  state: WordState,
  options: WordWriteOptions & { text?: string } = {},
): Promise<boolean> {
  const language = getActiveLanguage();
  const tenant = activeTenantId();
  const canQueue = options.queueOffline && options.text !== undefined && tenant !== null;
  const op: QueuedOp = { type: 'vocab.state', language, id, text: options.text ?? '', state };
  if (canQueue && (await hasQueuedChanges(tenant))) return queueWordChange(tenant, op);

  const res = await apiFetch(`/api/vocab/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
  });
  if (canQueue && isNetworkFailure(res)) return queueWordChange(tenant, op);
  if (res.ok) {
    invalidateVocab();
    invalidateFluencyStats();
    if (options.text !== undefined) rememberWordState(language, options.text, state);
  }
  return res.ok;
}

async function sendResponseOutcome(res: Response): Promise<SendOutcome> {
  let planLimit = false;
  if (res.status === 429) {
    const body = (await res
      .clone()
      .json()
      .catch(() => ({}))) as { error?: unknown };
    planLimit = body.error === 'plan_limit';
  }
  return classifyResponse({
    status: res.status,
    networkFailure: isNetworkFailure(res),
    planLimit,
  });
}

function changedAfter(row: { stateUpdatedAt?: unknown } | undefined, item: QueueItem): boolean {
  if (!row || item.afterOwnWrite || typeof row.stateUpdatedAt !== 'string') return false;
  const serverTime = Date.parse(row.stateUpdatedAt);
  return Number.isFinite(serverTime) && serverTime > item.createdAt;
}

function putState(id: string, state: WordState): Promise<Response> {
  return apiFetch(`/api/vocab/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
  });
}

/**
 * Replay one queued change.
 *
 * A new word looks up the server row by text first: the offline device could
 * not see a row that already existed, and a second row for one word is a
 * duplicate. A change older than the last state change of the server row is
 * stale. `stateUpdatedAt` is server time and `createdAt` is device time.
 */
export async function sendQueuedOp(item: QueueItem): Promise<SendOutcome> {
  const op = item.op;
  let res: Response;
  let rowId: string;
  if (op.type === 'vocab.upsert') {
    const lookup = await apiFetch(
      `/api/vocab?language=${op.language}&text=${encodeURIComponent(op.entry.text)}`,
    );
    const lookupOutcome = await sendResponseOutcome(lookup);
    if (lookupOutcome.kind !== 'done') return lookupOutcome;
    const rows = (await lookup.json()) as unknown;
    const existing = Array.isArray(rows)
      ? (rows[0] as { id?: string; stateUpdatedAt?: unknown } | undefined)
      : undefined;
    if (changedAfter(existing, item)) return { kind: 'stale' };
    if (existing?.id && existing.id !== op.entry.id) {
      rowId = existing.id;
      res = await putState(rowId, op.entry.state);
    } else {
      rowId = op.entry.id;
      res = await apiFetch('/api/vocab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...op.entry, language: op.language }),
      });
    }
  } else {
    rowId = op.id;
    if (!item.afterOwnWrite) {
      const current = await apiFetch(`/api/vocab/${op.id}`);
      const currentOutcome = await sendResponseOutcome(current);
      if (currentOutcome.kind !== 'done') return currentOutcome;
      if (changedAfter((await current.json()) as { stateUpdatedAt?: unknown }, item)) {
        return { kind: 'stale' };
      }
    }
    res = await putState(op.id, op.state);
  }

  const outcome = await sendResponseOutcome(res);
  if (outcome.kind === 'done') {
    invalidateVocab();
    invalidateFluencyStats();
    const text = op.type === 'vocab.upsert' ? op.entry.text : op.text;
    const state = op.type === 'vocab.upsert' ? op.entry.state : op.state;
    rememberWordState(op.language, text, state);
    return { kind: 'done', rowId };
  }
  return outcome;
}

/** Persist the editable fields exposed by the vocab detail modal in one write. */
export async function updateVocabEntry(
  id: string,
  updates: Partial<Pick<VocabEntry, 'state' | 'translation' | 'sentence'>>,
): Promise<void> {
  const res = await apiFetch(`/api/vocab/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw await apiError(res, 'vocabUpdateFailed');
  invalidateVocab();
  invalidateFluencyStats();
}

export async function getVocabByState(state: WordState): Promise<VocabEntry[]> {
  return cachedQuery(activeLanguageQueryKey(VOCAB_QUERY_SCOPE, ['state', state]), async () => {
    const res = await apiFetch(`/api/vocab${langParam()}&state=${state}`);
    const vocab = await res.json();
    return vocab.map((v: Record<string, unknown>) => ({
      ...v,
      stateUpdatedAt: new Date(v.stateUpdatedAt as string),
      createdAt: new Date(v.createdAt as string),
    }));
  });
}

export async function getVocabForBook(bookId: string): Promise<VocabEntry[]> {
  return cachedQuery(activeLanguageQueryKey(VOCAB_QUERY_SCOPE, ['book', bookId]), async () => {
    const res = await apiFetch(`/api/vocab${langParam()}&bookId=${bookId}`);
    const vocab = await res.json();
    return vocab.map((v: Record<string, unknown>) => ({
      ...v,
      stateUpdatedAt: new Date(v.stateUpdatedAt as string),
      createdAt: new Date(v.createdAt as string),
    }));
  });
}

export async function getUnpushedVocab(): Promise<VocabEntry[]> {
  return cachedQuery(activeLanguageQueryKey(VOCAB_QUERY_SCOPE, ['unpushed']), async () => {
    const res = await apiFetch(`/api/vocab${langParam()}&unpushed=true`);
    const vocab = await res.json();
    return vocab.map((v: Record<string, unknown>) => ({
      ...v,
      stateUpdatedAt: new Date(v.stateUpdatedAt as string),
      createdAt: new Date(v.createdAt as string),
    }));
  });
}

export async function markVocabPushedToAnki(id: string, ankiNoteId: number): Promise<number> {
  const res = await apiFetch(`/api/vocab/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pushedToAnki: true, ankiNoteId }),
  });
  if (res.ok) invalidateVocab();
  return res.ok ? 1 : 0;
}

export async function deleteVocabEntry(id: string): Promise<void> {
  const res = await apiFetch(`/api/vocab/${id}`, { method: 'DELETE' });
  await requireOk(res, 'vocabDeleteFailed');
  invalidateVocab();
  invalidateFluencyStats();
}

export async function bulkDeleteVocabEntries(
  vocabIDs: string[],
): Promise<{ success: boolean; message: string }> {
  const req = await apiFetch(`/api/vocab/bulk-delete`, {
    body: JSON.stringify({ vocabIDs }),
    headers: {
      'Content-Type': 'application/json',
    },
    method: 'POST',
  });

  const res = await req.json();

  if (!req.ok) {
    return {
      success: false,
      message: res.error?.message,
    };
  }

  invalidateVocab();
  invalidateFluencyStats();

  return res;
}

// ============================================================================
// Helper Functions - Known Words (Fast Lookup)
// ============================================================================

export async function getWordState(word: string): Promise<WordState | undefined> {
  const map = await getKnownWordsMap();
  return lookupByVocabKeys(map, word, getActivePack());
}

export async function updateWordState(word: string, state: WordState): Promise<boolean> {
  // Signals success (#232): apiFetch never throws (it returns a synthetic 502
  // on network failure), so callers must check res.ok or a failed save looks
  // exactly like a successful one.
  const res = await apiFetch('/api/known-words', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      updates: [{ word: foldWord(word, getActivePack()), state }],
      language: getActiveLanguage(),
    }),
  });
  if (res.ok) invalidateFluencyStats();
  return res.ok;
}

/**
 * The server map, or the saved copy when the API is out of reach. Queued
 * changes that the server does not have yet are applied on top.
 *
 * `requireServer` throws when the server does not send its map. Use it when the
 * map decides what is written: a word that is missing from an old copy or an
 * empty map looks like a word without a level.
 */
export async function getKnownWordsMap({
  requireServer = false,
}: { requireServer?: boolean } = {}): Promise<Map<string, WordState>> {
  const language = getActiveLanguage();
  const path = `/api/known-words?language=${language}`;
  let data: Record<string, WordState>;
  if (requireServer) {
    const res = await apiFetch(path);
    await requireOk(res, 'offlinePage');
    data = (await res.json()) as Record<string, WordState>;
  } else {
    data = await getWithSnapshot<Record<string, WordState>>(
      snapshotKey('known-words', language),
      path,
      () => ({}),
    );
  }
  const map = new Map(Object.entries(data) as [string, WordState][]);
  const tenant = activeTenantId();
  if (tenant === null) return map;
  const queued = await pendingItems(tenant).catch(() => []);
  for (const [word, state] of pendingWordStates(queued, language)) map.set(word, state);
  return map;
}

// ============================================================================
// Plan entitlements (#222) — informational; enforcement is server-side
// ============================================================================

export interface ClientEntitlements {
  plan: 'free' | 'cloud' | 'plus' | 'unlimited';
  byok: boolean;
  limits: Record<string, number | null>;
  usage: Record<string, number>;
  periods: { day: string; month: string };
}

let entitlementsCache: {
  tenantId: string;
  value: ClientEntitlements;
  at: number;
} | null = null;

/** Provider/funding changes alter effective limits immediately. */
export function invalidateEntitlementsCache(): void {
  entitlementsCache = null;
}

/**
 * The account's plan limits + this month's usage, cached for five minutes —
 * surfaces read it to REFLECT limits (reader selection cap, journal meter);
 * the API enforces them regardless. Null when the endpoint is unavailable
 * (network hiccup) — callers must treat null as "don't reflect anything".
 */
export async function getEntitlements(): Promise<ClientEntitlements | null> {
  const tenantId = activeTenantId();
  if (
    tenantId !== null &&
    entitlementsCache?.tenantId === tenantId &&
    Date.now() - entitlementsCache.at < 5 * 60_000
  ) {
    return entitlementsCache.value;
  }
  const res = await apiFetch('/api/billing/entitlements');
  if (!res.ok) return null;
  const value = (await res.json()) as ClientEntitlements;
  // Cloud pre-session reads must never become a browser-global cache entry.
  // AuthGuard records the tenant before app surfaces mount; selfhost uses the
  // stable `local` namespace.
  if (tenantId !== null) entitlementsCache = { tenantId, value, at: Date.now() };
  return value;
}

export async function getAllKnownWords(): Promise<KnownWord[]> {
  const res = await apiFetch(`/api/known-words${langParam()}`);
  const data = await res.json();
  return Object.entries(data).map(([word, state]) => ({ word, state: state as WordState }));
}

/**
 * Resolves to the folded keys that the API wrote. With `onlyNew`, the API
 * skips every word that already has a state other than `new`.
 */
export async function bulkUpdateWordStates(
  updates: Array<{ word: string; state: WordState }>,
  options: { onlyNew?: boolean; language?: string } = {},
): Promise<string[]> {
  const res = await apiFetch('/api/known-words', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      updates,
      language: options.language ?? getActiveLanguage(),
      ...(options.onlyNew ? { onlyNew: true } : {}),
    }),
  });
  await requireOk(res, 'knownWordsUpdateFailed');
  invalidateFluencyStats();
  const data = (await res.json().catch(() => null)) as { words?: unknown } | null;
  return Array.isArray(data?.words) ? (data.words as string[]) : updates.map((u) => u.word);
}

// ============================================================================
// Helper Functions - Cloze Sentences
// ============================================================================

export async function getClozeSentence(id: string): Promise<ClozeSentence | undefined> {
  const res = await apiFetch(`/api/cloze/${id}${langParam()}`);
  if (!res.ok) return undefined;
  const data = await res.json();
  return {
    ...data,
    nextReview: new Date(data.nextReview),
    lastReviewed: data.lastReviewed ? new Date(data.lastReviewed) : undefined,
  };
}

export async function saveClozeSentence(sentence: ClozeSentence): Promise<string> {
  const res = await apiFetch('/api/cloze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...sentence,
      nextReview: sentence.nextReview.toISOString(),
      lastReviewed: sentence.lastReviewed?.toISOString(),
      language: getActiveLanguage(),
    }),
  });
  await requireOk(res, 'practiceSentenceSaveFailed');
  const { id } = await res.json();
  return id;
}

export async function getClozeSentencesDueForReview(limit: number = 20): Promise<ClozeSentence[]> {
  const res = await apiFetch(`/api/cloze/due?limit=${limit}${langParam('&')}`);
  const sentences = await res.json();
  return sentences.map((s: Record<string, unknown>) => ({
    ...s,
    nextReview: new Date(s.nextReview as string),
    lastReviewed: s.lastReviewed ? new Date(s.lastReviewed as string) : undefined,
  }));
}

export async function updateClozeAfterReview(
  id: string,
  correct: boolean,
  newMasteryLevel: ClozeMasteryLevel,
  nextReview: Date,
): Promise<number> {
  const res = await apiFetch(`/api/cloze/${id}/review${langParam()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      correct,
      masteryLevel: newMasteryLevel,
      nextReview: nextReview.toISOString(),
    }),
  });
  return res.ok ? 1 : 0;
}

export async function getAllClozeSentences(): Promise<ClozeSentence[]> {
  const res = await apiFetch(`/api/cloze${langParam()}&limit=10000`);
  const sentences = await res.json();
  return sentences.map((s: Record<string, unknown>) => ({
    ...s,
    nextReview: new Date(s.nextReview as string),
    lastReviewed: s.lastReviewed ? new Date(s.lastReviewed as string) : undefined,
  }));
}

export async function getClozeTotals(): Promise<{ timesCorrect: number; timesIncorrect: number }> {
  const res = await apiFetch(`/api/cloze/stats${langParam()}`);
  return res.json();
}

export async function getClozeSentenceByTatoebaId(
  tatoebaSentenceId: number,
): Promise<ClozeSentence | undefined> {
  const all = await getAllClozeSentences();
  return all.find((s) => s.tatoebaSentenceId === tatoebaSentenceId);
}

export async function getClozeSentencesForWord(word: string): Promise<ClozeSentence[]> {
  const res = await apiFetch(`/api/cloze${langParam()}&word=${encodeURIComponent(word)}`);
  const sentences = await res.json();
  return sentences.map((s: Record<string, unknown>) => ({
    ...s,
    nextReview: new Date(s.nextReview as string),
    lastReviewed: s.lastReviewed ? new Date(s.lastReviewed as string) : undefined,
  }));
}

export async function bulkSaveClozeSentences(sentences: ClozeSentence[]): Promise<void> {
  const res = await apiFetch('/api/cloze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      sentences.map((s) => ({
        ...s,
        nextReview: s.nextReview.toISOString(),
        lastReviewed: s.lastReviewed?.toISOString(),
        language: getActiveLanguage(),
      })),
    ),
  });
  await requireOk(res, 'practiceSentencesSaveFailed');
}

export async function seedSentenceBank(): Promise<{ seeded: number; total: number }> {
  const res = await apiFetch('/api/cloze/seed', { method: 'POST' });
  // Seed refresh runs during practice initialization and is best-effort.
  if (!res.ok) return { seeded: 0, total: 0 };
  return res.json();
}

export async function blacklistClozeSentence(id: string): Promise<void> {
  const res = await apiFetch(`/api/cloze/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blacklisted: 1 }),
  });
  await requireOk(res, 'practiceSentenceHideFailed');
}

export async function unblacklistClozeSentence(id: string): Promise<void> {
  const res = await apiFetch(`/api/cloze/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blacklisted: 0 }),
  });
  await requireOk(res, 'practiceSentenceRestoreFailed');
}

export async function getClozeSentencesByCollection(
  collection: ClozeCollection,
  limit: number = 20,
  excludeWords: string[] = [],
): Promise<ClozeSentence[]> {
  const params = new URLSearchParams({
    collection,
    limit: limit.toString(),
    mode: 'review',
  });
  if (excludeWords.length > 0) {
    params.set('excludeWords', excludeWords.join(','));
  }

  params.set('language', getActiveLanguage());
  const res = await apiFetch(`/api/cloze/due?${params}`);
  const sentences = await res.json();
  return sentences.map((s: Record<string, unknown>) => ({
    ...s,
    nextReview: new Date(s.nextReview as string),
    lastReviewed: s.lastReviewed ? new Date(s.lastReviewed as string) : undefined,
  }));
}

export async function getNewSentencesByCollection(
  collection: ClozeCollection,
  limit: number = 20,
  excludeWords: string[] = [],
): Promise<ClozeSentence[]> {
  const params = new URLSearchParams({
    collection,
    limit: limit.toString(),
    mode: 'new',
  });
  if (excludeWords.length > 0) {
    params.set('excludeWords', excludeWords.join(','));
  }

  params.set('language', getActiveLanguage());
  const res = await apiFetch(`/api/cloze/due?${params}`);
  const sentences = await res.json();
  return sentences.map((s: Record<string, unknown>) => ({
    ...s,
    nextReview: new Date(s.nextReview as string),
    lastReviewed: s.lastReviewed ? new Date(s.lastReviewed as string) : undefined,
  }));
}

export async function getCollectionCounts(): Promise<
  Record<ClozeCollection, { total: number; due: number; mastered: number }>
> {
  const res = await apiFetch(`/api/cloze/counts${langParam()}`);
  return res.json();
}

export async function getStreak(): Promise<{
  streak: number;
  longest: number;
  practicedToday: boolean;
}> {
  return cachedQuery(activeLanguageQueryKey(DAILY_STATS_QUERY_SCOPE, ['streak']), async () => {
    const res = await apiFetch(`/api/stats/streak${langParam()}`);
    return res.json();
  });
}

/** One fluency-radar axis — a topic domain's strength, from the /fluency route. */
export interface DomainAxis {
  domain: string;
  label: string;
  knownCount: number;
  masteryScore: number;
  /** 0–100, log-normalised; what the radar polygon plots. */
  axisValue: number;
  /** Novice | Developing | Strong | Expert. */
  band: string;
}

export interface FluencyStats {
  totalKnownWords: number;
  totalLearning: number;
  totalNew: number;
  byState: Record<WordState, number>;
  estimatedLevel: {
    code: string;
    label: string;
    min: number;
    max: number | null;
  };
  nextLevel: { code: string; label: string } | null;
  progressToNextLevel: number;
  wordsToNextLevel: number | null;
  weeklyGrowth: {
    thisWeek: number;
    lastWeek: number;
    delta: number;
  };
  /** Per-domain strengths for the fluency radar (one entry per fixed taxonomy axis). */
  byDomain: DomainAxis[];
  /** Mastery-state words the background classifier hasn't tagged yet (drains to 0). */
  pending: number;
}

export async function getFluencyStats(
  language: string = getActiveLanguage(),
): Promise<FluencyStats> {
  return cachedQuery(
    activeLanguageQueryKey(FLUENCY_STATS_QUERY_SCOPE, ['fluency'], language),
    async () => {
      const params = new URLSearchParams({ language });
      const res = await apiFetch(`/api/stats/fluency?${params}`);
      // A failed read must not be cached as stats: callers fall back instead.
      await requireOk(res, 'wordCountsLoadFailed');
      return res.json();
    },
  );
}

/**
 * Calls `listener` when the cached fluency stats may be out of date: after a
 * word-state write, a language switch, or an account change.
 */
export function onFluencyStatsChange(listener: () => void): () => void {
  return subscribeInvalidation((match) => {
    if (match.scope === undefined || match.scope === FLUENCY_STATS_QUERY_SCOPE) listener();
  });
}

export async function getReadingStats(): Promise<import('./stats-derive').ReadingStats> {
  return cachedQuery(activeLanguageQueryKey(READING_STATS_QUERY_SCOPE), async () => {
    const res = await apiFetch(`/api/stats/reading${langParam()}`);
    return res.json();
  });
}

// Migration function - no-op for server storage
export async function migrateClozeSentences(): Promise<number> {
  return 0;
}

// ============================================================================
// Helper Functions - Journal
// ============================================================================

export interface Correction {
  original: string;
  corrected: string;
  explanation: string;
  type: 'grammar' | 'spelling' | 'word_choice' | 'word_order' | 'missing_word' | 'extra_word';
}

export interface JournalCritique {
  strengths: string[];
  weaknesses: string[];
}

export interface JournalWordStats {
  month: number;
  year: number;
  lifetime: number;
}

export interface JournalEntry {
  id: string;
  /** Learner-written title. The UI falls back to the first line of the body. */
  title: string | null;
  body: string;
  correctedBody: string | null;
  corrections: Correction[] | null;
  revision: string | null;
  critique: JournalCritique | null;
  status: 'draft' | 'submitted';
  wordCount: number;
  entryDate: string;
  createdAt: string;
  updatedAt: string;
}

export async function getJournalEntries(
  limit: number = 20,
  offset: number = 0,
): Promise<JournalEntry[]> {
  const res = await apiFetch(`/api/journal?limit=${limit}&offset=${offset}${langParam('&')}`);
  return res.json();
}

export async function getJournalEntriesByDate(date: string): Promise<JournalEntry[]> {
  const res = await apiFetch(`/api/journal?date=${date}${langParam('&')}`);
  return res.json();
}

export async function getJournalEntry(id: string): Promise<JournalEntry | undefined> {
  const res = await apiFetch(`/api/journal/${id}`);
  if (!res.ok) return undefined;
  return res.json();
}

export interface JournalWriteOptions {
  /** Let the request outlive the page (pagehide, hidden tab). */
  keepalive?: boolean;
  /** False: no hard redirect on 401 / 402 (the autosave keeps its text first). */
  authRedirect?: boolean;
}

// Browsers cap the body of all keepalive requests in flight at 64 KiB.
const KEEPALIVE_MAX_BODY = 60_000;

function journalFetch(path: string, init: RequestInit, options?: JournalWriteOptions) {
  if (!options) return apiFetch(path, init);
  const keepalive =
    options.keepalive && typeof init.body === 'string' && init.body.length < KEEPALIVE_MAX_BODY;
  return apiFetch(
    path,
    { ...init, ...(keepalive ? { keepalive: true } : {}) },
    { authRedirect: options.authRedirect },
  );
}

export function createJournalEntry(
  body: string,
  title?: string,
  options?: JournalWriteOptions & {
    /** The id the editor chose for the page. A resend finds the same row (#616). */
    id?: string;
  },
): Promise<Response> {
  // Leave entryDate out: the server dates the entry in the learner's timezone.
  return journalFetch(
    '/api/journal',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(options?.id ? { id: options.id } : {}),
        body,
        title,
        language: getActiveLanguage(),
      }),
    },
    options,
  );
}

export function updateJournalDraft(
  id: string,
  body: string,
  title?: string,
  options?: JournalWriteOptions & {
    /** The updatedAt the editor last saw. An older one gets 409 (#616). */
    baseUpdatedAt?: string | null;
    /** Also mark the entry finished. */
    submit?: boolean;
  },
): Promise<Response> {
  return journalFetch(
    `/api/journal/${id}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        body,
        title,
        ...(options?.baseUpdatedAt ? { baseUpdatedAt: options.baseUpdatedAt } : {}),
        ...(options?.submit ? { status: 'submitted' } : {}),
      }),
    },
    options,
  );
}

export function saveJournalEntry(id: string, body: string, title?: string): Promise<Response> {
  return apiFetch(`/api/journal/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body, title, status: 'submitted' }),
  });
}

export function updateJournalRevision(id: string, revision: string): Promise<Response> {
  return apiFetch(`/api/journal/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision }),
  });
}

export async function getJournalWordStats(): Promise<JournalWordStats> {
  const res = await apiFetch(`/api/journal/stats${langParam('?')}`);
  if (!res.ok) return { month: 0, year: 0, lifetime: 0 };
  return res.json();
}

export async function submitJournalForCorrection(id: string): Promise<{
  correctedBody: string;
  corrections: Correction[];
  critique: JournalCritique | null;
}> {
  const res = await apiFetch(`/api/journal/${id}/correct`, { method: 'POST' });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    // The status rides along so a 429 caller can defer to the plan-limit toast.
    throw Object.assign(new Error(err.error || messageText('correctionFailed')), {
      status: res.status,
    });
  }
  return res.json();
}

export async function deleteJournalEntry(id: string): Promise<void> {
  const res = await apiFetch(`/api/journal/${id}`, { method: 'DELETE' });
  await requireOk(res, 'journalEntryDeleteFailed');
}

// ============================================================================
// Helper Functions - Daily Stats
// ============================================================================

export async function getDailyStats(date: string): Promise<DailyStats | undefined> {
  return cachedQuery(activeLanguageQueryKey(DAILY_STATS_QUERY_SCOPE, ['date', date]), async () => {
    const res = await apiFetch(`/api/stats?startDate=${date}&endDate=${date}${langParam('&')}`);
    const stats = await res.json();
    return stats[0];
  });
}

export async function getTodayStats(): Promise<DailyStats> {
  return cachedQuery(activeLanguageQueryKey(DAILY_STATS_QUERY_SCOPE, ['today']), async () => {
    const res = await apiFetch(`/api/stats/today${langParam()}`);
    return res.json();
  });
}

export async function incrementDailyStat(
  field: keyof Omit<DailyStats, 'date'>,
  amount: number = 1,
): Promise<boolean> {
  const res = await apiFetch(`/api/stats/today${langParam()}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ field, amount }),
  });
  if (res.ok) invalidateDailyStats();
  return res.ok;
}

export async function getStatsForDateRange(
  startDate: string,
  endDate: string,
): Promise<DailyStats[]> {
  return cachedQuery(
    activeLanguageQueryKey(DAILY_STATS_QUERY_SCOPE, ['range', startDate, endDate]),
    async () => {
      const res = await apiFetch(
        `/api/stats?startDate=${startDate}&endDate=${endDate}${langParam('&')}`,
      );
      return res.json();
    },
  );
}

// All daily-stats rows, oldest first — used by the stats page so the "All" range
// and full-history cumulative series have everything to work with.
export async function getAllDailyStats(): Promise<DailyStats[]> {
  return cachedQuery(activeLanguageQueryKey(DAILY_STATS_QUERY_SCOPE, ['all']), async () => {
    const res = await apiFetch(`/api/stats${langParam()}`);
    return res.json();
  });
}

// App-wide activity per date (no language param on purpose, #238) — feeds the
// heatmap so it agrees with the equally app-wide streak.
export async function getAppWideActivity(): Promise<
  Pick<
    DailyStats,
    'date' | 'dictionaryLookups' | 'clozePracticed' | 'minutesRead' | 'ankiReviews'
  >[]
> {
  return cachedQuery(activeTenantQueryKey(DAILY_STATS_QUERY_SCOPE, ['activity']), async () => {
    const res = await apiFetch('/api/stats/activity');
    return res.json();
  });
}

export async function getRecentStats(days: number = 7): Promise<DailyStats[]> {
  return cachedQuery(
    activeLanguageQueryKey(DAILY_STATS_QUERY_SCOPE, ['recent', days]),
    async () => {
      const res = await apiFetch(`/api/stats?days=${days}${langParam('&')}`);
      return res.json();
    },
  );
}

// Best-effort sync of Anki's per-day review counts into dailyStats.ankiReviews,
// so the activity heatmap + streak reflect Anki study. Returns connected:false
// (a no-op) when AnkiConnect is unreachable. Safe to call on every stats load —
// a closed Anki refuses the connection instantly.
export async function syncAnkiReviews(): Promise<{
  connected: boolean;
  synced: number;
  reviewsToday?: number;
}> {
  const res = await apiFetch('/api/anki/sync-reviews', { method: 'POST' });
  if (!res.ok) return { connected: false, synced: 0 };
  invalidateDailyStats();
  return res.json();
}

// ============================================================================
// Helper Functions - Settings
// ============================================================================

export async function getSetting<T>(key: string): Promise<T | undefined> {
  const res = await apiFetch(`/api/settings/${key}`);
  if (!res.ok) return undefined;
  return res.json();
}

export async function setSetting<T>(key: string, value: T): Promise<string> {
  const res = await apiFetch(`/api/settings/${key}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value }),
  });
  await requireOk(res, 'settingSaveFailed');
  return key;
}

export async function deleteSetting(key: string): Promise<void> {
  const res = await apiFetch(`/api/settings/${key}`, { method: 'DELETE' });
  await requireOk(res, 'settingDeleteFailed');
}

export async function getAllSettings(): Promise<Record<string, unknown>> {
  const res = await apiFetch('/api/settings');
  return res.json();
}

// ============================================================================
// Helper Functions - Starter Content (#315)
// ============================================================================

export async function getStarterStatus(
  language: string,
): Promise<StarterContentResult & { available: boolean }> {
  const res = await apiFetch(`/api/starter/status?language=${language}`);
  if (!res.ok) return { available: false, seeded: false };
  return res.json();
}

export interface StarterContentResult {
  seeded: boolean;
  reason?: string;
  collectionId?: string;
  lessonCount?: number;
  recommendedLessonId?: string;
  recommendedLessonTitle?: string;
}

/**
 * Copy the language pack's starter collection into the user's library.
 * Idempotent server-side (once per user+language); resolves { seeded: false }
 * rather than throwing when there's nothing to seed or the API errored —
 * language selection must never break on a missing starter pack.
 */
export async function seedStarterContent(language: string): Promise<StarterContentResult> {
  try {
    const res = await apiFetch('/api/starter/seed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language }),
    });
    if (!res.ok) return { seeded: false };
    const result = (await res.json()) as StarterContentResult;
    if (result.seeded) {
      invalidateCollections();
      invalidateReadingStats();
    }
    return result;
  } catch {
    return { seeded: false };
  }
}

// ============================================================================
// Helper Functions - Guided onboarding practice (#331)
// ============================================================================

/**
 * Materialise one idempotent mined cloze card from a word the learner saved in
 * the reader. The API verifies ownership and finds the word's token position;
 * callers never invent a card for another user's vocab row.
 */
export async function createOnboardingCloze(input: {
  vocabId: string;
  word: string;
  sentence: string;
  translation: string;
}): Promise<ClozeSentence | null> {
  const res = await apiFetch('/api/cloze/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, language: getActiveLanguage() }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return {
    ...data,
    nextReview: new Date(data.nextReview),
    lastReviewed: data.lastReviewed ? new Date(data.lastReviewed) : undefined,
  };
}

/** Fetch exactly the reader-mined cards named by the onboarding snapshot. */
export async function getOnboardingCloze(vocabIds: string[]): Promise<ClozeSentence[]> {
  if (vocabIds.length === 0) return [];
  const params = new URLSearchParams({
    vocabIds: [...new Set(vocabIds)].slice(0, 20).join(','),
    language: getActiveLanguage(),
  });
  const res = await apiFetch(`/api/cloze/onboarding?${params}`);
  if (!res.ok) return [];
  const sentences = await res.json();
  return sentences.map((sentence: Record<string, unknown>) => ({
    ...sentence,
    nextReview: new Date(sentence.nextReview as string),
    lastReviewed: sentence.lastReviewed ? new Date(sentence.lastReviewed as string) : undefined,
  }));
}

// ============================================================================
// Helper Functions - API Tokens
// ============================================================================

export interface ApiTokenMeta {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

export interface ApiTokenCreateResponse extends ApiTokenMeta {
  token: string;
}

export async function getApiTokens(): Promise<ApiTokenMeta[]> {
  const res = await apiFetch('/api/tokens');
  return res.json();
}

export async function createApiToken(data: {
  name: string;
  scopes: string[];
  expiresAt?: string;
}): Promise<ApiTokenCreateResponse> {
  const res = await apiFetch('/api/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || messageText('tokenCreateFailed'));
  }
  return res.json();
}

export async function revokeApiToken(id: string): Promise<void> {
  const res = await apiFetch(`/api/tokens/${id}`, { method: 'DELETE' });
  await requireOk(res, 'tokenRevokeFailed');
}

// ============================================================================
// Utility Functions
// ============================================================================

export async function exportAllData(): Promise<{
  collections: Collection[];
  vocab: VocabEntry[];
  knownWords: KnownWord[];
  clozeSentences: ClozeSentence[];
  dailyStats: DailyStats[];
  settings: unknown[];
}> {
  const res = await apiFetch('/api/data');
  return res.json();
}

// ============================================================================
// Import from Dexie backup
// ============================================================================

export async function importFromDexie(data: Record<string, unknown[]>): Promise<{
  success: boolean;
  imported: Record<string, number>;
}> {
  const res = await apiFetch('/api/data', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  await requireOk(res, 'learningDataImportFailed');
  const result = await res.json();
  const tenant = activeTenantId();
  if (tenant !== null) clearTenantQueries(tenant);
  return result;
}

// ============================================================================
// Helper Functions - Chat
// ============================================================================

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider: string | null;
  createdAt: string;
}

export async function getChatMessages(limit: number = 50, before?: string): Promise<ChatMessage[]> {
  const params = new URLSearchParams({ limit: limit.toString(), language: getActiveLanguage() });
  if (before) params.set('before', before);
  const res = await apiFetch(`/api/chat?${params}`);
  return res.json();
}

export async function sendChatMessage(message: string): Promise<{
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
}> {
  const res = await apiFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, language: getActiveLanguage() }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || messageText('chatSendFailed'));
  }
  return res.json();
}

export async function clearChatMessages(): Promise<void> {
  const res = await apiFetch(`/api/chat${langParam()}`, { method: 'DELETE' });
  await requireOk(res, 'chatClearFailed');
}
