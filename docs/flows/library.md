# Library domain

This domain holds collections, groups, lessons, and import. Word colour in the reader comes from the Vocabulary domain. A tap of a word is the Translation domain.

## Load library item

**App domain:** Library

The user opens the library, opens a collection, then opens a lesson. The reader paints each word with a state from the known-word map.

### Path

```mermaid
sequenceDiagram
  actor User
  participant Home as Home page
  participant Coll as Collection page
  participant Read as ReadPage
  participant Reader as MarkdownReader
  participant DL as data-layer
  participant API as Hono API
  participant DB as SQLite

  User->>Home: Open /
  Home->>DL: getAllCollections
  Home->>DL: getAllGroups
  DL->>API: GET /api/collections
  DL->>API: GET /api/groups
  API->>DB: collections, collection_groups, lessons
  API-->>Home: Collection list

  User->>Coll: Click collection
  Coll->>DL: getCollection
  Coll->>DL: getLessonsForCollection
  DL->>API: GET /api/collections/:id
  DL->>API: GET /api/collections/:id/lessons

  User->>Read: Click lesson /read/:id
  Read->>DL: getLesson
  Read->>DL: getKnownWordsMap
  DL->>API: GET /api/lessons/:id
  DL->>API: GET /api/known-words
  Read->>Reader: lesson plus known-word map
  Reader->>Reader: tokenize then WordCell state
```

### Key files

| Role | Path | Function |
| --- | --- | --- |
| Library page | `src/app/(index)/page.tsx` | `loadData` |
| Collection page | `src/app/collection/[id]/page.tsx` | `load` |
| Reader page | `src/app/read/[bookId]/page.tsx` | `loadLesson` |
| Reader shell | `src/components/MarkdownReader/index.tsx` | `makeWordSegmentation` |
| Markdown blocks | `src/components/MarkdownReader/ReaderArticle.tsx` | `ReaderBlock` |
| Word colour | `src/components/WordCell/index.tsx` | `onActivate` |
| Client | `src/lib/data-layer.ts` | `getAllCollections`, `getCollection`, `getLessonsForCollection`, `getLesson`, `getKnownWordsMap` |
| API | `api/src/routes/collections.ts` | `GET /`, `GET /:id`, `GET /:id/lessons` |
| API | `api/src/routes/lessons.ts` | `GET /:id` |
| API | `api/src/routes/known-words.ts` | `GET /` |
| Tokenize | `languages/tokenizer/index.ts` | `tokenize` |

### Branches

- If `transcriptionStatus` is `pending` or `processing`, the page polls `getLesson` every 4 seconds.
- If `transcriptionStatus` is `error`, the user can retry with `POST /api/lessons/:id/retry-transcription`.
- If `sourceType` is `youtube`, the reader uses `YouTubePlayer` and `TranscriptReader`.
- If listen mode is on and audio segments exist, the reader uses `ListenAlong`.
- Else the reader uses `ReaderArticle`.
- The pack is the lesson language, not the UI language.
- A lesson in CJK stores tokens in `lessons.segmentWords`. The reader uses longest match. If that fails, it uses `Intl.Segmenter`.
- Spaced languages use the regex tokenizer. `segmentWords` is null.
- Vietnamese also uses the regex tokenizer. Its `segmentWords` lists each word that has a space inside it, and the reader joins those syllables.
- If the collection does not exist, the app sends the user back to `/`.
- If the lesson id is for another language, `resolveLanguage` returns 404.
- An edit of a lesson or a collection sends the language of the row. It is then saved when another device changed the active language. If there is no such row, the `PUT` returns 404.
- Each successful read keeps a copy in IndexedDB, keyed by account (`src/lib/offline/snapshots.ts`). If the API is out of reach, or answers 5xx, the read returns that copy.
- `getKnownWordsMap` applies the queued word changes on top of the map. See [vocabulary.md](vocabulary.md#save-vocab-and-set-word-state).
- With no connection and no copy, `getLesson` throws `OfflineDataError`. The reader shows its message.
- `public/sw.js` keeps the page HTML and the `/_next/static/` files. A reload with no connection then opens a lesson that the learner opened before.

### Tables

`collections`, `collection_groups`, `lessons`, `knownWords`. Audio lessons also use `transcript_segments`.

### Tests

`e2e/collections.spec.ts`, `e2e/reader-markdown.spec.ts`, `e2e/groups.spec.ts`.

## Collection groups

**App domain:** Library

A group is a folder of collections. The home page lists groups first.

| Role | Path | Function |
| --- | --- | --- |
| Library page | `src/app/(index)/page.tsx` | `loadData` |
| Client | `src/lib/data-layer.ts` | `getAllGroups` |
| API | `api/src/routes/groups.ts` | `GET /`, `POST /`, `PUT /:id`, `DELETE /:id` |

`collection_groups` is language-agnostic. Import can target a group through `importGroupId`.

## Lesson progress

**App domain:** Library

Scroll in the reader writes progress. `progressWriter` waits 1 second between writes.

| Role | Path | Function |
| --- | --- | --- |
| Reader | `src/components/MarkdownReader/index.tsx` | `progressWriter`, `handleScroll` |
| Client | `src/lib/data-layer.ts` | `updateLessonProgress` |
| API | `api/src/routes/lessons.ts` | `PUT /:id/progress` |

The route updates `lessons.progress_scrollPosition`, `progress_percentComplete`, and `lastReadAt`. It also bumps `collections.lastReadAt`. Continue Reading uses a lesson under 95 percent complete.

At 95 percent or more, the route sets `lessons.completedAt` if it is empty. A later scroll back does not clear it, so the lesson stays complete. `isLessonComplete` in `src/lib/lesson-progress.ts` reads `completedAt` first, then the progress.

## Complete lesson

**App domain:** Library

The end of the reader has a `Complete lesson` button. A short lesson that fits on one screen cannot reach 95 percent by scroll, so the button is the way to complete it.

| Role | Path | Function |
| --- | --- | --- |
| Reader | `src/components/MarkdownReader/index.tsx` | `completeLesson` |
| Client | `src/lib/data-layer.ts` | `completeLesson` |
| API | `api/src/routes/lessons.ts` | `PUT /:id/complete` |

1. The reader marks the remaining new words as known, through the same path as `Mark remaining as known`. The undo toast stays for the words.
2. The route sets `progress_percentComplete` to 100. It sets `completedAt` if it is empty.
3. The reader opens the next lesson. After the last lesson, it opens the collection.

## Import

**App domain:** Library

The Import menu on the home page is the entry. Destination group is `importGroupId` on `src/app/(index)/page.tsx`.

```mermaid
flowchart TD
  menu[Import menu] --> epub[".epub file"]
  menu --> md[".md, .markdown, or .txt file"]
  menu --> paste[Paste text]
  menu --> url[Web URL]
  menu --> yt[YouTube URL]
  menu --> audio[Audio file]
  epub --> epubApi["POST /api/import/epub"]
  md --> coll["POST /api/collections"]
  paste --> coll
  coll --> lesson["POST /api/collections/:id/lessons"]
  url --> extract["POST /api/extract-url"]
  extract --> coll
  yt --> resolve["POST /api/import/youtube/resolve"]
  resolve --> importYt["POST /api/import/youtube"]
  audio --> audioApi["POST /api/import/audio"]
  audioApi --> worker[transcribe-worker]
  epubApi --> rating[complexity-queue]
  lesson --> rating
  importYt --> rating
  worker --> rating
```

### Reading level

| Role | Path | Function |
| --- | --- | --- |
| Queue | `api/src/lib/complexity-queue.ts` | `queueComplexity`, `processCollection` |
| Rating | `api/src/lib/text-complexity.ts` | `samplePassages`, `analyseComplexity` |
| Coverage | `api/src/lib/word-coverage.ts` | `libraryCoverage`, `collectionCoverage` |
| API | `api/src/routes/collections.ts` | `POST /:id/complexity`, `GET /coverage`, `GET /:id/coverage` |
| Card | `src/components/DifficultyLabel/index.tsx` | `DifficultyLabel` |
| Collection page | `src/app/collection/components/DifficultyPanel.tsx` | `DifficultyPanel` |

1. Each import path calls `queueComplexity` after the lessons are stored. An audio import calls it after the transcription. A lesson that the user adds also queues its collection.
2. The queue sets `collections.complexityStatus` to `pending`. The import does not wait for the LLM.
3. `samplePassages` reads five passages of 900 characters, spread through all the lessons. It sends a short text whole.
4. One LLM call returns the CEFR level, the grammar note and the vocabulary note. The call counts against `llmRequestsPerMonth`. A failure refunds it.
5. The queue stores the result in `collections.complexity`. The pages poll every 4 seconds until then.

- If no LLM is configured, or the plan has no requests left, the import queues nothing.
- A collection with no rating shows the known-word coverage instead: `94% of words known · 41 new`. This needs no LLM.
- An edit or a deletion of a lesson does not start a new rating. The user selects `Analyse again`.
- The data takeout does not carry the rating.

### Simplified text

| Role | Path | Function |
| --- | --- | --- |
| Queue | `api/src/lib/simplify-queue.ts` | `queueSimplify`, `processLesson`, `describeSimplified` |
| Rewrite | `api/src/lib/text-simplify.ts` | `splitParagraphs`, `simplifyBatch` |
| API | `api/src/routes/lessons.ts` | `GET /:id/simplified`, `POST /:id/simplified` |
| Reader state | `src/app/read/useSimplifiedLesson.ts` | `useSimplifiedLesson` |
| Toggle | `src/components/SimplifyBar/index.tsx` | `SimplifyBar` |

1. The learner selects `Simplify` in the reader. The API sets `lessons.simplifiedStatus` to `pending`.
2. `selectRun` takes up to 15,000 characters, from the reading position on. An EPUB chapter is one lesson, so most chapters need one run. `Simplify more` takes the next part.
3. `splitParagraphs` divides the lesson. Headings, code and images stay the same.
4. Each LLM call rewrites up to 3,000 characters. The limit is 1,500 characters for Chinese and Japanese. The prompt gives the CEFR level of the learner and the unknown words of each paragraph. It also gives the known words, if there are 4,000 or fewer. The LLM keeps one to five of them, about 2% of the words. The learner then has new words to learn.
5. A second call rewrites the paragraphs that stay below 98% known words. It also rewrites the paragraphs that lost more than 40% of their length. A full rewrite wins over a summary. Then the version with more known words wins. If both versions lose more than 60% of the length, the original stays.
6. The queue saves the progress after each batch. The reader polls every 2 seconds, then shows the simplified text.

- Each call counts against `llmRequestsPerMonth`. A failure refunds it. The learner can continue a job that stopped.
- If the learner knows less than 60% of the words, the prompt has no word list. A second call then rewrites only the paragraphs that became too short.
- Names and numbers count as known words here. The app does not find names in German, because German writes each noun with a capital.
- `OPENAI_COMPAT_SIMPLIFY_MODEL` selects a different model for this task on a server from the environment. A user with their own key keeps their own model.
- The call asks the model for no thinking. Some models use most of their time and tokens on it.
- `lessons.simplified` holds a hash of the lesson text. After an edit, the hash is different and the reader ignores the old version.
- The simplified version of a YouTube lesson has no timestamps. The original keeps them.
- The data takeout does not carry the simplified text.

### EPUB

| Role | Path | Function |
| --- | --- | --- |
| Home | `src/app/(index)/page.tsx` | `handleFileChange` |
| Client | `src/lib/data-layer.ts` | `importEpub` |
| API | `api/src/routes/import.ts` | `POST /epub` |
| Parser | `api/src/lib/epub-parser.ts` | `parseEpub` |

One collection, one lesson per chapter. Caps: 50 MB body, 100 MB uncompressed.

### Paste, Markdown, and plain text

| Role | Path | Function |
| --- | --- | --- |
| Modal | `src/components/PasteImportModal/index.tsx` | `handleSave` |
| Client | `src/lib/data-layer.ts` | `createStandaloneLesson`, `addLessonToCollection` |
| API | `api/src/routes/collections.ts` | `POST /`, `POST /:id/lessons` |
| Words | `api/src/lib/html-to-markdown.ts` | `countWords`, `buildSegmentWords` |

`createStandaloneLesson` creates a collection, then a lesson. If the lesson write fails, the client deletes the collection.

### Web URL

| Role | Path | Function |
| --- | --- | --- |
| Modal | `src/components/WebImportModal/index.tsx` | `handleExtract`, `handleSave` |
| Client | `src/components/WebImportModal/utils.ts` | `extractArticle` |
| API | `api/src/routes/extract-url.ts` | `POST /` |
| Fetch | `api/src/lib/safe-fetch.ts` | `safeFetch` |

After Mozilla Readability extracts the article, URL import removes links while preserving their text and images. Then the paste path stores it. Fail codes: `INVALID_URL`, `FETCH_FAILED`, `NO_CONTENT`, `rate_limited`.

### YouTube transcript

| Role | Path | Function |
| --- | --- | --- |
| Modal | `src/components/YouTubeImportModal/index.tsx` | `handleResolve`, `handleImport` |
| Client | `src/lib/data-layer.ts` | `resolveYouTubeTranscript`, `importYouTubeTranscript` |
| API | `api/src/routes/youtube-import.ts` | `POST /resolve`, `POST /` |
| Transcript | `api/src/lib/youtube-transcript.ts` | `parseJson3Transcript` |

The lesson stores `sourceType = 'youtube'`, `sourceMeta`, and caption `segments` as JSON. This is not `transcript_segments`. The reader uses the YouTube iframe, not Listen-along.

### Audio

| Role | Path | Function |
| --- | --- | --- |
| Home | `src/app/(index)/page.tsx` | `handleAudioFileChange` |
| Client | `src/lib/data-layer.ts` | `importAudio` |
| API | `api/src/routes/import.ts` | `POST /audio` |
| Worker | `api/src/lib/transcribe-worker.ts` | `transcribeNextPending`, `applyTranscript` |

The lesson starts with `transcriptionStatus = 'pending'`. The worker needs `TRANSCRIBE_WORKER=1`. After three ASR failures the status is `error`.

### Starter texts

See [Onboarding](onboarding.md). Seed is `POST /api/starter/seed`.
