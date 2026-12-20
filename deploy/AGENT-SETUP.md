# Set up Lector with an AI agent

This file is for an AI coding agent, for example Claude Code, Codex, Grok Build, or Cursor. A person gives you
this file to install a self-hosted Lector on a computer that they control. Do the steps in order.

The human version of this procedure is at <https://lector.dev/docs/installation/>. The two files in
this folder, `docker-compose.yml` and `.env.example`, are the source of truth. If a page disagrees
with these files, use the files.

## Rules

- Ask the user one question at a time. Give the default answer with each question.
- If the user does not know an answer, use the default.
- If the user says "defaults" at any time, use the default for each question that remains. Then
  go to step 3.
- Do not show a secret value in your output. If the user gives you a key, write it only into
  `.env`.
- Do not use `sudo`, and do not install software, until the user agrees.
- Do not open a port to the internet. Do not change a firewall or a router.
- If a container with the name `lector` already exists, stop. Ask the user before you change it.

## Step 1. Check the host

1. Run `docker --version`.
2. Run `docker compose version`. Compose must be version 2.24 or later.
3. If the host does not have Docker or Compose, stop. Give the user <https://docs.docker.com/get-docker/>.
4. Run `docker ps -a --filter name=lector`. If a container shows, stop and ask the user.
5. Make sure that host ports 3400 and 3457 are free. On Linux, run `ss -ltn`. On macOS, run
   `lsof -iTCP -sTCP:LISTEN -P -n`.
6. Make sure that the disk has 5 GB free.

The Lector image is about 1.8 GB. Each dictionary is a separate download. All the
dictionaries together are about 2.6 GB. Ollama and one model need 5 GB to 10 GB more.

## Step 2. Interview the user

Do not write a file until the interview is complete.

First, show the user this table of defaults. Then ask: "Do you want these defaults, or do you want
to answer each question?"

| Question       | Default                                  |
| -------------- | ---------------------------------------- |
| Folder         | `~/lector`                               |
| Access         | Only this computer                       |
| Port           | `3400`                                   |
| Image address  | `registry.lector.dev`                    |
| Version        | The newest version, with internet access |
| Accounts       | One person with no login                 |
| AI translation | No AI. The local dictionary only.        |
| Languages      | Download each dictionary when you add it |
| Speech         | The voice of the browser                 |

If the user wants the defaults, go to step 3. If not, ask the questions below in this order. Tell
the user that they can say "defaults" at any time to accept the remaining defaults.

### 2.1 Folder

Ask: "Where do you want the Lector files?" The default is `~/lector`. Lector keeps its database in
the `data` folder below this folder.

### 2.2 Access

Ask: "Which devices will open Lector?"

| Answer                                                      | Setting                         |
| ----------------------------------------------------------- | ------------------------------- |
| Only this computer (default)                                | `API_URL=http://localhost:3457` |
| Other devices on the home network or on a Tailscale network | `API_URL=http://<host>:3457`    |
| A domain with HTTPS through a reverse proxy                 | `API_URL=https://<domain>`      |

The browser calls the API directly. `API_URL` is the address of the API as the browser sees it. It
is not the address of the API inside Docker.

For the second answer, find the address that the other devices use. Show the user the output of
`hostname -I` on Linux or `ipconfig getifaddr en0` on macOS. If `tailscale status` works, also show
the Tailscale name of the host. Let the user choose. Do not write the text `your-server` into
`API_URL`.

For the third answer, tell the user to read <https://lector.dev/docs/self-hosting/#reverse-proxy>.
Configure the proxy only if the user asks you to.

### 2.3 Port

Ask: "Which port do you want for the web page?" The default is `3400`. Write the answer to
`WEB_PORT`.

The API always uses port 3457 inside the container. If host port 3457 is not free, change the host
side of the `"3457:3457"` line in `docker-compose.yml`. Then use the same port in `API_URL`.

### 2.4 Image address

Tell the user these facts. Then ask which address they want.

- The default address is `registry.lector.dev/lector`. It counts image downloads. It keeps no IP
  address. See <https://lector.dev/privacy/>.
- The address `ghcr.io/heuwels/lector` gives the same image with no count.

For the second answer, put a `#` before the `registry.lector.dev` image line in
`docker-compose.yml`. Remove the `#` from the `ghcr.io` image line.

### 2.5 Version

Ask: "Do you want the newest version on each update, or one fixed version?" The default is the
newest version.

Then ask: "Will this computer have an internet connection after the install?" The default is yes.

Use the two answers to set `LECTOR_VERSION`:

| Version | Internet after the install | `LECTOR_VERSION` | Other setting                     |
| ------- | -------------------------- | ---------------- | --------------------------------- |
| Newest  | Yes                        | `latest`         | None                              |
| Fixed   | Yes                        | `3.18.0`         | None                              |
| Newest  | No                         | `full`           | `DICT_FETCH=0`, `RELEASE_FETCH=0` |
| Fixed   | No                         | `3.18.0-full`    | `DICT_FETCH=0`, `RELEASE_FETCH=0` |

For a fixed version, get the latest release from
<https://api.github.com/repos/heuwels/lector/releases/latest>. Use the `tag_name` with no `v`. The
value `v3.18.0` does not resolve.

A `full` image holds every dictionary. It is about 2.6 GB larger. Without internet, Lector cannot
download a dictionary, so it must use a `full` image.

### 2.6 Accounts

Ask: "Will one person use Lector with no login, or do you want accounts?" The default is one person
with no login.

For accounts, set these values:

- `LECTOR_MODE=cloud`
- `BETTER_AUTH_SECRET`: the output of `openssl rand -base64 32`
- `BETTER_AUTH_URL`: the origin that the user opens in the browser

Then ask whether the user wants a sign-in with GitHub or with an OpenID Connect (OIDC) provider.
Get the values from <https://lector.dev/docs/multi-user-oidc/>. Without `RESEND_API_KEY`, the
verification mail goes to the server log.

### 2.7 AI translation

The local dictionary covers common words with no AI. AI gives translations for rare words and
phrases, the tutor, and journal corrections. Ask: "Which AI do you want?"

| Answer                                                           | Settings                                             |
| ---------------------------------------------------------------- | ---------------------------------------------------- |
| No AI (default)                                                  | No change                                            |
| An Anthropic API key                                             | `LLM_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`     |
| A Claude Pro or Max plan                                         | `LLM_PROVIDER=anthropic` and `CLAUDE_OAUTH_TOKEN`    |
| Ollama in Docker, with Lector                                    | `COMPOSE_PROFILES=ollama` and `LLM_PROVIDER=openai`  |
| An OpenAI-compatible server, for example OpenRouter or LM Studio | `LLM_PROVIDER=openai` and the `OPENAI_COMPAT_*` keys |

For a Claude plan, the user runs `claude setup-token` to get the token.

For Ollama in Docker, keep `OPENAI_COMPAT_URL` empty, because the default is the `ollama` service.
Then ask about the GPU and the model.

#### Ollama: GPU

Ask: "Does this computer have a GPU for the model?" Find the answer first if you can. On Linux, run
`nvidia-smi` and `docker info`. On macOS, run `uname -m`.

| GPU                      | What to do                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| An NVIDIA GPU on Linux   | Remove the `#` from the `deploy:` block under the `ollama` service in `docker-compose.yml`.                                      |
| An AMD GPU on Linux      | Change the `ollama` image to `ollama/ollama:rocm`. Add the devices `/dev/kfd` and `/dev/dri` to the `ollama` service.            |
| A Mac with Apple silicon | Docker cannot use the Mac GPU. Recommend the Ollama app on the Mac instead. Then use the OpenAI-compatible server answer below.  |
| No GPU (default)         | Tell the user that a model on the CPU is slow. A word can take 10 seconds or more. Recommend a small model, or a cloud provider. |

For an NVIDIA GPU, `docker info` must show `nvidia` in its runtimes. If it does not, the host needs
the NVIDIA Container Toolkit. Give the user
<https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html>. Do
not install it without the permission of the user.

#### Ollama: model

Ask which model to use. With a GPU, the default is `llama3.1:8b`. With no GPU, the default is
`llama3.2:3b`. Write the answer to `OPENAI_COMPAT_MODEL`.

#### OpenAI-compatible server

Lector can use each server that serves `POST /v1/chat/completions`. Ask which server the user has.
Then ask for the model name and, if the server needs one, the key. Use this table for the URL:

| Server                           | `OPENAI_COMPAT_URL`                 | Key                     | Example model                  |
| -------------------------------- | ----------------------------------- | ----------------------- | ------------------------------ |
| OpenRouter                       | `https://openrouter.ai/api`         | Yes, from openrouter.ai | `google/gemini-2.5-flash-lite` |
| OpenAI                           | `https://api.openai.com`            | Yes                     | `gpt-4o-mini`                  |
| LM Studio on the host            | `http://host.docker.internal:1234`  | No                      | The model loaded in LM Studio  |
| Ollama on the host               | `http://host.docker.internal:11434` | No                      | `llama3.1:8b`                  |
| vLLM on the host                 | `http://host.docker.internal:8000`  | Optional                | The model that vLLM serves     |
| llama.cpp server on the host     | `http://host.docker.internal:8080`  | No                      | Any name                       |
| A server on a different computer | `http://<address>:<port>`           | It depends              | Ask the user                   |

Write the URL with no `/v1` at the end. Lector adds `/v1` itself. Write the model name to
`OPENAI_COMPAT_MODEL` and the key to `OPENAI_COMPAT_API_KEY`.

To find the model names, run `curl -fsS <URL>/v1/models` from the host. For a server on the host,
use `localhost` in this command, not `host.docker.internal`. For a server with a key, add
`-H "Authorization: Bearer <key>"`, and do not show the key in your output.

A server on the host must accept connections from Docker. LM Studio listens only on `localhost` by
default. Tell the user to turn on "Serve on Local Network" in LM Studio. For Ollama on Linux, set
`OLLAMA_HOST=0.0.0.0` in its service.

If the server is on the host and the host runs Linux, add an `extra_hosts` key to the `lector`
service in `docker-compose.yml`. Put it at the same indent as `environment:`:

```yaml
extra_hosts:
  - host.docker.internal:host-gateway
```

Docker Desktop on macOS and Windows does not need this key.

A small local model gives weaker translations than a cloud model. A model with about 8B parameters
needs 5 GB to 6 GB of memory.

### 2.8 Languages

If the computer has no internet after the install, skip this question. The `full` image holds every
dictionary.

Ask: "Which languages will you study?" The list is at <https://lector.dev/docs/languages/>.

- The default is to leave `DICT_LANGS` empty. Lector then downloads a dictionary when the user adds
  the language in the app.
- To download dictionaries at the first start, write the codes to `DICT_LANGS`, for example
  `DICT_LANGS=es,fr`.

### 2.9 Speech

Ask: "Do you want text-to-speech?"

| Answer                             | Settings                                                            |
| ---------------------------------- | ------------------------------------------------------------------- |
| The voice of the browser (default) | No change                                                           |
| Google Cloud text-to-speech        | `GOOGLE_CLOUD_API_KEY`                                              |
| A speech server that runs now      | `TTS_URL`, and `TTS_MODEL` and `TTS_VOICE` if the server needs them |

The speech server must accept `POST /v1/audio/speech`. Speaches and Kokoro-FastAPI are examples.

## Step 3. Write the files

1. Create the folder from 2.1. Go into it.
2. Download the Compose file:

   ```bash
   curl -fsSLO https://raw.githubusercontent.com/heuwels/lector/master/deploy/docker-compose.yml
   ```

3. Download the example settings:

   ```bash
   curl -fsSL -o .env https://raw.githubusercontent.com/heuwels/lector/master/deploy/.env.example
   ```

4. Run `chmod 600 .env`.
5. Write each answer from step 2 into `.env`. If the key is in the file, change its line. If not, add a line.
6. If 2.3, 2.4, or 2.7 needs a change to `docker-compose.yml`, make the change now.
7. Run `docker compose config --quiet`. If it gives an error, correct the file.

Each key in `.env` goes into the container. Do not add a key that the user did not choose.

## Step 4. Start Lector

1. Run `docker compose pull`.
2. Run `docker compose up -d`.
3. If the user chose Ollama in Docker, pull the model:

   ```bash
   docker compose exec ollama ollama pull llama3.1:8b
   ```

   Use the model name from 2.7.

The first start can take one minute. The health check starts after 40 seconds.

## Step 5. Check the install

1. Run `docker compose ps`. The `lector` service must show `healthy`.
2. Run `curl -fsS http://localhost:3457/health`. The output must contain `"ok":true`.
3. Run `curl -fsS http://localhost:<WEB_PORT>/__env.js`. The output must contain the `API_URL` from
   2.2.
4. If the user chose other devices in 2.2, ask the user to open `http://<host>:<WEB_PORT>` on one
   of those devices.

If a check fails, run `docker compose logs --tail 100 lector`. Correct the cause. Then run
`docker compose up -d` again.

If the log shows `EACCES: permission denied` for a path in `/app/data`, Lector cannot write the
data folder. This occurs on Linux with an older image. To correct it, do these steps:

1. In the folder from 2.1, run `sudo chown -R 1001:1001 data`. If `.env` sets `DATA_PATH`, use
   that folder.
2. Run `docker compose restart lector`.
3. Do the checks again.

## Step 6. Tell the user

Give the user this information:

- The address to open in the browser.
- The folder that holds the files, and the `data` folder that holds the database.
- The update commands: `docker compose pull`, then `docker compose up -d`.
- The backup guide: <https://lector.dev/docs/backups/>.
- For Anki: the Lector Sync add-on, code `1098736891`, at
  <https://ankiweb.net/shared/info/1098736891>. The setup is at <https://lector.dev/docs/anki/>.
- Each setting that you changed. Give the names of keys, but not their values.
