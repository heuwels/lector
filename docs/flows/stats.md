# Stats domain

This domain counts activity for the day, streaks, and fluency. Topic domains on the radar are not app domains. See `api/src/lib/domains.ts`.

## Daily stats

**App domain:** Stats

```mermaid
flowchart TD
  tap[Word tap] --> lookups["PUT /api/stats/today dictionaryLookups"]
  save[Save or Known] --> words["PUT /api/stats/today newWordsSaved or wordsMarkedKnown"]
  review[Cloze review] --> cloze["PUT /api/stats/today clozePracticed"]
  dictHit[GET /api/dictionary/lookup] --> ping[recordStudySessionPing]
  gloss[POST /api/translate/gloss] --> ping
  ping --> daily[dailyStats.sessionStartedAt]
```

| Role | Path | Function |
| --- | --- | --- |
| Client | `src/lib/data-layer.ts` | `incrementDailyStat`, `getTodayStats`, `getStreak`, `getFluencyStats` |
| Dates | `src/lib/dates.ts` and `api/src/lib/dates.ts` | `getTodayDate`, `requestTimeZone` |
| Zone sync | `src/components/TimeZoneSync/index.tsx` | `syncTimeZoneSetting` |
| Streak | `src/lib/streak.ts` and `api/src/lib/streak.ts` | `computeStreaks` |
| API | `api/src/routes/stats.ts` | `GET /today`, `PUT /today`, `GET /streak`, `GET /fluency` |
| Ping | `api/src/lib/study-session.ts` | `recordStudySessionPing` |
| Ping route | `api/src/routes/study-ping.ts` | `GET /`, `POST /` |

If a day has dictionary lookups, cloze practice, or read minutes, the day is active. Do not compute a streak on a page.

The web client does not write `minutesRead`. `api/src/lib/stats-derive.ts` estimates read minutes from lesson progress.

The server finds the day in the `timezone` setting. When the setting is empty, `TimeZoneSync` saves the zone of the device. Until then, `apiFetch` sends the zone in the `X-Lector-Time-Zone` header. The Anki add-on sends dated counts at the Anki rollover hour, so the server does not date them.

`POST /api/study-ping` is for scripts. The UI does not call it. Dictionary and translate routes stamp the session on the server.

### Tables

`dailyStats` on `(userId, date, language)`.

### Tests

`e2e/stats.spec.ts`, `e2e/activity-heatmap.spec.ts`, `e2e/fluency.spec.ts`.

## Vocabulary growth range

**App domain:** Stats

The stats page reads the last range for the Vocabulary Growth chart from browser storage. The chart starts at one year when storage has no valid range or is unavailable. Each selection, including All, updates the chart and saves the range in the same browser.

| Role | Path | Function |
| --- | --- | --- |
| Stats page | `src/app/stats/page.tsx` | `StatsPage` |
| Range storage | `src/app/stats/vocab-growth-range.ts` | `readVocabGrowthRange`, `saveVocabGrowthRange` |

Tests: `src/app/stats/vocab-growth-range.test.ts`, `e2e/stats-range.spec.ts`.

## Fluency radar

**App domain:** Stats

The classifier is a background worker. It is not on the tap path.

```mermaid
flowchart TD
  boot[CLASSIFY_WORKER=1] --> worker[classify-worker]
  worker --> pending["knownWords.domain IS NULL"]
  pending --> classify[word-classifier]
  classify --> apply[UPDATE domain]
  stats[GET /api/stats/fluency] --> derive[deriveDomainFluency]
  derive --> radar[DomainFluencyRadar]
```

| Role | Path | Function |
| --- | --- | --- |
| Stats page | `src/app/stats/page.tsx` | `getFluencyStats` |
| Radar | `src/components/DomainFluencyRadar/index.tsx` | `DomainFluencyRadar` |
| Worker | `api/src/lib/classify-worker.ts` | `selectPending`, `applyResults` |
| LLM tags | `api/src/lib/word-classifier.ts` | `classifyWords` |
| Axes | `api/src/lib/domains.ts` | `DOMAINS`, `deriveDomainFluency` |
| API | `api/src/routes/stats.ts` | `GET /fluency` |

The worker classifies only states `level1` to `level4` and `known`. It does not classify `new` or `ignored`. After the worker sets a domain, it does not rewrite it. Invalid output from the LLM stays `NULL` and retries. `general` is valid but is not a radar axis.

### Tables

`knownWords.domain`, `classify_batches`.

Tests: `e2e/domain-fluency-radar.spec.ts`.
