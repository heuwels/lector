/**
 * Shared domain types for vocabulary, reading progress, and learning stats.
 * Server-side row shapes live in api/src/db.ts; these are the client-facing
 * shapes returned by the API routes and consumed via src/lib/data-layer.ts.
 */

export type WordState = 'new' | 'level1' | 'level2' | 'level3' | 'level4' | 'known' | 'ignored';
export type VocabType = 'word' | 'phrase';
export type ClozeMasteryLevel = 0 | 25 | 50 | 75 | 100;
export type ClozeSource = 'tatoeba' | 'mined';
export type ClozeCollection = 'top500' | 'top1000' | 'top2000' | 'mined' | 'random';

export type CefrCode = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export interface ComplexityAspect {
  level: CefrCode;
  note: string;
}

/** A CEFR rating by the LLM. Mirrors api/src/lib/text-complexity.ts. */
export interface TextComplexity {
  level: CefrCode;
  grammar: ComplexityAspect;
  vocabulary: ComplexityAspect;
  passages: CefrCode[];
  analysedAt: string;
}

export interface WordCoverage {
  wordTokens: number;
  knownTokens: number;
  knownPercent: number;
  newWords: number;
}

export interface Collection {
  id: string;
  title: string;
  author: string;
  coverUrl?: string;
  groupId?: string | null;
  groupName?: string | null;
  sortOrder?: number;
  language?: string;
  lessonCount: number;
  avgProgress: number;
  createdAt: string;
  lastReadAt: string;
  complexity?: TextComplexity | null;
  complexityStatus?: 'pending' | 'processing' | 'error' | null;
  /** Only on a single collection. True when the account can ask for a rating. */
  canAnalyse?: boolean;
}

export interface CollectionGroup {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: string;
  /**
   * Total collections in this group across ALL languages (set by GET /api/groups).
   * Groups are language-agnostic, so the library uses this to distinguish a
   * brand-new empty group (show it) from one whose collections all belong to
   * other languages (hide it in the active language).
   */
  collectionCount?: number;
}

/** Lifecycle of an audio-backed lesson's transcription (#185); absent on text lessons. */
export type TranscriptionStatus = 'pending' | 'processing' | 'done' | 'error';

/** One timestamped transcript cue for a YouTube-imported lesson (#334). */
export interface TranscriptSegment {
  /** Seconds from the start of the video. */
  start: number;
  /** Seconds from the start of the video. */
  end: number;
  text: string;
}

/** Provenance for a YouTube-imported lesson (#334), stored as JSON on the row. */
export interface YouTubeSourceMeta {
  videoId: string;
  sourceUrl: string;
  channel: string;
  videoTitle: string;
  captionLanguage: string;
  captionLanguageName?: string;
  captionKind: 'standard' | 'asr';
  importedAt: string;
}

export interface Lesson {
  id: string;
  collectionId: string | null;
  title: string;
  sortOrder: number;
  textContent: string;
  progress_scrollPosition: number;
  progress_percentComplete: number;
  /** Where playback stopped, in seconds, on a lesson with a player. Null otherwise. */
  progress_playbackPosition?: number | null;
  /** When the lesson was first completed. Null until then. */
  completedAt?: string | null;
  wordCount: number;
  language?: string;
  /** 'youtube' for imported transcripts; null/undefined for markdown lessons. */
  sourceType?: string | null;
  /** JSON string of {@link YouTubeSourceMeta} when sourceType is 'youtube'. */
  sourceMeta?: string | null;
  /** JSON string of {@link TranscriptSegment}[] when sourceType is 'youtube'. */
  segments?: string | null;
  /**
   * JSON string[] of the distinct word forms a server-side segmenter found in
   * this lesson (#289 4.2). Set only on unspaced CJK lessons; null everywhere
   * else, and on CJK content imported before 4.2. The reader falls back to
   * `Intl.Segmenter` when it is absent, so this is an upgrade, never a
   * requirement. Unrelated to `segments` above.
   */
  segmentWords?: string | null;
  createdAt: string;
  lastReadAt: string;
  /** Set on audio-backed lessons (#185): the audio file's playable duration. */
  audioDurationMs?: number | null;
  transcriptionStatus?: TranscriptionStatus | null;
  transcriptionError?: string | null;
}

export interface SimplifiedParagraph {
  original: string;
  /** Equal to `original` when the LLM did not change it. */
  text: string;
}

export interface SimplifiedLesson {
  /** `limit` means that the plan had no LLM requests left. */
  status: 'pending' | 'processing' | 'error' | 'limit' | null;
  canSimplify: boolean;
  /** Progress of the current or last run, in paragraphs. */
  done: number;
  total: number;
  /** True when a part of the lesson is not simplified. */
  hasMore: boolean;
  createdAt: string | null;
  paragraphs: SimplifiedParagraph[] | null;
  /** Word list that covers both versions, in the format of `Lesson.segmentWords`. */
  segmentWords: string | null;
  coverage: { original: number; simplified: number } | null;
}

export interface LessonSummary {
  id: string;
  collectionId: string | null;
  title: string;
  sortOrder: number;
  progress_scrollPosition: number;
  progress_percentComplete: number;
  /** When the lesson was first completed. Null until then. */
  completedAt?: string | null;
  wordCount: number;
  createdAt: string;
  lastReadAt: string;
  audioDurationMs?: number | null;
  transcriptionStatus?: TranscriptionStatus | null;
  transcriptionError?: string | null;
}

/** One audio-timestamped transcript sentence for listen-along (#185). Distinct
 * from the YouTube cue shape above: these are DB rows (transcript_segments) in
 * milliseconds, produced by the background ASR worker. */
export interface AudioTranscriptSegment {
  idx: number;
  startMs: number;
  endMs: number;
  text: string;
}

export interface VocabEntry {
  id: string;
  text: string;
  type: VocabType;
  sentence: string;
  translation: string;
  state: WordState;
  stateUpdatedAt: Date;
  reviewCount: number;
  bookId?: string; // legacy — maps to lessonId
  chapter?: number;
  language?: string;
  createdAt: Date;
  pushedToAnki: boolean;
  ankiNoteId?: number;
  /** `assistant` for a word that an AI assistant saved through MCP. */
  source?: 'assistant' | null;
}

export interface KnownWord {
  word: string; // lowercase, normalized - primary key
  state: WordState;
  // Topic-domain key for the fluency radar (e.g. 'food'), 'general', or
  // undefined when not yet classified by the background word-classifier.
  // Validated against the taxonomy in api/src/lib/domains.ts at the classifier
  // boundary, so kept as a loose string here.
  domain?: string;
}

export interface ClozeSentence {
  id: string;
  sentence: string;
  clozeWord: string;
  clozeIndex: number;
  /**
   * Display tokens `clozeIndex` points into (#289 4.3). Null on every row
   * seeded from a spaced bank — derive them with `resolveClozeTokens`, never by
   * re-tokenizing, or a stored index past an apostrophe moves.
   */
  tokens?: string[] | null;
  translation: string;
  source: ClozeSource;
  collection: ClozeCollection;
  wordRank?: number;
  tatoebaSentenceId?: number;
  vocabEntryId?: string;
  masteryLevel: ClozeMasteryLevel;
  nextReview: Date;
  reviewCount: number;
  lastReviewed?: Date;
  timesCorrect: number;
  timesIncorrect: number;
}

export interface DailyStats {
  date: string; // YYYY-MM-DD, primary key
  wordsRead: number;
  newWordsSaved: number;
  wordsMarkedKnown: number;
  minutesRead: number;
  clozePracticed: number;
  points: number;
  dictionaryLookups: number;
  // Anki reviews done on this day, synced from AnkiConnect
  // (getNumCardsReviewedByDay). Counts toward the activity heatmap + streak.
  ankiReviews: number;
}

export interface Settings {
  key: string; // primary key
  value: unknown;
}
