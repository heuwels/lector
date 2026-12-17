import { CfnOutput, Stack, StackProps, Tags } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

/**
 * Lector cloud canary (heuwels/lector#242): a single zero-ingress EC2 box
 * running the published multi-arch image in cloud mode behind Cloudflare
 * Access.
 *
 *   browser ── https://app.lector.dev ──▶ Cloudflare edge (Access policy)
 *                                            │ tunnel (outbound-only)
 *                                            ▼
 *   EC2 (no inbound SG rules, SSM for shell) ── cloudflared ──▶ lector
 *                                                  /api/*, /health → :3457
 *                                                  everything else → :3000
 *   EBS gp3 data volume (survives instance replacement) → /app/data (SQLite)
 *
 * Why a VM and not Fargate/EFS: the app keeps SQLite in WAL mode
 * (api/src/db.ts `PRAGMA journal_mode = WAL`), and WAL requires shared memory
 * that network filesystems (EFS/NFS) can't provide safely — local block
 * storage is the only sound home for it. This also matches the plan-010
 * tenancy decision (shared SQLite on a VM; Litestream→R2 later, #217).
 *
 * Continuous deploy: every master merge publishes :latest (docker.yml), whose
 * deploy-canary job runs /srv/lector/update.sh on the box via SSM. The IAM
 * side of that (GitHub OIDC provider + deploy role) lives in its own stack —
 * see ci-stack.ts — so rolling CI credentials never risks touching this
 * instance (a UserData change here REPLACES the box and its fresh data
 * volume starts empty; deploy this stack deliberately, never as a side
 * effect).
 *
 * Secrets are NOT in this stack. SSM Parameter Store is the single source of
 * truth; the box fetches everything via /srv/lector/refresh-env.sh — run at
 * first boot and by every /srv/lector/update.sh — so rotating a secret or
 * flipping LLM provider is `aws ssm put-parameter` + update.sh, no redeploy.
 * Parameters (see ../README.md for the full table):
 *   /lector/canary/tunnel-token        SecureString  required — Cloudflare Tunnel token
 *   /lector/canary/claude-oauth-token  SecureString  optional — CLAUDE_OAUTH_TOKEN (plan credits)
 *   /lector/canary/anthropic-api-key   SecureString  optional — ANTHROPIC_API_KEY
 *   /lector/canary/openrouter-api-key  SecureString  optional — OPENAI_COMPAT_API_KEY
 *   /lector/canary/byok-encryption-key SecureString  required for BYOK — base64-encoded 32-byte AES key
 *   /lector/canary/google-api-key      SecureString  optional — GOOGLE_CLOUD_API_KEY (TTS)
 *   /lector/canary/llm-provider        String        optional — LLM_PROVIDER (default anthropic)
 *   /lector/canary/openai-compat-url   String        optional — e.g. https://openrouter.ai/api
 *   /lector/canary/openai-compat-model String        optional — e.g. google/gemini-flash-lite
 *   /lector/canary/openai-compat-word-gloss-model String optional — managed gloss model (Free requires google/gemini-2.5-flash-lite)
 *   /lector/canary/openai-compat-simple-phrase-model String optional — managed simple phrase model (same Free pin)
 *   /lector/canary/openai-compat-simple-context-model String optional — managed simple context model (same Free pin)
 *   /lector/canary/classify-llm-url    String        optional — dedicated classifier endpoint (Free + CLASSIFY_WORKER requires it)
 *   /lector/canary/classify-llm-model  String        optional — dedicated classifier model (Free + CLASSIFY_WORKER requires it)
 *   /lector/canary/resend-api-key      SecureString  optional — RESEND_API_KEY (account emails, #218)
 *   /lector/canary/better-auth-secret  SecureString  optional — BETTER_AUTH_SECRET (session signing, #218; required to flip off the external gate)
 *   /lector/canary/turnstile-site-key  String        optional — TURNSTILE_SITE_KEY (bot protection on auth forms, #218)
 *   /lector/canary/turnstile-secret    SecureString  optional — TURNSTILE_SECRET_KEY (server-side captcha verification, #218)
 *   /lector/canary/oidc-issuer         String        optional — OIDC_ISSUER (BYO OIDC, #218; needs all three oidc-* credentials)
 *   /lector/canary/oidc-client-id      String        optional — OIDC_CLIENT_ID
 *   /lector/canary/oidc-client-secret  SecureString  optional — OIDC_CLIENT_SECRET
 *   /lector/canary/oidc-provider-name  String        optional — OIDC_PROVIDER_NAME (login-button label)
 *   /lector/canary/lector-billing      String        optional — LECTOR_BILLING ("paddle" arms the subscription gate, #224)
 *   /lector/canary/free-tier-enabled   String        optional — LECTOR_FREE_TIER (strict "true" enables derived Free access)
 *   /lector/canary/free-tier-cutoff    String        optional — LECTOR_FREE_TIER_CUTOFF (ISO instant; accounts created before it keep Free)
 *   /lector/canary/paddle-webhook-secret SecureString optional — PADDLE_WEBHOOK_SECRET (required once billing is armed)
 *   /lector/canary/paddle-api-key      SecureString  optional — PADDLE_API_KEY (server key that creates checkout transactions; required once billing is armed)
 *   /lector/canary/paddle-env          String        optional — PADDLE_ENV (staging sets "sandbox"; production leaves unset)
 *   /lector/canary/checkout-url        String        optional — CHECKOUT_URL (approved-domain checkout page, e.g. https://lector.dev/checkout; unset → subscribe shows its unavailable fallback)
 *   /lector/canary/paddle-price-monthly String       optional — PADDLE_PRICE_MONTHLY (pri_… Cloud monthly)
 *   /lector/canary/paddle-price-annual String        optional — PADDLE_PRICE_ANNUAL (pri_… Cloud annual)
 *   /lector/canary/paddle-price-plus-monthly String  optional — PADDLE_PRICE_PLUS_MONTHLY (pri_… Plus monthly)
 *   /lector/canary/paddle-price-plus-annual String   optional — PADDLE_PRICE_PLUS_ANNUAL (pri_… Plus annual)
 *   /lector/canary/paddle-price-monthly-trial String optional — PADDLE_PRICE_MONTHLY_TRIAL (pri_… Cloud monthly with a paid trial)
 *   /lector/canary/paddle-price-plus-monthly-trial String optional — PADDLE_PRICE_PLUS_MONTHLY_TRIAL (pri_… Plus monthly with a paid trial)
 *   /lector/canary/trial-offer         String        optional — LECTOR_TRIAL_OFFER (`false` stops the $1 first month; keep the trial price ids set)
 *   /lector/canary/paddle-discount-codes String      optional — PADDLE_DISCOUNT_CODES (#516 — JSON map of campaign code word → dsc_… discount id; unset = coupons off)
 *   /lector/canary/billing-exempt-emails String      optional — BILLING_EXEMPT_EMAILS (comma-separated operator/test accounts)
 *   /lector/canary/admin-emails        String        optional — LECTOR_ADMIN_EMAILS (comma-separated admin-dashboard operators, #221)
 *   /lector/canary/sentry-dsn          String        optional — SENTRY_DSN (error tracking + tracing, API + browser; public DSN; unset = off)
 *   /lector/canary/sentry-traces-sample-rate String  optional — SENTRY_TRACES_SAMPLE_RATE (0–1, server/API only; 0 = errors only)
 *   /lector/canary/preview-gloss-languages String    optional — LECTOR_PREVIEW_GLOSS_LANGUAGES (#583 — comma-separated gloss languages beside English, e.g. "es,fr", no spaces; unset = English only)
 *   /lector/canary/preview-languages   String        optional — LECTOR_PREVIEW_LANGUAGES (#585 — comma-separated hidden packs that the pickers offer, e.g. "en", no spaces; unset = none)
 *   /lector/canary/transcribe-worker   String        optional — TRANSCRIBE_WORKER ("1" boots the audio-transcription drain loop, #185)
 *   /lector/canary/asr-url             String        optional — ASR_URL (OpenAI-compatible transcription endpoint; hosted boxes use a hosted ASR — OpenRouter "https://openrouter.ai/api" (reuse the deployment key) or Groq "https://api.groq.com/openai". Never run Whisper on the instance.)
 *   /lector/canary/asr-api-key         SecureString  optional — ASR_API_KEY (bearer for the ASR endpoint; for OpenRouter, the same value as openrouter-api-key)
 *   /lector/canary/asr-model           String        optional — ASR_MODEL (default whisper-large-v3; OpenRouter uses "openai/whisper-large-v3")
 *   /lector/canary/asr-max-bytes       String        optional — ASR_MAX_BYTES (provider multipart cap; OpenRouter and Groq free tier: 26214400)
 *   /lector/canary/ghcr-token          SecureString  optional — only if the ghcr package goes private again
 */

export interface LectorCloudInstanceStackProps extends StackProps {
  /** Stable deployment name used in tags, logs, and SSM parameter paths. */
  deploymentName?: 'canary' | 'staging';
  hostname?: string;
  paramPrefix?: string;
  /** Staging is disposable; production retains its data volume. */
  retainData?: boolean;
  /** Production replicates continuously; staging deliberately does not. */
  enableLitestream?: boolean;
  /** First boot only. CI pins every subsequent deploy to an immutable SHA tag. */
  initialImage?: string;
}

export class LectorCloudCanaryStack extends Stack {
  private readonly deploymentName: 'canary' | 'staging';
  private readonly hostname: string;
  private readonly paramPrefix: string;
  private readonly retainData: boolean;
  private readonly enableLitestream: boolean;
  private readonly initialImage: string;

  constructor(scope: Construct, id: string, props: LectorCloudInstanceStackProps = {}) {
    const {
      deploymentName = 'canary',
      hostname = 'app.lector.dev',
      paramPrefix = '/lector/canary',
      retainData = true,
      enableLitestream = true,
      initialImage = 'ghcr.io/heuwels/lector:latest',
      ...stackProps
    } = props;
    super(scope, id, stackProps);
    this.deploymentName = deploymentName;
    this.hostname = hostname;
    this.paramPrefix = paramPrefix;
    this.retainData = retainData;
    this.enableLitestream = enableLitestream;
    this.initialImage = initialImage;

    // Minimal network: one public subnet, no NAT. The instance gets a public
    // IP for *egress only* (image pulls, the tunnel, SSM); the security group
    // allows no inbound at all — Cloudflare reaches the app exclusively
    // through the outbound-dialled tunnel.
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 1,
      natGateways: 0,
      subnetConfiguration: [{ name: 'public', subnetType: ec2.SubnetType.PUBLIC }],
    });

    const sg = new ec2.SecurityGroup(this, 'InstanceSg', {
      vpc,
      // AWS-visible descriptions must stay ASCII: IAM validates against
      // [ -~¡-ÿ] and EC2 SG descriptions are stricter still.
      description: `lector ${deploymentName} - zero inbound; cloudflared dials out, shell via SSM`,
      allowAllOutbound: true,
    });

    const role = new iam.Role(this, 'InstanceRole', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      description: `lector ${deploymentName} instance - SSM session access + environment parameters`,
    });
    role.addManagedPolicy(
      iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore'),
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          `arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${paramPrefix}/*`,
        ],
      }),
    );

    // Litestream replica bucket (#270; owned by backup-stack.ts, deterministic
    // name). The live grant is the backup stack's bucket policy keyed on this
    // role's stack=cloud-canary tag — this identity policy is belt-and-braces
    // for the next box, since deploying THIS stack replaces the instance.
    if (enableLitestream) {
      const litestreamBucketArn = `arn:${this.partition}:s3:::lector-canary-litestream-${this.account}`;
      role.addToPolicy(
        new iam.PolicyStatement({
          actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
          resources: [`${litestreamBucketArn}/*`],
        }),
      );
      role.addToPolicy(
        new iam.PolicyStatement({
          actions: ['s3:ListBucket'],
          resources: [litestreamBucketArn],
        }),
      );
    }

    const userData = ec2.UserData.forLinux();
    userData.addCommands(this.bootScript());

    const instanceType = new ec2.InstanceType(
      this.node.tryGetContext(`${deploymentName}InstanceType`) ??
        this.node.tryGetContext('instanceType') ??
        (deploymentName === 'staging' ? 't4g.micro' : 't4g.small'),
    );

    const instance = new ec2.Instance(this, 'Instance', {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      associatePublicIpAddress: true,
      securityGroup: sg,
      role,
      instanceType,
      machineImage: ec2.MachineImage.latestAmazonLinux2023({
        cpuType: ec2.AmazonLinuxCpuType.ARM_64,
      }),
      blockDevices: [
        {
          // Root — OS + docker images.
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(16, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
          }),
        },
        {
          // Data — the SQLite DB + dictionaries, mounted at /srv/lector/data.
          // Survives instance termination (deleteOnTermination: false) so a
          // `cdk destroy` / instance replacement never takes the canary's data
          // with it; delete the volume manually for a full teardown.
          deviceName: '/dev/sdf',
          volume: ec2.BlockDeviceVolume.ebs(20, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
            deleteOnTermination: !retainData,
          }),
        },
      ],
      userData,
    });

    // IMDSv2 required, hop limit 2: the Litestream container resolves its S3
    // credentials from the instance role via IMDS, and the docker bridge adds
    // a network hop — the default hop limit of 1 would silently starve
    // containers of credentials. (Replaces requireImdsv2: true, whose aspect-
    // built launch template can't express a hop limit. Applied to the LIVE box
    // with `aws ec2 modify-instance-metadata-options` — see the README —
    // since deploying this stack replaces the instance.)
    instance.instance.metadataOptions = {
      httpTokens: 'required',
      httpPutResponseHopLimit: 2,
    };

    Tags.of(this).add('project', 'lector');
    Tags.of(this).add('stack', `cloud-${deploymentName}`);

    new CfnOutput(this, 'InstanceId', { value: instance.instanceId });
    new CfnOutput(this, 'ShellHint', {
      value: `aws ssm start-session --target ${instance.instanceId} --region ${this.region}`,
      description: 'Shell onto the box (no SSH keys, no open ports)',
    });
    new CfnOutput(this, 'Hostname', {
      value: `https://${hostname}`,
      description: 'Route this hostname to the tunnel in Cloudflare (see deploy/cloud/README.md)',
    });
  }

  /**
   * First-boot script. Everything the box runs is defined here — there is no
   * config drift between the repo and the instance because this is the only
   * copy. Escaping rule: `\${…}` emits a literal `${…}` for compose-time
   * interpolation; every other `$` is plain bash. Unescaped `${…}` are CDK
   * constants resolved at synth (hostname, initial image, parameter prefix, region).
   */
  private bootScript(): string {
    return `#!/bin/bash
set -euo pipefail
exec > >(tee -a /var/log/lector-${this.deploymentName}-init.log) 2>&1

echo "== lector cloud ${this.deploymentName} first boot =="

# ── docker + compose v2 plugin (AL2023 packages neither compose v2 nor a plugin) ──
dnf install -y docker
systemctl enable --now docker
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-aarch64" \\
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

# ── data volume: /dev/sdf (nitro exposes it via udev symlink), xfs, fstab ──
DEV=/dev/sdf
for i in $(seq 1 30); do [ -e "$DEV" ] && break; sleep 2; done
if ! blkid "$DEV" >/dev/null 2>&1; then
  mkfs -t xfs "$DEV"
fi
mkdir -p /srv/lector/data
UUID=$(blkid -s UUID -o value "$DEV")
grep -q "$UUID" /etc/fstab || echo "UUID=$UUID /srv/lector/data xfs defaults,nofail 0 2" >> /etc/fstab
mount -a
# The image runs as uid/gid 1001. A freshly formatted EBS filesystem is
# root-owned, so without this the API cannot create /app/data/books or SQLite.
# Apply after mount so ownership lands on the volume, not the mount point below it.
chown 1001:1001 /srv/lector/data
chmod 755 /srv/lector/data

# ── secrets: SSM Parameter Store is the source of truth ──
# refresh-env.sh re-fetches every parameter and rewrites .env; it runs now
# (first boot) and inside every update.sh, so rotating a secret or flipping
# LLM provider = put-parameter + update.sh. Only keys with a value are
# written — absent params stay absent in the container (no empty-string
# overrides of in-app defaults).
install -d -m 750 /srv/lector
cat > /srv/lector/refresh-env.sh <<'REFRESHEOF'
#!/bin/bash
set -euo pipefail
REGION=__REGION__
ENVFILE=/srv/lector/.env
get_param() {
  aws ssm get-parameter --region "$REGION" --name "$1" --with-decryption \\
    --query Parameter.Value --output text 2>/dev/null || true
}
TMP=$(mktemp)
chmod 600 "$TMP"
put() { # put <ENV_KEY> <param-suffix>
  VAL=$(get_param "__PARAM_PREFIX__/$2")
  if [ -z "$VAL" ] || [ "$VAL" = "None" ]; then
    return 0
  fi
  # Every value here is a token/key/slug - none may contain whitespace. A
  # value with spaces or newlines means the parameter was stored wrong (e.g.
  # a command's full prose output instead of the bare token); writing it
  # would corrupt .env and can leak the value through error paths. Skip it
  # loudly, never printing the value itself.
  if printf '%s' "$VAL" | grep -q "[[:space:]]"; then
    echo "WARNING: __PARAM_PREFIX__/$2 contains whitespace - looks like a malformed value (did a command's full output get stored instead of the bare secret?). Skipping it; re-put the parameter with --overwrite." >&2
    return 0
  fi
  printf '%s=%s\\n' "$1" "$VAL" >> "$TMP"
}
put TUNNEL_TOKEN          tunnel-token
put CLAUDE_OAUTH_TOKEN    claude-oauth-token
put ANTHROPIC_API_KEY     anthropic-api-key
put OPENAI_COMPAT_API_KEY openrouter-api-key
put BYOK_ENCRYPTION_KEY   byok-encryption-key
put GOOGLE_CLOUD_API_KEY  google-api-key
put LLM_PROVIDER          llm-provider
put OPENAI_COMPAT_URL     openai-compat-url
put OPENAI_COMPAT_MODEL   openai-compat-model
put OPENAI_COMPAT_WORD_GLOSS_MODEL openai-compat-word-gloss-model
put OPENAI_COMPAT_SIMPLE_PHRASE_MODEL openai-compat-simple-phrase-model
put OPENAI_COMPAT_SIMPLE_CONTEXT_MODEL openai-compat-simple-context-model
put CLASSIFY_LLM_URL     classify-llm-url
put CLASSIFY_LLM_MODEL   classify-llm-model
# Classification is isolated by its endpoint/model profile but uses the same
# deployment-scoped OpenRouter credential unless a separate key seam is added.
put CLASSIFY_LLM_API_KEY openrouter-api-key
put RESEND_API_KEY        resend-api-key
put BETTER_AUTH_SECRET    better-auth-secret
put TURNSTILE_SITE_KEY    turnstile-site-key
put TURNSTILE_SECRET_KEY  turnstile-secret
put OIDC_ISSUER           oidc-issuer
put OIDC_CLIENT_ID        oidc-client-id
put OIDC_CLIENT_SECRET    oidc-client-secret
put OIDC_PROVIDER_NAME    oidc-provider-name
put LECTOR_BILLING        lector-billing
put LECTOR_FREE_TIER      free-tier-enabled
put LECTOR_FREE_TIER_CUTOFF free-tier-cutoff
put PADDLE_WEBHOOK_SECRET paddle-webhook-secret
put PADDLE_API_KEY        paddle-api-key
put PADDLE_ENV            paddle-env
put CHECKOUT_URL          checkout-url
put PADDLE_PRICE_MONTHLY  paddle-price-monthly
put PADDLE_PRICE_ANNUAL   paddle-price-annual
put PADDLE_PRICE_PLUS_MONTHLY paddle-price-plus-monthly
put PADDLE_PRICE_PLUS_ANNUAL  paddle-price-plus-annual
put PADDLE_PRICE_MONTHLY_TRIAL paddle-price-monthly-trial
put PADDLE_PRICE_PLUS_MONTHLY_TRIAL paddle-price-plus-monthly-trial
put LECTOR_TRIAL_OFFER trial-offer
put PADDLE_DISCOUNT_CODES paddle-discount-codes
put BILLING_EXEMPT_EMAILS billing-exempt-emails
put LECTOR_ADMIN_EMAILS   admin-emails
put SENTRY_DSN            sentry-dsn
put SENTRY_TRACES_SAMPLE_RATE sentry-traces-sample-rate
put ANALYTICS_FORWARDING_URL analytics-forwarding-url
put ANALYTICS_WEBSITE_ID analytics-website-id
# Preview gates (#583, #585). Unset on a deployment means English meanings
# only and no hidden pack in the pickers.
put LECTOR_PREVIEW_GLOSS_LANGUAGES preview-gloss-languages
put LECTOR_PREVIEW_LANGUAGES preview-languages
# Audio-lesson transcription (#185): worker gate + external OpenAI-compatible
# ASR endpoint (Groq on hosted boxes — never run Whisper on the instance).
put TRANSCRIBE_WORKER     transcribe-worker
put ASR_URL               asr-url
put ASR_API_KEY           asr-api-key
put ASR_MODEL             asr-model
put ASR_MAX_BYTES         asr-max-bytes
mv "$TMP" "$ENVFILE"
if ! grep -q "^TUNNEL_TOKEN=" "$ENVFILE"; then
  echo "WARNING: __PARAM_PREFIX__/tunnel-token is missing - cloudflared will crash-loop until it exists (put the parameter, then run /srv/lector/update.sh)" >&2
fi
GHCR_TOKEN=$(get_param __PARAM_PREFIX__/ghcr-token)
if [ -n "$GHCR_TOKEN" ] && [ "$GHCR_TOKEN" != "None" ]; then
  echo "$GHCR_TOKEN" | docker login ghcr.io -u token --password-stdin
fi
echo "refreshed $ENVFILE with keys:"
awk -F= 'NF>1{print $1}' "$ENVFILE"
REFRESHEOF
sed -i "s|__REGION__|${this.region}|g; s|__PARAM_PREFIX__|${this.paramPrefix}|g" /srv/lector/refresh-env.sh
chmod +x /srv/lector/refresh-env.sh
/srv/lector/refresh-env.sh

# ── continuous DB replication: Litestream → S3 (#270; production only) ──
# Credentials come from the instance role via IMDSv2 (hop limit 2 — see the
# stack); no static keys anywhere. Bucket is owned by backup-stack.ts.
${
  this.enableLitestream
    ? `cat > /srv/lector/litestream.yml <<'LITESTREAMEOF'
dbs:
  - path: /data/lector.db
    replicas:
      - type: s3
        bucket: lector-canary-litestream-${this.account}
        path: lector.db
        region: ${this.region}
        # 10s RPO instead of the 1s default: ~10x fewer S3 PUTs, still far
        # tighter than the nightly EBS snapshots this layers on top of.
        sync-interval: 10s
        retention: 72h
LITESTREAMEOF
`
    : ''
}

# ── the whole deployment: lector (cloud proper) + cloudflared + litestream ──
# No published ports: nothing listens on the host. cloudflared reaches lector
# on the compose network and dials OUT to Cloudflare. Cloud PROPER since the
# 2026-07-08 flip (#218): built-in Better Auth accounts are the app-level
# gate — no LECTOR_CLOUD_GATE=external — and BETTER_AUTH_SECRET (SSM) is
# REQUIRED or the container refuses to boot. Cloudflare Access may still
# front the hostname as an outer gate during the soak; removing it is a
# Cloudflare-side decision, not a box change.
cat > /srv/lector/docker-compose.yml <<'COMPOSEEOF'
services:
  lector:
    # CI rewrites this exact line to an immutable sha-<commit> tag. Never use
    # :latest for a promoted staging/production deploy.
    image: ${this.initialImage}
    container_name: lector
    restart: unless-stopped
    environment:
      - NODE_ENV=production
      - LECTOR_MODE=cloud
      # The origin has no inbound listener; only the colocated Cloudflare
      # Tunnel can reach it, so CF-Connecting-IP is authoritative here.
      - LECTOR_TRUSTED_PROXY=cloudflare
      - API_URL=https://${this.hostname}
      - BETTER_AUTH_URL=https://${this.hostname}
      - SENTRY_ENVIRONMENT=${this.deploymentName === 'staging' ? 'staging' : 'production'}
      # Interpolated from .env at compose time so a value set via SSM wins;
      # absent -> anthropic. All pure secrets ride env_file below instead,
      # so params that don't exist never become empty-string env overrides.
      - LLM_PROVIDER=\${LLM_PROVIDER:-anthropic}
      # The word->domain classifier behind the fluency radar is env-gated
      # (off under test/e2e); cloud must opt in or knownWords.domain never
      # fills and the radar reads "pending classification" forever. It uses
      # the instance-level provider above, not per-user BYOK keys (#220).
      - CLASSIFY_WORKER=1
      # Cloud takes every published dictionary (#438). The image ships none of
      # them, and a paying learner must never fall to the slower, costlier AI
      # lookup because nobody opted into that language on this box yet.
      - DICT_LANGS=all
      # Point DICT_DIR into the EBS data volume instead of the image's
      # /app/dict. The dictionaries are downloaded now, so they must outlive an
      # image pull: a deploy then moves tens of MB of app code instead of
      # ~2.6 GB of unchanged data, and only a pin change costs a download.
      - DICT_DIR=/app/data/dict
    env_file:
      - /srv/lector/.env
    volumes:
      - /srv/lector/data:/app/data
    # Cap container logs — Docker's json-file default has no max-size, so a
    # long-lived container's request log would grow until it fills the disk.
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"

  cloudflared:
    image: cloudflare/cloudflared:latest
    container_name: cloudflared
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      - TUNNEL_TOKEN=\${TUNNEL_TOKEN}
    depends_on:
      - lector
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"

${
  this.enableLitestream
    ? `  # Continuous SQLite replication to S3 (#270). Shares the data volume with
  # lector read-only-in-spirit (Litestream only appends its own -litestream
  # sidecar files); credentials via the instance role, no env needed.
  litestream:
    image: litestream/litestream:latest
    container_name: litestream
    # Match the uid that owns the data files (the app image's nextjs user):
    # litestream must WRITE to the db (it keeps its state in a _litestream_seq
    # table), and its image doesn't run as root — without this it fails with
    # "attempt to write a readonly database".
    user: "1001:1001"
    restart: unless-stopped
    command: replicate
    volumes:
      - /srv/lector/data:/data
      - /srv/lector/litestream.yml:/etc/litestream.yml:ro
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
`
    : ''
}
COMPOSEEOF

# ── update helper: refresh secrets from SSM + pull newest image + recreate ──
cat > /srv/lector/update.sh <<'UPDATEEOF'
#!/bin/bash
set -euo pipefail
cd /srv/lector
./refresh-env.sh
# Reclaim disk from superseded images BEFORE pulling the new one. A full root
# volume fails the pull otherwise — six stale 2.66 GB sha-<commit> images once
# filled the 16 GB disk and took the box down. '-a' drops tagged-but-unused
# images too; plain '-f' only removes dangling layers, which is why the old
# tags piled up. The running container's image is in use, so it is kept as the
# rollback target; anything removed is re-pullable from ghcr.
docker image prune -af
docker compose pull
docker compose up -d
UPDATEEOF
chmod +x /srv/lector/update.sh

cd /srv/lector
docker compose up -d
echo "== lector cloud ${this.deploymentName} init done =="
`;
  }
}
