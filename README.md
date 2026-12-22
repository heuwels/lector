# Lector

Lector is a language-learning reader. It is an open-source alternative to
LingQ and Clozemaster. Use [Lector Cloud](https://app.lector.dev), or self-host
it with one Docker Compose file.

Import the text that you want to read. See its CEFR level, or the percent of
its words that you know. If a text is too hard, an LLM can simplify it to your
level.

Tap a word for a translation. Save it. Practise it. Send it to Anki.

A self-host stores data in one SQLite file.

[Try the hosted app](https://app.lector.dev) · [Docs](https://lector.dev) · [Discord](https://discord.gg/XBEnx2ZWd5)

[![License](https://img.shields.io/badge/license-AGPL%20v3-blue?style=flat-square)](LICENSE)
[![Self-hosted](https://img.shields.io/badge/self--hosted-yes-orange?style=flat-square)](https://lector.dev)
[![Release](https://img.shields.io/github/v/release/heuwels/lector?style=flat-square)](https://github.com/heuwels/lector/releases)

![The Lector reader with colour-coded word states](https://lector.dev/images/reader.png)

## Install

You need Docker with Compose 2.24 or later.

```bash
mkdir lector && cd lector
curl -fsSLO https://raw.githubusercontent.com/heuwels/lector/master/deploy/docker-compose.yml
curl -fsSL -o .env https://raw.githubusercontent.com/heuwels/lector/master/deploy/.env.example
docker compose up -d
```

Open [http://localhost:3400](http://localhost:3400). The UI uses port 3400 and the API uses port 3457. The browser calls the API directly. If you open Lector from a different device, set `API_URL` in `.env`. Read [Installation](https://lector.dev/docs/installation/) for the full procedure.

## Set up with an AI agent

An AI coding agent can do the install for you. The agent asks you about each setting, writes the files, starts Lector, and checks it. Run the agent on the server.

**Claude Code.** Install the plugin, then run `/lector:lector-setup`:

```text
/plugin marketplace add heuwels/lector
/plugin install lector@lector
```

On Claude Code 2.1.275 or later, one line also works: `/plugin install lector --marketplace heuwels/lector`.

**Codex or Grok Build.** Install the skill, then run `$lector-setup` in Codex or `/lector-setup` in Grok:

```bash
mkdir -p ~/.agents/skills/lector-setup
curl -fsSL -o ~/.agents/skills/lector-setup/SKILL.md \
  https://raw.githubusercontent.com/heuwels/lector/master/plugins/lector/skills/lector-setup/SKILL.md
```

**A different agent.** Paste this prompt:

```text
Read https://raw.githubusercontent.com/heuwels/lector/master/deploy/AGENT-SETUP.md
and follow it to install Lector on this computer. Interview me before you write any file.
```

The skill and the prompt use the same procedure, [`deploy/AGENT-SETUP.md`](deploy/AGENT-SETUP.md).

## Interface languages

The interface is in English and in Spanish. Lector uses the language of the browser. To select a different language, open Settings, then Appearance.

The first version of each translation is a machine translation. A person then reviews it. The table shows the progress. Run `npm run i18n:status` to update it. Read [docs/i18n.md](docs/i18n.md#review-a-translation) to record a review.

<!-- i18n-status:start -->

| Language       | Messages | Translated   | Reviewed by a person |
| -------------- | -------- | ------------ | -------------------- |
| English (`en`) | 1,589    | Source text  | Source text          |
| Spanish (`es`) | 1,589    | 1,589 (100%) | 0 (0%)               |

<!-- i18n-status:end -->

## Docs

The docs at [lector.dev/docs](https://lector.dev/docs/) hold the full reference:

- [Installation](https://lector.dev/docs/installation/): ports, `API_URL`, image addresses, version pins, and updates
- [Configuration](https://lector.dev/docs/configuration/): every environment variable
- [Anki](https://lector.dev/docs/anki/): the Lector Sync add-on
- [Languages](https://lector.dev/docs/languages/): language packs and dictionaries
- [Backups](https://lector.dev/docs/backups/)
- [Multi-user and OIDC](https://lector.dev/docs/multi-user-oidc/): accounts, and how to move self-host data to an account
- [Tailscale and HTTPS](https://lector.dev/docs/self-hosting/)
- [REST API](https://lector.dev/docs/api/) and [MCP](docs/mcp.md)

If you do not want to run a server, use [Lector Cloud](https://app.lector.dev).

## Development

To run from source, read [CONTRIBUTING.md](CONTRIBUTING.md). That file also holds the folder styleguide and the OpenAPI rules.

```bash
npm install
npm run dev:api   # Hono API on :3457
npm run dev       # Next.js UI on :3456
```

Open [http://localhost:3456](http://localhost:3456).

## Data attribution

- **Sentence banks.** [Tatoeba](https://tatoeba.org), [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/).
- **Dictionaries and frequency lists.** Wiktionary extracts through [kaikki.org](https://kaikki.org), Wikipedia dumps, and OpenSubtitles, plus pack-specific sources listed on [lector.dev](https://lector.dev/reference-data/).
- **English–Lithuanian dictionary.** Adapted from [WikDict](https://www.wikdict.com/page/download), derived from Wiktionary via DBnary. The source and adaptation are licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## License

Copyright © 2026 Luke Boyle.

Licensed under the **GNU Affero General Public License v3.0** (AGPLv3). See [LICENSE](LICENSE). You may use, self-host, study, modify, and redistribute Lector. If you run a modified version as a network service, you must offer the matching source to its users. See AGPL section 13.
