# MCP endpoint for AI assistants

Lector has a Model Context Protocol (MCP) endpoint. An AI assistant, for example Claude, can connect to it. The assistant can read the words that the learner knows. It can then write a text at the level of the learner and save the text as a lesson.

## Endpoint

| Item | Value |
| --- | --- |
| URL | `<API origin>/api/mcp`. For a local self-host, this is `http://localhost:3457/api/mcp`. |
| Transport | Streamable HTTP. Each JSON-RPC message is one `POST`. The server keeps no sessions. |
| Response | `application/json`. A notification gets `202 Accepted` with no body. |
| Protocol versions | `2026-07-28`, `2025-11-25`, `2025-06-18`, and `2025-03-26` |
| Auth | `Authorization: Bearer <token>`, with an API token from Settings |

The path starts with `/api/` because a deploy sends `/api/*` to the API. A path at the root goes to the UI.

The endpoint serves two kinds of client:

- A client that uses version `2026-07-28` puts the version in `_meta` on each call. It also sends the `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` headers. The server checks that each header agrees with the body. The server also answers `server/discover`.
- An older client sends `initialize` first. The server answers with the version that the client asked for, or with `2025-11-25`. The server does not issue an `Mcp-Session-Id`.

`GET` and `DELETE` get `405`. The endpoint has no event stream and no sessions.

## Tokens and scopes

Create a token in Settings, then API Tokens. The endpoint needs a token, also in self-host mode.

| Status | Cause |
| --- | --- |
| `401` | No token, a bad token, or an expired token |
| `403` | The token does not have `vocab:read`, or the `Origin` header is not trusted |

A token with all scopes can use all tools. A narrow token can use the tools that its scopes permit:

| Tool | Scope |
| --- | --- |
| `get_progress` | `vocab:read` |
| `list_words` | `vocab:read` |
| `list_lessons` | `collections:read` |
| `get_lesson` | `collections:read` |
| `create_lesson` | `collections:write` |
| `mark_words` | `vocab:write` |

If the token does not have the scope of a tool, the tool result has `isError: true` and names the scope.

## Tools

Each tool reads and writes only the data of the token owner. Each tool works on one language. Give a `language` code, for example `af` or `de`. If you do not give a language, the tool uses the active language of the learner. No tool deletes data.

Each result has the data as JSON text in `content` and as an object in `structuredContent`.

### get_progress

Gives the languages of the learner and the active language. It also gives the number of words in each state, the number of due practice cards, and the number of lessons.

| Argument | Type | Note |
| --- | --- | --- |
| `language` | string | Optional |

### list_words

Gives the words of the learner in alphabetical order. Each word has its state and its saved meaning. If the learner did not save a meaning, the value is `null`.

| Argument | Type | Note |
| --- | --- | --- |
| `language` | string | Optional |
| `state` | string | Optional. `new`, `level1` to `level4`, `known`, `ignored`, or `learning`. The value `learning` gives `level1` to `level4`. |
| `limit` | integer | Optional. 1 to 2000. The default is 500. |
| `offset` | integer | Optional. The default is 0. |

The result has `total` and `nextOffset`. To read all words, call again with `offset` set to `nextOffset`. When `nextOffset` is `null`, stop.

### list_lessons

Gives the most recent lessons, newest first. The result does not include the lesson text.

| Argument | Type | Note |
| --- | --- | --- |
| `language` | string | Optional |
| `limit` | integer | Optional. 1 to 100. The default is 20. |

### get_lesson

Gives the title and the text of one lesson. The tool cuts a text that is longer than 100,000 characters, and then `truncated` is `true`.

| Argument | Type | Note |
| --- | --- | --- |
| `lesson_id` | string | Required. Get it from `list_lessons`. |
| `language` | string | Optional |

### create_lesson

Saves a text as a new lesson. Lector puts the lesson in a new collection with the same title. The author of the collection is `AI assistant`. The text can be plain text or Markdown.

| Argument | Type | Note |
| --- | --- | --- |
| `title` | string | Required. 200 characters maximum. |
| `text` | string | Required |
| `language` | string | Optional |

The result gives `lessonId`, `collectionId`, and `coverage`. The `coverage` object shows how many words in the text the learner knows. A word with the state `known` or `ignored` counts as known. The `wordsNotKnown` list shows the first 50 other words.

The plan limits of the app apply. If the new collection or lesson goes above a limit, Lector saves nothing. The result then has `isError: true` and `structuredContent.error` is `plan_limit`.

### mark_words

Sets the state of one or more words.

| Argument | Type | Note |
| --- | --- | --- |
| `words` | string array | Required. 1 to 500 words. |
| `state` | string | Required. `known`, `learning`, or `ignored`. |
| `language` | string | Optional |

Lector stores each word in the same form as the reader does, so `Kat` and `kat` are one word. The state `learning` sets a new word to `level1`. A word that is already at `level1` to `level4` keeps its level. The known-word limits of the plan apply.

## Server instructions

The server sends instructions to the assistant. The instructions tell the assistant to do these steps:

1. Call `get_progress`.
2. Call `list_words` with the state `known`, and read all pages.
3. Write a text. About 95% of its words must be words that the learner knows.
4. Save the text with `create_lesson`.
5. Tell the learner the `coverage.knownPercent` value.

## Connect a client

Settings, then API Tokens, shows the endpoint for your server and a config example. The example below is for Claude Code and Claude Desktop:

```json
{
  "mcpServers": {
    "lector": {
      "type": "http",
      "url": "http://localhost:3457/api/mcp",
      "headers": { "Authorization": "Bearer <your token>" }
    }
  }
}
```

For Claude Code, you can also use this command:

```bash
claude mcp add --transport http lector http://localhost:3457/api/mcp --header "Authorization: Bearer <your token>"
```

## Limits of this release

- The endpoint does not support OAuth. Use an API token.
- The endpoint cannot import a URL, a video, or a book.
- No tool deletes data.
