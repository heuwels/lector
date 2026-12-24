# Onboarding domain

Onboarding is the product name for first-run setup. This domain picks a language and seeds starter texts. It then runs a short guided lesson. It also creates 3 cloze cards.

## Language setup

**App domain:** Onboarding

```mermaid
sequenceDiagram
  actor User
  participant Guard as SetupGuard
  participant Setup as Setup page
  participant DL as data-layer
  participant Onb as onboarding.ts
  participant Read as ReadPage
  participant Practice as PracticePage

  User->>Guard: First visit
  Guard->>DL: getSetting targetLanguage
  alt Missing language
    Guard->>Setup: /setup
  end
  User->>Setup: Pick language then Start
  Setup->>DL: seedStarterContent
  DL->>Onb: POST /api/starter/seed
  Setup->>Onb: startOnboarding
  Setup->>Read: /read/:id?onboarding=1
  Note over Read: Save three words at level 1 to 4
  Read->>DL: createOnboardingCloze
  Read->>Practice: /practice?onboarding=1
  Practice->>DL: getOnboardingCloze
  Practice->>Onb: completeOnboarding
```

### Key files

| Role | Path | Function |
| --- | --- | --- |
| Guard | `src/components/SetupGuard/index.tsx` | `SetupGuard` |
| Setup | `src/app/setup/page.tsx` | `handleContinue` |
| Client | `src/lib/onboarding.ts` | `getOnboardingSnapshot`, `startOnboarding`, `skipOnboarding`, `completeOnboarding`, `recordLearnerEvent` |
| Starter client | `src/lib/data-layer.ts` | `seedStarterContent`, `getStarterStatus`, `createOnboardingCloze`, `getOnboardingCloze` |
| Coach | `src/components/OnboardingCoach/index.tsx` | `OnboardingCoach` |
| API | `api/src/routes/onboarding.ts` | `GET /`, `POST /start`, `POST /skip`, `PATCH /`, `POST /complete` |
| Starter API | `api/src/routes/starter.ts` | `GET /status`, `POST /seed` |
| Cloze | `api/src/routes/cloze.ts` | `POST /onboarding`, `GET /onboarding` |
| Content | `api/src/lib/starter-content.ts` | `loadStarterContent`, `hasStarterContent` |
| Packs | `languages/<code>/content/starter/` | markdown plus `manifest.json` |
| Availability | `languages/availability.ts` | `selectableLanguages` |

### Branches

- Skip to library records `skipped` and does not run the guided lesson.
- Seed is once per user and language (`settings` key `starterSeeded:{lang}`). Delete of starter does not re-seed.
- Other collections in that language return `library-not-empty`.
- Phrase saves do not create cloze cards for Onboarding.
- Practice needs 3 words that the user saved. It also needs 3 cards. Else the page shows a recovery empty state.
- Cloud `AuthGuard` runs before `SetupGuard`.

### Tables

`settings`, `learner_profiles`, `onboarding_progress`, `learner_events`, `collections`, `lessons`, `clozeSentences`, `vocab`.

### Tests

`e2e/onboarding.spec.ts`, `e2e/language-setup.spec.ts`, `e2e/starter-content.spec.ts`.

## Add a language

**App domain:** Onboarding

The picker lists only the languages that the account opted into. **Add a language** expands the rest of the registry inside the same menu. A selection there switches to that language, and the API opts the account in on the write.

```mermaid
sequenceDiagram
  actor User
  participant Pick as LanguageSelector
  participant DL as data-layer
  participant API as settings.ts
  participant EL as enabled-languages.ts

  User->>Pick: Open the picker
  Pick->>DL: getSetting enabledLanguages
  User->>Pick: Add a language then pick one
  Pick->>DL: setSetting targetLanguage
  DL->>API: PUT /api/settings/targetLanguage
  API->>EL: ensureLanguageEnabled
  EL->>API: enabledLanguages gains the code
  Pick->>DL: seedStarterContent
```

### Key files

| Role | Path | Function |
| --- | --- | --- |
| Picker | `src/components/LanguageSelector/index.tsx` | `LanguageSelector` |
| Settings | `src/app/settings/components/LanguagesSettings/index.tsx` | `LanguagesSettings` |
| Hook | `src/utils/hooks.ts` | `useEnabledLanguages` |
| Shared list | `languages/enabled.ts` | `normalizeEnabledLanguages`, `availableLanguages` |
| Availability | `languages/availability.ts` | `isLanguageSelectable`, `selectableLanguages` |
| API | `api/src/lib/enabled-languages.ts` | `readEnabledLanguages`, `ensureLanguageEnabled` |
| Backfill | `api/src/db.ts` | `migrateEnabledLanguages` |

### Branches

- Every writer of `targetLanguage` opts the account in. Onboarding, the picker and a restore all take that path.
- The active language is always listed, whatever the stored list holds.
- Settings, then Languages, adds a language without a switch.
- The same section removes a language from the list.
- Remove keeps the words, texts and cards of that language.
- A hidden pack is not in the add choices. Read [Hidden packs](#hidden-packs).
- An account from before this flow gets a list at boot. The list holds its target language plus every language its rows carry.

### Tables

`settings`.

### Tests

`e2e/language-opt-in.spec.ts`, `api/src/db-enabled-languages.test.ts`, `api/src/routes/settings.test.ts`, `languages/enabled.test.ts`.

## Hidden packs

**App domain:** Onboarding

A pack manifest can set `availability: 'hidden'`. The setup page does not show a hidden pack. The add choices in the picker and in Settings do not show it. No pack is hidden today. English (`en`) was the last one, until its Lithuanian pair dictionary and cloze bank landed.

The gate is for the interface only. The owner made this decision. The API accepts a hidden pack like any other registry code. An account can set a hidden pack through the API.

An account that uses a hidden pack keeps it. The picker lists it as the active language or as an opted-in language. The app does not change to another language.

`LECTOR_PREVIEW_LANGUAGES` makes hidden packs selectable on one deployment. The value is a list of codes with commas, for example `en`. `docker-entrypoint.sh` writes it into `/__env.js`. The browser reads it from `window.__ENV__`. The API does not read it.

### Key files

| Role | Path | Function |
| --- | --- | --- |
| Status field | `languages/types.ts` | `LanguageConfig.availability` |
| Gate | `languages/availability.ts` | `isLanguageSelectable`, `selectableLanguages`, `previewLanguages` |
| Add choices | `languages/enabled.ts` | `availableLanguages` |
| Setup | `src/app/setup/page.tsx` | `languageCards` |
| Runtime config | `docker-entrypoint.sh` | writes `/__env.js` |

### Tests

`languages/availability.test.ts`, `languages/enabled.test.ts`, `languages/registry.test.ts`, `api/src/routes/settings.test.ts`, `e2e/language-availability.spec.ts`.
