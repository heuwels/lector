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
| Client | `src/lib/data-layer.ts` | `getAllVocab`, `updateVocabEntry`, `deleteVocabEntry` |
| API | `api/src/routes/vocab.ts` | `GET /`, `PUT /:id`, `DELETE /:id` |

Filter and page run in memory. `GET /api/vocab` has no `limit`. Delete of the last vocab row for a folded key also deletes `knownWords`.

Tests: `e2e/vocab-edit.spec.ts`, `e2e/vocab-pagination.spec.ts`.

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
