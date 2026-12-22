# Lector cloud production — `app.lector.dev`

For the trunk-based staging → human approval → production promotion pipeline, see
[`STAGING.md`](./STAGING.md). Production is still named `canary` in AWS stack/tag
identifiers for compatibility with the live infrastructure.

The first **cloud-mode** deployment (#242): the published image running with
`LECTOR_MODE=cloud` + `LECTOR_CLOUD_GATE=external`, fronted by **Cloudflare
Access**. Single-user until #217/#218 land — the point is to have the cloud
shape running in production (one codebase, one image, mode-flagged) before
accounts exist.

```
browser ── https://app.lector.dev ──▶ Cloudflare edge (Access policy)
                                          │ tunnel (outbound-only)
                                          ▼
EC2, zero inbound, SSM shell ──── cloudflared ──▶ lector container
                                     /api/* and /health  → :3457 (Hono API)
                                     everything else     → :3000 (Next UI)
EBS gp3 data volume (survives the instance) → /app/data (SQLite, WAL)
```

Design notes:

- **Zero ingress.** No ports are published on the host and the security group
  allows no inbound; `cloudflared` dials out. Shell access is SSM Session
  Manager (no SSH keys). The app is reachable _only_ through Cloudflare, so the
  Access policy is the sole front door — which is exactly what
  `LECTOR_CLOUD_GATE=external` asserts.
- **One hostname, path-split.** The browser calls the Hono API directly
  (no Next proxy, #188). Routing `/api/*` and `/health` to `:3457` on the same
  hostname makes UI↔API **same-origin** — no CORS, and the Access cookie just
  works.
- **A VM, not Fargate/EFS.** SQLite runs in WAL mode (`api/src/db.ts`), which
  needs shared memory that network filesystems can't provide safely. Local EBS
  is the sound home for it, and matches the plan-010 tenancy economics
  (shared SQLite on a VM, continuously replicated to S3 by Litestream — #270).

## Prerequisites

- AWS account + credentials, region bootstrapped for CDK (`bunx cdk bootstrap`,
  first time only). Default region: `us-east-1` (override with
  `CDK_DEFAULT_REGION`).
- `bun` (the CDK app runs through it).
- Cloudflare account with the `lector.dev` zone and Zero Trust enabled.
- Image access: `ghcr.io/heuwels/lector` is currently **private** → either flip
  the package to public (GitHub → package settings; the README already assumes
  public pulls) or create a fine-grained PAT with `read:packages` for step 2.

## Deploy

1. **Create the tunnel** (Cloudflare → Zero Trust → Networks → Tunnels →
   Create a tunnel → _Cloudflared_, remotely managed). Name it `lector-canary`
   and copy the token (`eyJ…`).

2. **Put the parameters.** SSM Parameter Store is the single source of truth
   for every secret and LLM setting; the box re-reads all of them on every
   `update.sh` (see _Rotate a secret_ below). Only `tunnel-token` is required:

   | Parameter (`/lector/canary/…`)       | Type         | Becomes                                                                                                                                                                                                                                                   |
   | ------------------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `tunnel-token` **(required)**        | SecureString | cloudflared `TUNNEL_TOKEN`                                                                                                                                                                                                                                |
   | `claude-oauth-token`                 | SecureString | `CLAUDE_OAUTH_TOKEN` (plan credits — preferred over API key)                                                                                                                                                                                              |
   | `anthropic-api-key`                  | SecureString | `ANTHROPIC_API_KEY`                                                                                                                                                                                                                                       |
   | `openrouter-api-key`                 | SecureString | `OPENAI_COMPAT_API_KEY`                                                                                                                                                                                                                                   |
   | `byok-encryption-key`                | SecureString | `BYOK_ENCRYPTION_KEY` — base64-encoded 32-byte AES key used only for per-user provider credentials. Generate independently per deployment; losing or rotating it without re-encrypting stored rows makes existing BYOK keys unreadable.                   |
   | `google-api-key`                     | SecureString | `GOOGLE_CLOUD_API_KEY` (TTS)                                                                                                                                                                                                                              |
   | `llm-provider`                       | String       | `LLM_PROVIDER` (`anthropic` default, or `openai`)                                                                                                                                                                                                         |
   | `openai-compat-url`                  | String       | `OPENAI_COMPAT_URL`                                                                                                                                                                                                                                       |
   | `openai-compat-model`                | String       | `OPENAI_COMPAT_MODEL`                                                                                                                                                                                                                                     |
   | `openai-compat-word-gloss-model`     | String       | `OPENAI_COMPAT_WORD_GLOSS_MODEL` — production Free requires `google/gemini-2.5-flash-lite`                                                                                                                                                                |
   | `openai-compat-simple-phrase-model`  | String       | `OPENAI_COMPAT_SIMPLE_PHRASE_MODEL` — production Free requires `google/gemini-2.5-flash-lite`                                                                                                                                                             |
   | `openai-compat-simple-context-model` | String       | `OPENAI_COMPAT_SIMPLE_CONTEXT_MODEL` — production Free requires `google/gemini-2.5-flash-lite`                                                                                                                                                            |
   | `openai-compat-simplify-model`       | String       | `OPENAI_COMPAT_SIMPLIFY_MODEL` — optional, for `Simplify` only. If it is absent, `Simplify` uses `openai-compat-model`.                                                                                                                                   |
   | `classify-llm-url`                   | String       | `CLASSIFY_LLM_URL` — dedicated classifier endpoint required when production Free runs `CLASSIFY_WORKER=1`                                                                                                                                                 |
   | `classify-llm-model`                 | String       | `CLASSIFY_LLM_MODEL` — dedicated classifier model required when production Free runs `CLASSIFY_WORKER=1`; the deployment-scoped `openrouter-api-key` is reused as `CLASSIFY_LLM_API_KEY`                                                                  |
   | `resend-api-key`                     | SecureString | `RESEND_API_KEY` (account verification/reset emails, #218 — the sending domain must be verified at resend.com/domains or sends 403)                                                                                                                       |
   | `better-auth-secret`                 | SecureString | `BETTER_AUTH_SECRET` (session signing, #218 — **required**: cloud proper refuses to boot without it. Generate: `openssl rand -base64 32`)                                                                                                                 |
   | `turnstile-site-key`                 | String       | `TURNSTILE_SITE_KEY` (Cloudflare Turnstile widget on the auth forms, #218 — public key, rides `window.__ENV__`)                                                                                                                                           |
   | `turnstile-secret`                   | SecureString | `TURNSTILE_SECRET_KEY` (server-side captcha verification; set both or neither)                                                                                                                                                                            |
   | `oidc-issuer`                        | String       | `OIDC_ISSUER` (BYO OIDC, #218 — issuer origin or pasted discovery URL; needs all three `oidc-*` credentials)                                                                                                                                              |
   | `oidc-client-id`                     | String       | `OIDC_CLIENT_ID`                                                                                                                                                                                                                                          |
   | `oidc-client-secret`                 | SecureString | `OIDC_CLIENT_SECRET` (redirect URI to allowlist on the IdP: `https://app.lector.dev/api/auth/callback/oidc`)                                                                                                                                       |
   | `oidc-provider-name`                 | String       | `OIDC_PROVIDER_NAME` (optional login-button label, default "SSO" — rides `window.__ENV__`)                                                                                                                                                                |
   | `lector-billing`                     | String       | `LECTOR_BILLING` (#224 — `paddle` arms the subscription gate; unset = billing off. Requires `paddle-webhook-secret` and `paddle-api-key`, or the container refuses to boot)                                                                               |
   | `free-tier-enabled`                  | String       | `LECTOR_FREE_TIER` — strict `true` enables derived Free access; unset/`false` preserves paid-only access. Requires Paddle billing, cloud proper, and both Turnstile keys in production. Free uses managed Gemini translation quotas and browser TTS only. |
   | `free-tier-cutoff`                   | String       | `LECTOR_FREE_TIER_CUTOFF` — an ISO 8601 instant with a zone, for example `2026-12-01T00:00:00Z`. An account created before it keeps Free. A later account needs a subscription. Requires `free-tier-enabled` set to `true`. |
   | `paddle-webhook-secret`              | SecureString | `PADDLE_WEBHOOK_SECRET` (the notification destination's secret key, Paddle → Developer tools → Notifications)                                                                                                                                             |
   | `paddle-api-key`                     | SecureString | `PADDLE_API_KEY` (server billing key; required API scopes are listed below)                                                                                                                                                                               |
   | `checkout-url`                       | String       | `CHECKOUT_URL` (the approved-domain checkout page the app redirects to, e.g. `https://lector.dev/checkout`; unset → the subscribe screen shows its "checkout unavailable" fallback)                                                                       |
   | `paddle-price-monthly`               | String       | `PADDLE_PRICE_MONTHLY` (`pri_…` — Cloud monthly; a plan card renders for each configured price)                                                                                                                                                           |
   | `paddle-price-annual`                | String       | `PADDLE_PRICE_ANNUAL` (`pri_…` — Cloud annual)                                                                                                                                                                                                            |
   | `paddle-price-plus-monthly`          | String       | `PADDLE_PRICE_PLUS_MONTHLY` (`pri_…` — Plus monthly)                                                                                                                                                                                                      |
   | `paddle-price-plus-annual`           | String       | `PADDLE_PRICE_PLUS_ANNUAL` (`pri_…` — Plus annual)                                                                                                                                                                                                        |
   | `paddle-price-monthly-trial`         | String       | `PADDLE_PRICE_MONTHLY_TRIAL` (`pri_…` — Cloud monthly with a paid `trial_period`. The first subscription of an account uses it. Requires `paddle-price-monthly`) |
   | `paddle-price-plus-monthly-trial`    | String       | `PADDLE_PRICE_PLUS_MONTHLY_TRIAL` (`pri_…` — Plus monthly with a paid `trial_period`. Requires `paddle-price-plus-monthly`) |
   | `trial-offer`                        | String       | `LECTOR_TRIAL_OFFER` — set `false` to stop the $1 first month. Do not remove a trial price id to stop it |
   | `paddle-discount-codes`              | String       | `PADDLE_DISCOUNT_CODES` (#516 — JSON map from a campaign code word to a Paddle discount id, e.g. `{"PRODUCTHUNT":"dsc_01k…"}`; unset = coupons off. Create the discount in Paddle first, then add its id here)                                            |
   | `billing-exempt-emails`              | String       | `BILLING_EXEMPT_EMAILS` (comma-separated accounts the gate never locks — operator + test accounts)                                                                                                                                                        |
   | `admin-emails`                       | String       | `LECTOR_ADMIN_EMAILS` (#221 — comma-separated accounts with admin-dashboard access; no spaces; unset = no admins)                                                                                                                                         |
   | `sentry-dsn`                         | String       | `SENTRY_DSN` — full-stack error tracking + tracing (API + browser, injected into `window.__ENV__`); public DSN; unset = off. Points at Sentry.io, self-hosted Sentry, or GlitchTip                                                                        |
   | `sentry-traces-sample-rate`          | String       | `SENTRY_TRACES_SAMPLE_RATE` (0–1, server/API only; `0` = errors only, no traces; default full sampling)                                                                                                                                                   |
   | `analytics-forwarding-url`           | String       | `ANALYTICS_FORWARDING_URL`. Umami origin with no path. Leave it empty to keep analytics off. The value stays on the server.                                                                                                                             |
   | `analytics-website-id`               | String       | `ANALYTICS_WEBSITE_ID`. Umami website UUID for this deployment. The hostname is not a website id. Give staging its own UUID.                                                                                                                            |
   | `preview-languages`                  | String       | `LECTOR_PREVIEW_LANGUAGES`. Preview. Hidden packs that the pickers offer, for example `en`. Use no spaces. Unset offers no hidden pack.                                                                                                                 |
   | `ghcr-token`                         | SecureString | image-pull login (only if the package goes private again)                                                                                                                                                                                                 |

   The Paddle server key must grant `transaction.write`, `customer.read`,
   `customer_portal_session.write`, `subscription.read`, and
   `subscription.write`. Customer + subscription read access powers the
   admin dashboard's on-demand billing-mirror resync. The public checkout
   token remains in lector-site.

   **Running a coupon campaign (#516).** Create the discount in Paddle →
   Catalog → Discounts first, then map a code word to its `dsc_…` id in
   `paddle-discount-codes` and redeploy. Paddle owns the discount itself —
   percentage, duration, expiry, usage limit — so a campaign change is a Paddle
   change, and only the lookup lives here. The app resolves the code word
   server-side and passes `discount_id` when it creates the transaction, so a
   `dsc_…` id never reaches the browser and no code can leak to a coupon site.
   Set `enabled_for_checkout: false` on the Paddle discount unless you also
   want it redeemable by anyone who types it into a Paddle overlay elsewhere.
   A malformed map does not stop the container: it logs a `[billing]` warning
   per bad entry and serves the deployment with coupons off.

   ```bash
   aws ssm put-parameter --name /lector/canary/tunnel-token \
     --type SecureString --value 'eyJ…'
   # LLM via your Claude plan credits (canary-friendly, $0 marginal).
   # NOTE: `claude setup-token` prints prose AROUND the token — do NOT command-
   # substitute its output. Run it, copy the bare sk-ant-oat01-… string, paste:
   aws ssm put-parameter --name /lector/canary/claude-oauth-token \
     --type SecureString --value 'sk-ant-oat01-…'
   # …or LLM via OpenRouter (one key, any model):
   aws ssm put-parameter --name /lector/canary/openrouter-api-key \
     --type SecureString --value 'sk-or-…'
   aws ssm put-parameter --name /lector/canary/llm-provider \
     --type String --value 'openai'
   aws ssm put-parameter --name /lector/canary/openai-compat-url \
     --type String --value 'https://openrouter.ai/api'
   aws ssm put-parameter --name /lector/canary/openai-compat-model \
     --type String --value 'google/gemini-2.5-flash-lite'
   aws ssm put-parameter --name /lector/canary/openai-compat-word-gloss-model \
     --type String --value 'google/gemini-2.5-flash-lite'
   aws ssm put-parameter --name /lector/canary/openai-compat-simple-phrase-model \
     --type String --value 'google/gemini-2.5-flash-lite'
   aws ssm put-parameter --name /lector/canary/openai-compat-simple-context-model \
     --type String --value 'google/gemini-2.5-flash-lite'
   # Optional: a stronger model for `Simplify` only.
   aws ssm put-parameter --name /lector/canary/openai-compat-simplify-model \
     --type String --value 'google/gemini-3.8-flash'
   aws ssm put-parameter --name /lector/canary/classify-llm-url \
     --type String --value 'https://openrouter.ai/api'
   aws ssm put-parameter --name /lector/canary/classify-llm-model \
     --type String --value 'google/gemini-2.5-flash-lite'
   # Per-user BYOK credential encryption (generate once per deployment and
   # keep it in SSM; never reuse the same key between staging and production):
   openssl rand -base64 32 | tr -d '\n' | aws ssm put-parameter \
     --name /lector/canary/byok-encryption-key --type SecureString \
     --value file:///dev/stdin
   # Managed TTS for paid plans only; Free always falls back to browser speech:
   aws ssm put-parameter --name /lector/canary/google-api-key \
     --type SecureString --value '…'
   # Error tracking + tracing — Sentry.io, self-hosted Sentry, or GlitchTip:
   aws ssm put-parameter --name /lector/canary/sentry-dsn \
     --type String --value 'https://<key>@o<org>.ingest.<region>.sentry.io/<project>'
   ```

   `openai-compat-model` remains the base for rich translation/chat work. The
   three task-specific parameters pin the bounded managed Free paths to Gemini
   2.5 Flash-Lite; BYOK always uses the user's selected model instead.
   `openai-compat-simplify-model` changes the model for `Simplify` only. Use
   `--overwrite` when changing an existing value.

3. **Deploy the stack:**

   ```bash
   cd deploy/cloud/cdk
   bun install
   bunx cdk deploy --all    # ~3 min; outputs the instance id + SSM shell hint,
                            # plus LectorCanaryCi's GitHub deploy role ARN
                            # (the OIDC role docker.yml uses to auto-deploy)
   ```

4. **Route the hostname** (Cloudflare → the tunnel → _Public Hostname_) — two
   rules, API rule first (first match wins):

   | #   | Hostname         | Path              | Service              |
   | --- | ---------------- | ----------------- | -------------------- |
   | 1   | `app.lector.dev` | `^/(api\|health)` | `http://lector:3457` |
   | 2   | `app.lector.dev` | _(empty)_         | `http://lector:3000` |

   The path field is a regex. Use the **service names** (`lector`), never
   `localhost` — cloudflared runs in its own container, so its `localhost` is
   itself; `lector` resolves on the instance's compose network.

5. **Gate it with Access** (Zero Trust → Access → Applications → self-hosted):
   application domain `app.lector.dev` (the whole hostname — `/api` and
   `/health` included), allow-policy on your email(s). **The canary must never
   run un-gated**: the app delegates all auth to this policy.

6. **Smoke-check:** open `https://app.lector.dev` → Access login → the app.
   Then `https://app.lector.dev/health` → `{"ok":true,"mode":"cloud"}`.

## Operate

- **Promote an immutable image:** automatic to staging after a successful master CI
  run, then manual approval through the GitHub `production` Environment. Production
  receives the exact `sha-<commit>` image tested in staging—never a rebuilt or moving
  tag. `LectorCanaryCi` supplies environment-scoped OIDC roles; the SSM wrapper is
  [`deploy-cloud.sh`](./deploy-cloud.sh) and rolls back on failed health. See
  [`STAGING.md`](./STAGING.md). Manual fallback:
  `aws ssm start-session --target <instance-id>` → `sudo /srv/lector/update.sh`
  (refreshes all secrets from SSM + pull + recreate; the data volume is untouched).
- **Redeploying `LectorCloudCanary`:** a boot-script (UserData) change
  **replaces the instance**, and the replacement mounts a **fresh, empty data
  volume** — the old one survives detached, but nothing re-attaches it for
  you. Run `bunx cdk diff LectorCloudCanary` first and treat an
  `Instance may be replaced` line as a data-migration step, not a routine
  deploy. `LectorCanaryCi` (IAM only) is always safe to deploy.
- **Rotate a secret / change LLM provider:** `aws ssm put-parameter --overwrite …`,
  then `update.sh`. Deleted parameters drop out of the container env entirely
  on the next refresh — nothing lingers as an empty string.
- **Adding a NEW parameter** (a mapping that isn't in the table yet) needs a
  matching `put <ENV_KEY> <param-suffix>` line in `/srv/lector/refresh-env.sh`.
  That script is baked into UserData at first boot, so a stack edit only covers
  _future_ instances — patch the live box over SSM (append the line, run
  `update.sh`); do **not** redeploy the stack for this, a UserData change
  replaces the instance.
- **Logs:** `sudo docker logs lector` / `sudo docker logs cloudflared`;
  first-boot log at `/var/log/lector-canary-init.log`.
- **Data:** SQLite lives on the dedicated EBS volume at `/srv/lector/data`.
  It survives instance replacement (`deleteOnTermination: false`).
- **Backups:** the `LectorCanaryBackup` stack (cdk/lib/backup-stack.ts) runs a
  Data Lifecycle Manager policy: an EBS snapshot of the **data volume only**
  (boot excluded) nightly at 16:00 UTC ≈ 02:00 Sydney, keeping the newest 30.
  Crash-consistent is safe here — SQLite WAL recovers a mid-write snapshot
  like a power loss. List them:
  `aws ec2 describe-snapshots --owner-ids self --filters Name=tag:backup,Values=lector-canary-nightly`.
  **Restore:** create a volume from the chosen snapshot in the instance's AZ →
  `docker compose down` → detach the live data volume, attach the restored one
  at `/dev/sdf` → `mount -a` → `docker compose up -d`. Snapshot storage for
  this DB is pennies/month (incremental).
- **Continuous replication (Litestream → S3, #270):** a `litestream` sidecar
  in the compose file replicates `/srv/lector/data/lector.db` to
  `s3://lector-canary-litestream-<account>/lector.db` every 10s (72h
  retention) — second-level RPO on top of the nightly snapshots. Credentials
  come from the **instance role via IMDSv2** (hop limit 2; no static keys);
  the bucket + its principal-tag bucket policy live in `LectorCanaryBackup`,
  which is always safe to deploy.

  **Applying to an already-running box** (the boot script only runs at first
  boot, and redeploying `LectorCloudCanary` replaces the instance — don't):
  1. `bunx cdk deploy LectorCanaryBackup` — creates the bucket + access policy.
  2. From your workstation, let containers reach IMDS (one extra hop through
     the docker bridge):
     `aws ec2 modify-instance-metadata-options --instance-id <id> --http-tokens required --http-put-response-hop-limit 2 --region us-east-1`
  3. On the box (SSM session, `sudo -i`): write `/srv/lector/litestream.yml`
     and append the `litestream` service to `/srv/lector/docker-compose.yml`
     **exactly as the boot script in `canary-stack.ts` defines them** (copy
     from there — it stays the single source of truth), then
     `/srv/lector/update.sh`.
  4. Verify: `docker logs litestream` shows an initial snapshot upload, and
     `aws s3 ls s3://lector-canary-litestream-<account>/lector.db/ --recursive | head`
     shows `generations/…` objects growing.

  **Restore drill** (run it now, and again before real users — an unrestored
  backup is a hope, not a backup):

  ```bash
  docker run --rm -v /tmp:/out -v /srv/lector/litestream.yml:/etc/litestream.yml:ro \
    litestream/litestream restore -o /out/restored.db /data/lector.db
  sqlite3 /tmp/restored.db 'PRAGMA integrity_check; SELECT COUNT(*) FROM lessons;'
  ```

  Full recovery = restore onto a fresh box's data volume, then
  `docker compose up -d`.

- **Teardown:** `bunx cdk destroy`. The data volume is retained — delete it
  manually (and the SSM parameters + tunnel + Access app) for a full cleanup.

## Billing and Free-tier rollout (Paddle, #224)

The subscription gate ships dark: with `lector-billing` unset the app behaves
exactly as before. Arming it (order matters — the gate locks every account
that isn't subscribed or exempt the moment it's on):

1. **Paddle dashboard** (once):
   - Create the subscription prices (Cloud $5/mo, $50/yr; Plus ~$12/mo,
     ~$120/yr) and note their `pri_…` ids.
   - Create a **client-side token** for the app (separate from lector-site's).
   - Approve `app.lector.dev` under Checkout → Website approval, or the
     overlay refuses to open.
   - Add a **notification destination**: URL
     `https://app.lector.dev/api/billing/webhook`, type webhook, and select
     **all `customer.*` and `subscription.*` events** (customer events carry
     the email that links a Paddle customer to an account; subscription
     events carry the state the gate enforces). Copy the destination's
     **secret key**.
2. **While Cloudflare Access still fronts the hostname**, Paddle can't reach
   the webhook: add a separate Access application for
   `app.lector.dev/api/billing/webhook` with a **Bypass** policy (the route
   authenticates by HMAC signature, not by session). Removing Access for
   public launch removes the need.
3. **Parameters** (the boot script maps them via `refresh-env.sh`; a box
   provisioned before #224 needs the new `put` lines appended first — see
   _Adding a NEW parameter_ above):
   ```bash
   aws ssm put-parameter --name /lector/canary/paddle-webhook-secret \
     --type SecureString --value 'pdl_ntfset_…'
   aws ssm put-parameter --name /lector/canary/paddle-client-token \
     --type String --value 'live_…'
   aws ssm put-parameter --name /lector/canary/paddle-price-monthly \
     --type String --value 'pri_…'      # + annual / plus variants as created
   aws ssm put-parameter --name /lector/canary/billing-exempt-emails \
     --type String --value 'you@example.com'
   # Last — this is the switch:
   aws ssm put-parameter --name /lector/canary/lector-billing \
     --type String --value 'paddle'
   ```
4. `sudo /srv/lector/update.sh`, then smoke-check: `docker logs lector` shows
   `billing: Paddle subscription gate active`, an exempt account still gets
   the app, a fresh account lands on `/subscribe`, and a test webhook from
   Paddle's dashboard (Notifications → the destination → Send test) returns
   200 in its delivery log. For a sandbox subscriber, Settings → Plan must
   create a temporary Paddle portal session and preview a plan change before
   confirmation; entitlement changes only after the signed webhook arrives.

A subscriber's account activates on the `subscription.created`/`.updated`
webhook: matched by the checkout's `custom_data.lectorUserId` (checkout
opened in-app) or by customer email (checkout on lector.dev). Dunning
(`past_due`) keeps paid access. With `free-tier-enabled` unset or `false`,
cancellation keeps the paid-only lock described above. With the flag set to
exact lowercase `true`, never-subscribed and lapsed accounts derive the Free
plan instead: their data stays intact, managed TTS is disabled (browser speech
remains available), and server-side limits govern new work. Set the flag only
after both Turnstile parameters, at least one paid `PADDLE_PRICE_*`, the
managed translation budget, and `google-api-key` for the paid managed-voice
upsell are configured; no Paddle "Free" price or subscription row is created.
The `byok-encryption-key` parameter is also mandatory for a production Free
rollout: the container validates it as a base64-encoded 32-byte key so the
advertised BYOK escape hatch cannot silently disappear.
`CLASSIFY_WORKER` remains off by default. If it is enabled, production Free
also requires a dedicated `CLASSIFY_LLM_URL` and `CLASSIFY_LLM_MODEL`; the
worker may not fall back to the managed interactive translation provider.

### Close Free to new accounts

Set `free-tier-cutoff` to close Free to new accounts. Keep `free-tier-enabled`
set to `true`.

- An account created before the cutoff keeps Free. A canceled subscription on
  such an account returns to Free.
- An account created at or after the cutoff needs a subscription. Before the
  subscription starts, the account can open only the subscribe screen, the
  data export, and sign out.
- The cutoff is an instant, not a date. Use a value with a zone, for example
  `2026-12-01T00:00:00Z`.

If you set the cutoff while Free is off, the container refuses to boot.

### The $1 first month

Paddle supports a paid trial on a price. Paddle charges the trial price at
checkout and holds the subscription in `trialing`. At the end of the trial,
Paddle renews the subscription at the base price of the same price id.

1. In Paddle, create a second monthly price for each plan. Give it the same
   base amount as the standard monthly price.
2. On each new price, set a trial period of one month with a trial price of
   $1.00.
3. Put the new price ids in `paddle-price-monthly-trial` and
   `paddle-price-plus-monthly-trial`.
4. Run `/srv/lector/update.sh` on the host.

The API then applies these rules:

- When the customer selects a monthly plan, the first subscription of an
  account uses the trial price. An annual plan has no trial.
- An account with a subscription row in any status gets the standard price.
  A customer who canceled cannot buy the $1 month again.
- The browser never sends a trial price id. The API selects it.
- A `trialing` subscription has full access to its plan. A plan change is
  available after the first full charge.
- The lifecycle worker sends the `trial-ending-renewal-notice` template once,
  in the last seven days of the trial. Publish that template with
  `node emails/publish.mjs trial-ending-renewal-notice` before you set the
  price ids.

To stop the $1 first month, set `trial-offer` to `false`. Do not remove a trial
price id. Paddle keeps a subscription on its trial price id after the trial, so
the API needs that id to find the plan of the subscriber. If you remove the id,
a Cloud Plus subscriber gets the Cloud limits.

The renewal notice goes only to a subscription on a trial price id. The worker
does not send it when the customer has a scheduled cancel or a scheduled pause.
In that case the settings panel shows the date on which access ends.

Paddle sets a minimum charge for each currency. Read the minimum values from
`GET /currencies` before you add a price override in another currency.

A campaign code from `paddle-discount-codes` does not reduce the trial price.
Paddle applies the discount to the first charge after the trial.

Annual checkout is the primary action when both billing cycles are configured
(ten months' price for twelve months); monthly remains an explicit alternative.
For an account that can get the $1 first month, monthly is the primary action.
Active subscribers can preview an allowlisted Cloud/Plus or monthly/annual swap
in Settings. Paddle calculates tax and proration, the API re-reads the
subscription before applying, and `on_payment_failure=prevent_change` leaves the
old plan intact if collection fails. Paddle's hosted customer portal owns
payment methods, invoices, and cancellation. Portal URLs are temporary and are
never cached; customer/subscription IDs come only from the signed webhook
mirror, never from browser input.

Free also carries pragmatic fair-use storage ceilings so one account cannot
fill the host disk and every cap-compliant takeout stays restoreable through the
90 MiB (94,371,840-byte) import envelope: 50 groups, 10,000 vocabulary rows,
25,000 word states, 25,000 practice sentences, and 1,000 accepted dictionary
entries. The practice ceiling holds roughly two to three complete bundled
language banks; a learner can delete an old bank before seeding another while
their vocabulary remains portable. Exported text is bounded to 17.5 MiB in
aggregate (5 MiB lessons, 1.5 MiB vocabulary, 0.5 MiB word keys, 8 MiB practice,
2 MiB accepted glosses, 0.5 MiB journals).

That envelope is proven from serialized JSON, not raw text alone: the current
worst-case model is 93,009,446 bytes and counts 2x JSON escaping, field names,
row separators, control-free 128-byte primary/foreign IDs, every dictionary
sense/related-form child, settings, timestamps, domains, and numeric metadata.
It leaves 1,362,394 bytes of headroom below 90 MiB and stays below Cloudflare's
100 MB proxied-request ceiling. Restore uploads are authenticated and admitted
one process-wide at a time before buffering. Empty-row escape hatches are also
bounded: 5,000 journal entries, 5,000 daily-activity rows, 20 personal API
tokens, and 2,000 durable Anki queue rows (4 MiB of queue overrides). Cloud,
Plus, and self-host keep their existing behavior. Free BYOK lifts AI funding
limits only; it never lifts these product/storage safeguards.
`LECTOR_PLAN_LIMITS.free` may lower `max*` fair-use values but cannot raise them
above the proven defaults; all other Free tuning must remain finite, while rich
managed AI and managed TTS remain fixed at zero.

## Caveats

- **Cloud proper since 2026-07-08** (#218): built-in Better Auth accounts are
  the app-level gate — real signup/login, per-user isolation, Turnstile on the
  auth forms. `LECTOR_CLOUD_GATE=external` is gone from the compose env;
  `BETTER_AUTH_SECRET` is **required** (the container refuses to boot without
  it) and `BETTER_AUTH_URL` must be the public origin. Cloudflare Access may
  stay in front as an outer gate during the soak — the app no longer depends
  on it for auth, so removing the Access app is safe when ready for public
  signup.
- **Pre-flip data** (everything created under the external gate) belongs to
  the implicit `local` tenant: invisible to session users, retained in the DB
  and in every Litestream/EBS backup.
- **Cost:** ~US$12–15/mo (t4g.small + 36 GB gp3 + public IPv4). Downsize with
  `bunx cdk deploy -c instanceType=t4g.micro` if the canary is idle-mostly.
