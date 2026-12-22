# Settings domain

This domain holds user keys, the LLM provider, personal access tokens, and account delete. Plan tiles live in [Billing](billing.md). Known-word import lives in [Vocabulary](vocabulary.md).

## Save settings

**App domain:** Settings

The settings page writes one key at a time.

| Role | Path | Function |
| --- | --- | --- |
| Page | `src/app/settings/page.tsx` | Settings page |
| Client | `src/lib/data-layer.ts` | `getSetting`, `setSetting`, `deleteSetting` |
| API | `api/src/routes/settings.ts` | `GET /:key`, `PUT /:key`, `DELETE /:key` |
| Keys | `api/src/lib/settings-keys.ts` | `validateSettingWrite` |

The `settings` table stores JSON values. Secret keys return a redaction sentinel on read.

### Branches

- Theme and timezone write the same table.
- Practice settings write cloze and dictation keys.
- TTS settings write voice keys. See [Listen](listen.md).
- Anki settings write the AnkiConnect URL. See [Anki](anki.md).

## Word lookup

**App domain:** Settings

The Word lookup setting selects how the reader shows a word below 1024px. The values are Popup and Drawer. Popup is the default. A screen of 1024px or wider always shows the drawer.

| Role | Path | Function |
| --- | --- | --- |
| UI | `src/app/settings/components/WordLookupSettings/index.tsx` | `WordLookupSettings` |
| Storage | `src/utils/storage.ts` | `readWordPanelStyle`, `writeWordPanelStyle` |
| Hook | `src/utils/hooks.ts` | `useWordPanelStyle` |

The setting is in browser storage, key `lector-word-panel-style`. It does not write the `settings` table. The reading text setting uses browser storage for the same reason. A phone and a desktop can need different values. See [Popup and drawer](translation.md#popup-and-drawer).

Tests: `e2e/word-popup.spec.ts`.

## Configure LLM

**App domain:** Settings

Selfhost uses `LLMSettings`. Cloud uses `BYOKSettings`. `getProvider` reads the same keys on the API.

`LLMSettings` saves `llmProvider` only when the user changes the provider. While that key is absent, `resolveProviderName` selects the provider. It selects Anthropic if an Anthropic credential exists. If not, it selects the OpenAI-compatible backend when that backend has a URL, a model, or a key.

```mermaid
flowchart TD
  Mode{lectorMode} -->|selfhost| LLM[LLMSettings]
  Mode -->|cloud| BYOK[BYOKSettings]
  LLM --> Settings[PUT /api/settings/:key]
  BYOK --> Creds[PUT /api/byok]
  Settings --> Provider[getProvider]
  Creds --> Provider
```

| Role | Path | Function |
| --- | --- | --- |
| Selfhost UI | `src/app/settings/components/LLMSettings/index.tsx` | LLMSettings |
| Cloud UI | `src/app/settings/components/BYOKSettings.tsx` | BYOKSettings |
| Status | `api/src/routes/llm-status.ts` | `GET /` |
| BYOK API | `api/src/routes/byok.ts` | `GET /`, `PUT /`, `DELETE /` |
| Crypto | `api/src/lib/byok.ts` | `saveByokCredential`, `getByokCredential` |
| Provider | `api/src/lib/llm/index.ts` | `getProvider` |

### Branches

- Selfhost stores the endpoint in `settings`. It also stores the model and the key.
- Cloud stores the user key in `user_provider_credentials`. The server encrypts the secret.
- A valid BYOK key raises AI abuse caps. Product caps stay on the plan.
- OpenAI-compatible presets only fill the URL. The API sees one provider.

## Gloss language

**App domain:** Settings

The gloss language is the language of meanings, translations and tutor explanations. The study language is the language that the learner reads. The gloss language is English by default.

### Resolution

`resolveGlossLanguage(userId, studyLanguage)` in `api/src/lib/gloss-language.ts` is the only reader of the two settings. For study language L, the order is:

1. The override for L in `glossLanguageOverrides`.
2. The account default in `glossLanguage`.
3. English (`en`).

If the result is not usable for L on this server, the resolver returns English with a `fallbackReason`:

- `not-offered`: the server does not offer that language, or the stored code is unknown.
- `same-as-study`: the gloss language is L itself.

Only the English name from the registry reaches a prompt. Stored text never reaches a prompt.

### Storage

Both keys live in the `settings` table, one row per user, with JSON values:

| Key | Value |
| --- | --- |
| `glossLanguage` | One code, for example `"es"`. |
| `glossLanguageOverrides` | A map from study language to gloss language, for example `{"grc":"en","de":"es"}`. |

The data export carries both keys. A restore skips a gloss row with a language that cannot gloss. A malformed gloss row rejects the restore.

### Rules

The server accepts `en` and each pack with `canGloss: true`. The preview variable `LECTOR_PREVIEW_GLOSS_LANGUAGES` does not exist since #584.

- Every write path checks the rules: `PUT /api/settings`, `PUT /api/settings/:key`, and the restore.
- A pack with `canGloss: false` is never a gloss language. Ancient Greek, Latin, Biblical Hebrew and Esperanto are such packs.
- An override that equals its study language fails on write.

| Role | Path | Function |
| --- | --- | --- |
| UI | `src/app/settings/components/GlossLanguageSettings/index.tsx` | GlossLanguageSettings |
| View | `src/app/settings/components/GlossLanguageSettings/view.tsx` | GlossLanguageSettingsView |
| Client | `src/lib/gloss-language.ts` | `glossFallbackNotice`, `withGlossOverride` |
| API | `api/src/routes/settings.ts` | `GET /gloss-languages` |
| Resolver | `api/src/lib/gloss-language.ts` | `resolveGlossLanguage`, `glossSettingPolicyError` |
| Capability | `languages/gloss.ts` | `canGlossIn`, `glossLanguagesBesideEnglish` |

### Branches

- The block renders inside `LanguagesSettings` on every deployment.
- The block has one control for the account default. Each study language then has a "Meanings in" select.
- A study language that falls back shows a short notice under its select.
- A save clears the session cache of `lookupWordRemote`, because those meanings are in the old gloss language.

### Tests

`api/src/lib/gloss-language.test.ts`, `api/src/lib/gloss-consumers.test.ts`, `api/src/lib/prompts-english-baseline.test.ts`, `src/app/settings/components/GlossLanguageSettings/view.test.tsx`, `e2e/gloss-language.spec.ts`.

## Interface language

**App domain:** Settings

The interface language is the language of the app text. It is not the gloss language. The interface languages are English, Spanish and Lithuanian. Each holds every message of the English catalogue, and a test keeps it complete.

`InterfaceLanguageSettings` is the control, in the Appearance block. It saves the selection on the device with `setLocale()`, not in the account. Read [`docs/i18n.md`](../i18n.md) for the catalogue and the locale rules.

`PracticeSettings` names the gloss language in its translation hint. `useEffectiveGlossLanguage` in `src/lib/use-gloss-language.ts` reads `GET /api/settings/gloss-languages` for that name.

## API tokens

**App domain:** Settings

A personal access token lets a CLI or script call the API.

| Role | Path | Function |
| --- | --- | --- |
| UI | `src/app/settings/components/APITokens/index.tsx` | APITokens |
| Client | `src/lib/data-layer.ts` | `createApiToken`, `getApiTokens`, `revokeApiToken` |
| API | `api/src/routes/tokens.ts` | `POST /`, `GET /`, `DELETE /:id` |

The raw token shows once. The table stores a hash. Scope `*` is the default.

## MCP assistant

**App domain:** Settings

An AI assistant connects to the Model Context Protocol (MCP) endpoint with an API token. It reads the known words, saves words to the vocabulary, and saves a lesson. See [`docs/mcp.md`](../mcp.md).

| Role | Path | Function |
| --- | --- | --- |
| UI | `src/app/settings/components/APITokens/components/ConnectAssistant/index.tsx` | ConnectAssistant |
| API | `api/src/routes/mcp.ts` | `POST /api/mcp` |
| Protocol | `api/src/lib/mcp/server.ts` | `handleMcpMessage` |
| Tools | `api/src/lib/mcp/tools.ts` | `TOOLS` |

Each tool scopes rows to the token owner and to one language. `create_lesson`, `mark_words`, and `save_words` pass the same plan limits as the app. `save_words` writes `vocab` rows with `source` set to `assistant`.

## What's new

**App domain:** Settings

After an update, a toast tells the learner the new version. Its button opens the release notes since the last release that the learner saw. Settings → About has the same dialog, with the five newest releases of the bundle.

| Role | Path | Function |
| --- | --- | --- |
| Toast | `src/components/WhatsNew/index.tsx` | `WhatsNew`, `noticeFor` |
| Dialog | `src/components/WhatsNew/WhatsNewDialog.tsx` | `WhatsNewDialog` |
| About | `src/app/settings/components/VersionInfo/index.tsx` | `VersionInfo` |
| Client | `src/lib/releases.ts` | `releaseOfBuild`, `unseenReleases`, `getReleases` |
| API | `api/src/routes/releases.ts` | `GET /api/releases` |

The `lastSeenRelease` setting holds the last release that the learner saw. A new account stores the release of the bundle and gets no toast. The release of a bundle comes from its `git describe` string, so a cloud deploy at `v3.18.0-3-gabc1234` reads as `3.18.0`.

The API reads the GitHub releases and keeps them in memory for six hours. The browser never calls GitHub. `RELEASE_FETCH=0` stops the calls, and the dialog then gives a link to the releases page.

### Branches

- Cloud removes the `## Self-host` section of each release body.
- When GitHub has a newer release, self-host shows a toast. The toast waits for a page load with no update toast. A closed toast stays closed for that release.
- Self-host shows the newer release in Settings → About.

## Delete account

**App domain:** Settings

Cloud only. The user types `DELETE`. Better Auth sends a confirm email. The click erases the tenant data. Erasure keeps the product-mail opt-out row. That row stores a hash of the address.

| Role | Path | Function |
| --- | --- | --- |
| UI | `src/app/settings/components/DeleteAccount/index.tsx` | `handleDelete` |
| Client | `src/lib/auth-client.ts` | `authClient.deleteUser` |
| Engine | `api/src/lib/accounts.ts` | delete-user confirmation mail |

Selfhost has one implicit user. The card does not render.

### Tables

`settings`, `user_provider_credentials`, `api_tokens`.
