# Vocabulary domain

This domain stores entries that the user owns. It also stores the known-word map. The reader uses `knownWords` for colour. The vocab list uses `vocab`. A save writes both.

## Save vocab and set word state

**App domain:** Vocabulary

There is no Save button. A level, Known, Ignore, keyboard `S`, or Add to Anki creates or updates a row.

```mermaid
flowchart TD
  action[Level, Known, Ignore, S, or Anki] --> apply[ReadPage.applyReaderWordState]
  apply --> patch[patchWordState optimistic colour]
  apply --> row{Vocab row exists?}
  row -->|no| save[saveVocab POST /api/vocab]
  row -->|yes| put[updateVocabState PUT /api/vocab/:id]
  save --> both[Upsert vocab and knownWords]
  put --> both
  action --> cache[persistAcceptedTranslation]
  cache -.-> translation.md
```

Keyboard: `K` marks Known. Keys `1` to `4` set levels. `X` marks Ignore. IME compose skips these keys.

### Key files

| Role | Path | Function |
| --- | --- | --- |
| Reader | `src/app/read/[bookId]/page.tsx` | `setWordLevel`, `markAsKnown`, `ignoreWord`, `saveWordToVocab`, `applyReaderWordState` |
| Colour | `src/components/MarkdownReader/optimistic-word-state.ts` | `patchWordState` |
| Client | `src/lib/data-layer.ts` | `saveVocab`, `updateVocabState`, `getVocabByText` |
| API | `api/src/routes/vocab.ts` | `POST /`, `PUT /:id` |
| Fold | `src/lib/languages.ts` | `foldWord` |

`POST /api/known-words` is not on the drawer path. The reader colours from `GET /api/known-words` at lesson load, then from the optimistic map.

Ignore does not write the translation cache. Known and levels do, for single words with no dict hit. See [translation.md](translation.md#cache-accepted-translation).

Practice mastery 100 calls `updateWordState` in `persistReview`. That is `POST /api/known-words`.

### No connection

The reader passes `queueOffline`. If the API is out of reach, `saveVocab` and `updateVocabState` put the change in the IndexedDB queue (`src/lib/offline/queue.ts`). They report it as saved. If older changes still wait in the queue, a new change goes into the queue too, so the order stays the same.

`startOfflineSync` sends the queue on start, on reconnect, and after each new change. `sendQueuedOp` looks up a new word by text first. If the server has a row, it sends `PUT /api/vocab/:id`. Else it sends `POST /api/vocab`.

- After a write, later items of the same word point at the server row. A `vocab.state` item with the client id then goes to the row that the server had.
- An item older than `stateUpdatedAt` of the server row is stale. The replay drops it, so a newer change from another device stays. The check skips rows that this replay wrote.
- A network error, a 5xx, a 401, a 402, or a rate limit stops the replay. The loop tries again after 5 seconds, and doubles the wait up to 5 minutes.
- Any other 4xx, and a plan limit, moves the item aside. The banner shows the word until the learner dismisses it.
- The loop sends only the queue of the account that the server confirmed in this page.
- A server error (5xx) on a direct write does not go into the queue. The reader rolls back as before.

### Word states

`new`, `level1`, `level2`, `level3`, `level4`, `known`, `ignored`.

### Tables

`vocab`, `knownWords`, `dailyStats` (`newWordsSaved`, `wordsMarkedKnown`).

## Vocab list

**App domain:** Vocabulary

| Role | Path | Function |
| --- | --- | --- |
| Page | `src/app/vocab/page.tsx` | `loadData`, `handleUpdateEntry`, `handleDeleteEntry` |
| List | `src/components/VocabList/index.tsx` | `VocabList` |
| Modal | `src/app/vocab/components/VocabDetailModal.tsx` | `handleSave` |
| Tiles | `src/app/vocab/components/VocabStats.tsx`, `vocab-counts.ts` | `vocabTileCounts`, `knownGapNote` |
| Counts | `src/lib/use-fluency-stats.ts` | `useFluencyStats` |
| Client | `src/lib/data-layer.ts` | `getAllVocab`, `updateVocabEntry`, `deleteVocabEntry`, `getFluencyStats` |
| API | `api/src/routes/vocab.ts`, `api/src/routes/stats.ts` | `GET /`, `PUT /:id`, `DELETE /:id`, `GET /fluency` |

The collection filter fits its row. Long titles show an ellipsis in the closed filter and keep their full text in the list.

Filter and page run in memory. `GET /api/vocab` has no `limit`. Delete of the last vocab row for a folded key also deletes `knownWords`.

The tiles Learning, Known, and Ignored count `knownWords` through `GET /api/stats/fluency`. The language menu and the Stats page read the same query. The tile Saved entries counts the vocab rows. A word that `Mark remaining as known` or a plain import writes has no vocab row. So Known can be larger than the count of known rows in the list.

A note under the tiles then gives both numbers. If the counts do not load, the tiles use the vocab rows. Each word-state write clears the cached counts, and `useFluencyStats` reads them again.

Tests: `e2e/vocab-collection-filter.spec.ts`, `e2e/vocab-edit.spec.ts`, `e2e/vocab-pagination.spec.ts`, `e2e/vocab-known-count.spec.ts`.

## Known-word import

**App domain:** Vocabulary

Settings, Import Known Words. A plain list writes `knownWords` only. A LingQ CSV also writes `vocab`.

A LingQ CSV can use the LingQ export columns: `term`, `phrase`, and `meaning1` to `meaningN`. It can also use the columns `term`, `hint`, `status`, and `sentence`. The `phrase` column or the `sentence` column gives the sentence. A row without `status` gets `level1`. If the word is already in `vocab`, the import fills only an empty translation or sentence. It does not lower the state.

| Role | Path | Function |
| --- | --- | --- |
| UI | `src/app/settings/components/KnownWordsImport/index.tsx` | `importKnownWords`, `importLingQWords` |
| Parse | `src/app/settings/components/KnownWordsImport/utils.ts` | `parseCSV`, `parseLingQExport`, `lingqStatusToState` |
| Client | `src/lib/data-layer.ts` | `bulkUpdateWordStates`, `saveVocab`, `updateVocabEntry` |
| API | `api/src/routes/known-words.ts` | `POST /` |

New rows have `domain IS NULL` until the classifier runs. See [stats.md](stats.md).

## Mark remaining as known

**App domain:** Vocabulary

The reader header and the listen-along header have a `Mark remaining as known` control. The control collects the word tokens that the view shows. It folds each token with the lesson language pack. It keeps a word only if the word has no state or has the state `new`. If no word remains, the control is disabled.

If the lesson language is not the active language, the control is also disabled. The control stays disabled while the save runs.

A confirm dialog shows the count of unique words. After the learner confirms, the page paints the words as known at once. Then it sends `POST /api/known-words` with `onlyNew: true`. The route skips each word that has a level, `known`, or `ignored`.

The action writes `knownWords` only. It does not create `vocab` rows. If the save fails, the page restores the previous colours. A plan-limit 429 shows the upsell toast through `apiFetch`.

A success toast shows the count and an `Undo` action. `Undo` sets the written words back to `new`. The response lists those words. When the toast closes without `Undo`, the page adds the count to `wordsMarkedKnown`.

| Role | Path | Function |
| --- | --- | --- |
| UI | `src/components/MarkRemainingKnown/index.tsx` | `MarkRemainingKnown` |
| Collect | `src/components/MarkdownReader/remaining-words.ts` | `markdownWordTokens`, `plainWordTokens`, `remainingNewWords` |
| Page | `src/app/read/[bookId]/page.tsx` | `markRemainingKnown` |
| Client | `src/lib/data-layer.ts` | `bulkUpdateWordStates` |
| API | `api/src/routes/known-words.ts` | `POST /` |
