# Journal domain

This domain stores text that the learner writes in the target language. The page is a log of text first. Correction uses the large language model (LLM) of the Tutor. Correction is optional. The page does not translate English into the target language.

## Write and autosave a page

**App domain:** Journal

The learner writes on a page. The page saves the text 3 seconds after the last keystroke. There is no Save Draft button. A draft does not add to the word-count totals.

Each page has one save pipeline (`save-pipeline.ts`). The pipeline obeys these rules:

- One write at a time. An edit during a write goes out in the next pass of the same loop.
- Each pass reads the current entry id, text and title when it sends.
- A new page gets its id on the device. The create sends that id. A second create with the same id returns the row that is there. So a resend cannot make a second entry.
- The page shows `Draft saved` only when the server holds the newest edit.
- The pipeline never sends a blank body. A blank body must not replace saved text.

### Path

```mermaid
sequenceDiagram
  actor User
  participant Page as JournalPage
  participant Copy as journal-local-draft
  participant Pipe as DraftPipeline
  participant API as journal.ts
  participant DB as journal_entries

  User->>Page: Type
  Page->>Copy: writeLocalDraft
  Page->>Pipe: edit
  Pipe->>Pipe: wait 3 s
  alt No entry yet
    Pipe->>API: POST /api/journal with id
    API->>DB: INSERT, or return the row with that id
  else Entry exists
    Pipe->>API: PUT /api/journal/:id with baseUpdatedAt
    API->>DB: UPDATE, or 409 when the row is newer
  end
  Pipe-->>Page: saved, newest edit
  Page->>Copy: removeLocalDraft
```

### Device copy

Each keystroke writes a copy of the page to `localStorage`. The key is `lector-journal-draft:<tenant>:<page id>`. The page deletes the copy when the server confirms that exact text.

When the journal opens, the page looks for copies of this tenant and language. If the server does not have the text of a copy, the page puts the copy back in the editor and shows a notice. A copy of a finished, corrected or deleted entry goes to a new page. The page never writes it over that entry.

Sign-out deletes the copies with the other device data (`src/lib/offline/sign-out.ts`). Before sign-out, the confirm dialog counts the journal pages that did not sync.

### Leave the page

On `pagehide`, and when the tab becomes hidden, the pipeline sends the newest edit with `keepalive`. When the learner moves to another route, the pipeline sends the newest edit and stops.

### Failed saves

The editor keeps the text after each failure. The action bar tells the learner why the save failed:

| Answer | Text in the action bar | Action |
| --- | --- | --- |
| No connection | Not saved. There is no connection. | Try again |
| 401 | Not saved. Your session ended. | Sign in |
| 402 | Not saved. Your subscription is not active. | Open billing |
| 429 | Not saved. You reached a plan limit. | Try again |
| 409 | This page changed in another tab or on another device. | Load the newer version, or Keep my text |
| Other | Not saved. The server refused the text. | Try again |

The autosave does not use the hard redirect on 401 or 402 (`apiFetch` with `authRedirect: false`). The `Sign in` button and the `Open billing` button do the redirect. The device copy exists before the redirect.

### Two tabs or two devices

Each PUT from the editor sends `baseUpdatedAt`, the `updatedAt` that the editor last saw. If the row is newer, the API returns 409 with the current row and changes nothing. The page keeps the local text. `Load the newer version` replaces the text in the editor. `Keep my text` writes the local text over the newer row.

Sometimes a 409 comes from a write of this page with no answer, for example a keepalive write. Then the server text is the same as the local text. The pipeline uses the new `updatedAt` and shows no conflict.

### Finish a page

`Finish page` and `Finish & get correction` wait for the save in flight. Then they send the newest text with `status: 'submitted'`. After that, `Finish & get correction` calls `/correct`.

### Key files

| Role | Path | Function |
| --- | --- | --- |
| Page | `src/app/journal/page.tsx` | `handleEdit`, `restoreFromDevice`, `saveEntry` |
| Pipeline | `src/app/journal/save-pipeline.ts` | `DraftPipeline` |
| Transport | `src/app/journal/draft-transport.ts` | `journalDraftTransport` |
| Device copy | `src/lib/journal-local-draft.ts` | `writeLocalDraft`, `listLocalDrafts` |
| Status | `src/app/journal/components/SaveState.tsx` | `SaveState` |
| Client | `src/lib/data-layer.ts` | `createJournalEntry`, `updateJournalDraft` |
| API | `api/src/routes/journal.ts` | `POST /`, `PUT /:id` |

### Branches

- If the textarea is empty, the page disables both Finish buttons.
- The user cannot change the body of a submitted entry. PUT returns 400.
- The user cannot change the body of a draft that has a correction. PUT returns 400. Only a restore can make such a draft. The page shows it with its correction and does not open the editor.
- PUT can set `status` to `submitted` on a draft. That write does not call the model.
- A click on the page that is open does not reload the text from the list.
- Text typed before the list loads stays in the editor. The page does not open the newest draft over it.

Meters: `maxJournalEntries`, `journalWordsPerMonth`, row caps, and total byte caps. An update meters growth only. Shrink of a draft does not refund the month.

## Ask for a correction

**App domain:** Journal

The user opens a submitted entry. If `corrections` is `null`, the page shows the original text and a `Get AI correction` button. That button calls `POST /api/journal/:id/correct`.

### Path

```mermaid
sequenceDiagram
  actor User
  participant Page as JournalPage
  participant DL as data-layer
  participant API as journal.ts
  participant Correct as journal-correct.ts
  participant LLM as completeJson
  participant DB as journal_entries

  User->>Page: Click Get AI correction
  Page->>DL: submitJournalForCorrection
  DL->>API: POST /api/journal/:id/correct
  API->>API: reserve llmRequestsPerMonth
  API->>Correct: correctJournalText
  Correct->>LLM: JSON correctedBody, corrections, critique
  LLM-->>API: result
  API->>DB: corrections, critique, status submitted
  Page->>DL: getJournalEntries
```

### Key files

| Role | Path | Function |
| --- | --- | --- |
| Page | `src/app/journal/page.tsx` | `handleCorrect` |
| View | `src/app/journal/components/CorrectionView.tsx` | `CorrectionView` |
| Critique | `src/app/journal/components/CritiquePanel.tsx` | `CritiquePanel` |
| Client | `src/lib/data-layer.ts` | `submitJournalForCorrection` |
| API | `api/src/routes/journal.ts` | `POST /:id/correct` |
| Shared LLM | `api/src/lib/journal-correct.ts` | `correctJournalText` |

`null` on `corrections` means no run yet. An empty array means the model found no errors. A second run on an entry that already has a result returns 400.

If the plan refuses the LLM call, the plan-limit toast shows. The entry stays submitted. The body does not change.

If the text is perfect, the row still stores `status = 'submitted'`. The `corrections` array is empty. The critique can still list strengths.

The Free plan has a managed LLM allowance of 0. Bring-your-own-key (BYOK) uses the user key.

## Add a revision

**App domain:** Journal

After a correction, the learner can write a revision. The revision is new text. It is not a new model call.

| Role | Path | Function |
| --- | --- | --- |
| Page | `src/app/journal/page.tsx` | `handleSaveRevision` |
| Panel | `src/app/journal/components/RevisionPanel.tsx` | `RevisionPanel` |
| Client | `src/lib/data-layer.ts` | `updateJournalRevision` |
| API | `api/src/routes/journal.ts` | `PUT /:id` with `revision` |

When `corrections` is still `null`, PUT rejects a revision.

## Word counts

**App domain:** Journal

`GET /api/journal/stats` sums `wordCount` for submitted entries in the open language. Drafts are out of the total.

The Stats page shows a count for this month, this year, and all time. The editor shows the word count of the open page.

| Role | Path | Function |
| --- | --- | --- |
| Stats | `src/app/stats/page.tsx` | journal word cards |
| Client | `src/lib/data-layer.ts` | `getJournalWordStats` |
| API | `api/src/routes/journal.ts` | `GET /stats` |

## View history

**App domain:** Journal

The list on the side shows past entries. The notebook shows one entry. Older and Newer move through the list.

| Role | Path | Function |
| --- | --- | --- |
| Page | `src/app/journal/page.tsx` | `getJournalEntries(200)` |
| Sidebar | `src/app/journal/components/EntrySidebar.tsx` | `EntrySidebar` |
| API | `api/src/routes/journal.ts` | `GET /`, `GET /:id`, `DELETE /:id` |

A draft page opens the editor. A submitted page shows the original text. After a correction run, the page also has Corrections, Critique, and Revision faces.

One row with JSON that the API cannot read (`corrections` or `critique`) reads as `null`. It does not fail the list.

## Backup and restore

**App domain:** Journal

The export has every journal column: `title`, `body`, `correctedBody`, `corrections`, `revision`, `critique`, `status`, and the dates.

Restore writes each row over the row with the same id. Rows that are not in the backup stay. For `title`, `revision` and `critique`, these rules apply:

- A backup made before these columns has no such key. Restore keeps the value that the row has now.
- A key that is present is the backup's value, `null` included. A `null` clears the field.
- Restore trims a title and cuts it to 120 UTF-16 units, so the editor can save the row again.
- Restore rejects a `critique` that is not JSON text, and a `revision` that is not text.
- The size check counts `title`, `revision` and `critique` on both sides.

| Role | Path | Function |
| --- | --- | --- |
| Export | `api/src/lib/user-export.ts` | `buildUserExport` |
| Restore | `api/src/routes/data.ts` | `POST /api/data` |
| Title rule | `api/src/lib/journal-fields.ts` | `normalizeTitle` |

## Schema

`title`, `revision` and `critique` are nullable `TEXT` columns. `migrateJournalColumns` in `api/src/db.ts` adds each column that is not there. A restart after a crash between two of them adds the rest. An image that does not know these columns still starts and reads the rows.

### Tables

`journal_entries`, `usage_counters`, `settings` (`targetLanguage`), `user_provider_credentials` for BYOK.

### Tests

- `e2e/journal.spec.ts` (data safety)
- `api/src/routes/journal.test.ts`
- `api/src/routes/data.test.ts` (journal restore)
- `api/src/db.migration.test.ts`
- `src/app/journal/save-pipeline.test.ts`
- `src/lib/journal-local-draft.test.ts`
- `src/app/journal/utils.test.ts`
