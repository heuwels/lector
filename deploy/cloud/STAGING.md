# Staging and production promotion

Lector uses trunk-based deployment. A `pull request` must pass every required
CI check. The docker-amd64 job builds the amd64 image. The e2e-docker shards
test that image. The docker-arm64 job builds the arm64 image. Each image has a tag that names
its git tree.

When you merge the `pull request` to master, the publish workflow does not
build those images again. The workflow applies the tag `sha-<commit>` to
the images. Staging receives that tag. Production waits for approval in
the GitHub `production` Environment. Production then receives the same
image.

```text
pull request
  → required CI
  → docker-amd64 pushes tree-<tree>-amd64
  → docker-arm64 pushes tree-<tree>-arm64
merge to master
  → retag those images as sha-<commit>
  → deploy and health-check staging.lector.dev
  → manual GitHub production approval
  → promote the same image to app.lector.dev
```

Both deployment jobs roll back to the previous image when the new container fails
its `/health` check.

## One-time GitHub setup

Repository Settings → Environments:

- `staging`: no required reviewer; deployment branches limited to protected branches.
- `production`: Luke is a required reviewer, self-review is allowed, deployment
  branches limited to protected branches.

The environments are also the OIDC trust boundary. AWS roles accept only
`repo:heuwels/lector:environment:staging` or `:production`; a normal branch/PR job
cannot assume either role.

## One-time AWS/CDK setup

Deploy the compute-free identity stack first, then staging. Do not deploy
`LectorCloudCanary` as part of this setup: any UserData change may replace the live
production instance.

```bash
cd deploy/cloud/cdk
bun install --frozen-lockfile
bunx cdk diff LectorCanaryCi
bunx cdk deploy LectorCanaryCi
bunx cdk diff LectorCloudStaging
bunx cdk deploy LectorCloudStaging
```

`LectorCloudStaging` defaults to `t4g.micro`, uses a disposable 20 GB data volume,
has no Litestream/backup service, and reads only `/lector/staging/*` parameters.

## Staging parameters

Create a dedicated Cloudflare tunnel and Paddle sandbox resources. Never reuse live
Paddle credentials, prices, webhook secrets, or account data.

Required:

| Parameter                               | Type         | Purpose                                                                           |
| --------------------------------------- | ------------ | --------------------------------------------------------------------------------- |
| `/lector/staging/tunnel-token`          | SecureString | staging Cloudflare tunnel                                                         |
| `/lector/staging/better-auth-secret`    | SecureString | staging-only session secret                                                       |
| `/lector/staging/lector-billing`        | String       | `paddle`                                                                          |
| `/lector/staging/paddle-env`            | String       | `sandbox`                                                                         |
| `/lector/staging/paddle-api-key`        | SecureString | Paddle sandbox key; required scopes are listed in `README.md`                     |
| `/lector/staging/paddle-webhook-secret` | SecureString | sandbox notification destination secret                                           |
| `/lector/staging/checkout-url`          | String       | approved sandbox checkout page, recommended `https://sandbox.lector.dev/checkout` |
| `/lector/staging/paddle-price-monthly`  | String       | sandbox Cloud monthly price ID                                                    |
| `/lector/staging/paddle-price-annual`   | String       | sandbox Cloud annual price ID                                                     |

Optional staging-only values follow the production suffixes in `README.md`, including
Plus prices, Resend, Turnstile, LLM/TTS keys, exempt accounts, and Sentry. The stack
sets `SENTRY_ENVIRONMENT=staging`; production sets `production`.

Analytics uses two more parameters. `analytics-forwarding-url` is the Umami origin with no path. `analytics-website-id` is the website UUID. Give staging a different UUID from production.

Two parameters open the language preview gates. `preview-gloss-languages` lists the languages for meanings beside English, for example `es`. `preview-languages` lists the hidden packs that the pickers offer, for example `en`. Use commas and no spaces. Set them on staging first. Leave them unset on production until a pair is ready.

```bash
aws ssm put-parameter --name /lector/staging/preview-gloss-languages --type String --value es --overwrite
aws ssm put-parameter --name /lector/staging/preview-languages --type String --value en --overwrite
```

The next deploy adds both mappings to `refresh-env.sh` on the instance. To apply a new value with no deploy, run `/srv/lector/update.sh` on the instance.

To enable audio transcription (podcast import, #185), set `transcribe-worker=1`,
`asr-url=https://openrouter.ai/api`, `asr-model=openai/whisper-large-v3`,
`asr-max-bytes=26214400` (OpenRouter's multipart cap), and `asr-api-key`
(SecureString — for OpenRouter, the same value as `openrouter-api-key`; the
seam stays separate so a dedicated ASR vendor is a param flip). Groq direct
(`asr-url=https://api.groq.com/openai`, bare `whisper-large-v3`) returns
noticeably finer segment timestamps — better shadowing granularity — if a Groq
key is available. Hosted boxes always use an external ASR endpoint — never run
Whisper on the instance (it would pin the burstable CPUs the app shares).

To exercise Free in staging, add `/lector/staging/free-tier-enabled` as exact
lowercase `true` only after both Turnstile parameters, the Google TTS key for
the paid managed-voice upsell, the OpenRouter key,
`llm-provider=openai`, `openai-compat-url=https://openrouter.ai/api`, and all
three `openai-compat-{word-gloss,simple-phrase,simple-context}-model` parameters
are present and pinned to `google/gemini-2.5-flash-lite`. A deployed staging
image uses the same production boot checks as production; only isolated
automated tests run with `NODE_ENV=test`.
Because the cloud compose enables `CLASSIFY_WORKER=1`, also set
`classify-llm-url=https://openrouter.ai/api` and
`classify-llm-model=google/gemini-2.5-flash-lite`; the refresh script reuses the
deployment-scoped OpenRouter key for this separately pinned provider.
Staging also requires its own valid `byok-encryption-key`; never reuse the
production key.

## Cloudflare and Paddle

1. Route `staging.lector.dev` through its staging tunnel to the compose services:
   `/api/*` and `/health` → `lector:3457`; everything else → `lector:3000`.
2. Keep Cloudflare Access on the whole staging hostname for UAT users.
3. Add a more-specific Access bypass for `/api/billing/webhook`; Paddle authenticates
   that endpoint with its signature.
4. In Paddle sandbox, create separate products/prices, API key, notification
   destination, and checkout-domain approval.
5. The checkout surface must initialize Paddle.js in sandbox mode and return to
   `https://staging.lector.dev/subscribe`. This is a `lector-site` deployment concern;
   do not point staging transactions at the live checkout initializer.

## UAT and promotion

After an automatic staging deploy, test at minimum:

- signup, verification, login, reset, TOTP and session revocation;
- empty/new account isolation and starter content;
- sandbox annual-first/monthly checkout and webhook activation;
- hosted portal access for invoices, payment method and cancellation;
- preview + confirm upgrade/downgrade and monthly/annual changes, verifying
  the signed webhook—not the API response—changes entitlements;
- cancel, past-due, renew and webhook replay;
- entitlement limits and soft upsells;
- data export/import and admin support actions;
- Sentry events carry `environment=staging`;
- the About panel shows the commit SHA that waits for promotion.

Open the workflow run and approve the pending `production` job only after UAT. Reject
or leave it pending when staging is not acceptable; a later green master build will
produce a new staging candidate.

## Emergency operations

- On the first production promotion, `deploy-cloud.sh` resolves the currently
  running legacy `latest` image to its immutable registry digest before pulling.
  If it cannot establish that rollback anchor, it refuses to deploy.
- A failed deployment automatically restores the prior image tag.
- To redeploy the current candidate, rerun the failed GitHub job; it remains pinned to
  the workflow run's `head_sha`.
- To roll production back deliberately, use the last known-good immutable SHA with
  the same `deploy-cloud.sh` wrapper over SSM—never retag `latest`.
- Staging data is disposable. Production data remains retained and backed up as
  documented in `README.md`.
