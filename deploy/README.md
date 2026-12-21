# Deployment

## Quick Reference

**Container image:** `registry.lector.dev/lector` (or `ghcr.io/heuwels/lector` to opt out of install statistics — identical image)
**UI port:** 3400
**API:** published on 3457. Set `API_URL` to the origin that the browser uses for the API, for example `http://<host>:3457`. The browser calls the Hono API directly. There is no Next.js proxy. The API must be reachable from the browser.

### Deploy

```bash
cd ~/lector
docker compose pull
docker compose up -d
```

### Files on server (`~/lector/`)

- `docker-compose.yml`: copy from `deploy/docker-compose.yml`
- `.env`: copy from `deploy/.env.example`

### Environment Variables

Compose injects environment variables at runtime. The image contains no secrets.

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | Optional | Enables AI translation for uncommon words |
| `LECTOR_VERSION` | No | Image tag (default: `latest`). A pinned version carries no `v` prefix. Write `3.10.0`, not `v3.10.0`. The git tag keeps the prefix. The image tag drops it. |
| `WEB_PORT` | No | Host port for the UI (default: `3400`) |
| `API_URL` | **Remote** | Browser-facing API origin, for example `http://<host>:3457`. The API is published on host port 3457. The web app calls Hono directly, so the browser must reach it. Default `http://localhost:3457` is correct only on the host. |
| `DATA_PATH` | No | Persistent data directory (default: `./data`) |

Root `docker-compose.yml` is the local path. This `deploy/docker-compose.yml` is the server path. Both pull `registry.lector.dev/lector`, which counts pulls so we have a rough idea how many installs exist. No IP address is stored — see the [privacy policy](https://lector.dev/privacy/).

Both files also carry `ghcr.io/heuwels/lector` as a commented-out line. Swap which line is active to pull the identical image without being counted; nothing else about the install changes.

The `ollama` service starts only when `COMPOSE_PROFILES=ollama` is in `.env`. Each key in `.env` also goes into the container, so a variable that the Compose file does not list still works.

To let an AI agent do the install, give it [`AGENT-SETUP.md`](AGENT-SETUP.md).

For cloud mode, Anki, backups, and adoption of self-host data, see the [docs](https://lector.dev/docs/).

## Text-to-speech server

Lector can speak through your own OpenAI-compatible speech server. Any backend that serves `POST /v1/audio/speech` works. Examples are Speaches, Kokoro-FastAPI, OpenedAI Speech, and OpenAI.

- `TTS_URL`: the base URL of the server. This variable turns the backend on. From a container, use `http://host.docker.internal:<port>` for a server on the host.
- `TTS_API_KEY`: an optional bearer token.
- `TTS_MODEL`: the model name in the request. Default `tts-1`.
- `TTS_VOICE`: one voice for each language, or a voice per language with an optional default. Example: `es:ef_dora,fr:ff_siwis,alloy`. Default `alloy`. A map key is a Lector language code, so a voice name can contain a colon.
- `TTS_FORMAT`: the audio format in the request: `mp3`, `wav`, `opus`, `aac` or `flac`. When it is not set, Lector asks for `mp3`. If the server refuses `mp3`, Lector asks for `wav`.
- `TTS_SEND_LANGUAGE=1`: add a `language` field to the request. Some multilingual servers need it. OpenAI rejects it.

When `TTS_URL` is set, the server replaces Google Cloud TTS for each language that has a Google voice. A language that uses eSpeak NG stays on eSpeak NG, unless `TTS_VOICE` has an entry for its code. Lector caches the audio. The request has no `speed` field, because some models reject it. The browser plays the audio at the speed from Settings. If the server fails, the app uses the browser voice.

In Settings, select **Managed voice** to use the server. On a self-host, Settings also shows the speech model and the voice for the active study language. Lector reads the lists from `GET /v1/models` and `GET /v1/audio/voices`. If the server has no list, Settings shows a text field. A choice in Settings replaces `TTS_MODEL` and `TTS_VOICE` for that account. In cloud mode, only the variables apply.

## Cost controls

The app caches synthesized audio. Repeat requests for the same language, voice, rate, and text come from the cache. Default store: `DATA_DIR/tts-cache`.

- `TTS_CACHE=0`: disable the cache
- `TTS_CACHE_MAX_BYTES`: size cap. The cache evicts the oldest entries. Default 1 GiB.
- `TTS_CACHE_S3_BUCKET`: store audio in S3-compatible object storage. Optional companions are `TTS_CACHE_S3_REGION`, `TTS_CACHE_S3_PREFIX` (default `tts-cache/`), and `TTS_CACHE_S3_ENDPOINT`. Credentials come from the usual `AWS_*` and `S3_*` variables. Attach a bucket lifecycle rule for eviction.

When the provider supports a batch API, the word-to-domain classifier uses it at 50% of the synchronous price. Anthropic with an API key is the current batch path. LM Studio, Ollama, and OpenRouter stay on the synchronous path.

- `CLASSIFY_BATCH=0`: force the synchronous path
- `CLASSIFY_BATCH_MAX_REQUESTS`: prompts per batch. Each prompt carries `CLASSIFY_BATCH_SIZE` words. Default 40 × 30.

## Audio import and transcription

Import Audio uploads a podcast or a recording. A worker transcribes it into a timestamped transcript. The result is a reading lesson and a listen-along player. Transcription uses any OpenAI-compatible `POST /v1/audio/transcriptions` backend.

- **Local, default on a Mac.** Run [Speaches](https://speaches.ai) or `faster-whisper-server` on the host, not inside the Lector container. Default `ASR_URL` is `http://localhost:8000`. From a container use `ASR_URL=http://host.docker.internal:8000`.
- **Hosted fallback on Groq.** Set `ASR_URL=https://api.groq.com/openai` plus `ASR_API_KEY` plus `ASR_MAX_BYTES=104857600`.

`ASR_MODEL` defaults to `whisper-large-v3`. The language hint is always sent. Enable the worker with `TRANSCRIBE_WORKER=1`. Audio files live under `DATA_DIR/audio/`. They are not part of the JSON export. The transcript text is part of the export.

`ffmpeg` is optional. It supplies the duration estimate at upload time.

On billed cloud plans, two limits apply. Self-host ignores them.

- `audioTranscriptionMinutesPerMonth`: minutes reserved at upload from the probed duration. Cloud is 300 per month. Plus is 900. Free is 0.
- `maxAudioStorageBytes`: total audio on disk. Cloud is 2 GiB. Plus is 10 GiB.

Both are tunable through `LECTOR_PLAN_LIMITS`.
