#!/bin/bash
set -euo pipefail

ROOT=$(mktemp -d)
trap 'rm -rf "$ROOT"' EXIT
mkdir -p "$ROOT/bin" "$ROOT/lector"

cat > "$ROOT/lector/docker-compose.yml" <<'EOF'
services:
  lector:
    image: ghcr.io/heuwels/lector:sha-1111111111111111111111111111111111111111
    environment:
      - LECTOR_MODE=cloud
EOF
cat > "$ROOT/lector/update.sh" <<'EOF'
#!/bin/bash
set -euo pipefail
"$LECTOR_ROOT/refresh-env.sh"
while read -r env_key parameter_suffix; do
  grep -q "^put $env_key $parameter_suffix$" "$LECTOR_ROOT/refresh-env.sh"
  [ "$(grep -c "^put $env_key " "$LECTOR_ROOT/refresh-env.sh")" -eq 1 ]
done <<'MAPPINGS'
BYOK_ENCRYPTION_KEY byok-encryption-key
OPENAI_COMPAT_WORD_GLOSS_MODEL openai-compat-word-gloss-model
OPENAI_COMPAT_SIMPLE_PHRASE_MODEL openai-compat-simple-phrase-model
OPENAI_COMPAT_SIMPLE_CONTEXT_MODEL openai-compat-simple-context-model
OPENAI_COMPAT_SIMPLIFY_MODEL openai-compat-simplify-model
CLASSIFY_LLM_URL classify-llm-url
CLASSIFY_LLM_MODEL classify-llm-model
CLASSIFY_LLM_API_KEY openrouter-api-key
LECTOR_FREE_TIER free-tier-enabled
LECTOR_FREE_TIER_CUTOFF free-tier-cutoff
PADDLE_PRICE_MONTHLY_TRIAL paddle-price-monthly-trial
PADDLE_PRICE_PLUS_MONTHLY_TRIAL paddle-price-plus-monthly-trial
LECTOR_TRIAL_OFFER trial-offer
YOUTUBE_RELAY_BASE youtube-relay-base
YOUTUBE_RELAY_BASIC_AUTH youtube-relay-basic-auth
SENTRY_DSN sentry-dsn
SENTRY_TRACES_SAMPLE_RATE sentry-traces-sample-rate
ANALYTICS_FORWARDING_URL analytics-forwarding-url
ANALYTICS_WEBSITE_ID analytics-website-id
LECTOR_PREVIEW_LANGUAGES preview-languages
MAPPINGS
grep -q '^BYOK_ENCRYPTION_KEY=fixture-key$' "$LECTOR_ROOT/.env"
exit "${UPDATE_EXIT:-0}"
EOF
chmod +x "$ROOT/lector/update.sh"

# Existing instances retain this first-boot script across image deployments.
# This fixture intentionally predates the BYOK parameter mapping.
cat > "$ROOT/lector/refresh-env.sh" <<'EOF'
#!/bin/bash
set -euo pipefail
ENVFILE="$LECTOR_ROOT/.env"
TMP=$(mktemp)
put() {
  if [ "$1" = "BYOK_ENCRYPTION_KEY" ] && [ "$2" = "byok-encryption-key" ]; then
    printf '%s=%s\n' "$1" fixture-key >> "$TMP"
  fi
}
put OPENAI_COMPAT_API_KEY openrouter-api-key
put GOOGLE_CLOUD_API_KEY google-api-key
mv "$TMP" "$ENVFILE"
EOF
chmod +x "$ROOT/lector/refresh-env.sh"

cat > "$ROOT/bin/docker" <<'EOF'
#!/bin/bash
case "$1" in
  exec) exit "${HEALTH_EXIT:-0}" ;;
  inspect)
    if [ "$2" = "--format" ] && [ "$3" = "{{.Image}}" ]; then
      echo 'sha256:local-image-id'
    else
      awk '/^[[:space:]]+image: ghcr.io\/heuwels\/lector:/{print $2; exit}' "$LECTOR_ROOT/docker-compose.yml"
    fi
    ;;
  image)
    if [ "$2" = "inspect" ] && [ "$3" = "sha256:local-image-id" ]; then
      printf 'ghcr.io/heuwels/lector@sha256:%064d\n' 1
    else
      echo 'ghcr.io/heuwels/lector@sha256:test'
    fi
    ;;
  logs) exit 0 ;;
  *) exit 0 ;;
esac
EOF
chmod +x "$ROOT/bin/docker"

export PATH="$ROOT/bin:$PATH"
export LECTOR_ROOT="$ROOT/lector"
export LECTOR_DEPLOYMENT=staging
export LECTOR_IMAGE_TAG=sha-2222222222222222222222222222222222222222

bash deploy/cloud/deploy-cloud.sh >/dev/null
grep -q "image: ghcr.io/heuwels/lector:$LECTOR_IMAGE_TAG" "$ROOT/lector/docker-compose.yml"
grep -q -- '- SENTRY_ENVIRONMENT=staging' "$ROOT/lector/docker-compose.yml"
# Exactly one, and still exactly one after a second deploy. The insertion
# anchor sits above the key, so the old single-pass awk added another line on
# every run. A box with a hundred deploys behind it held a hundred copies.
[ "$(grep -c -- '- SENTRY_ENVIRONMENT=' "$ROOT/lector/docker-compose.yml")" -eq 1 ]
bash deploy/cloud/deploy-cloud.sh >/dev/null
[ "$(grep -c -- '- SENTRY_ENVIRONMENT=' "$ROOT/lector/docker-compose.yml")" -eq 1 ]
grep -q -- '- SENTRY_ENVIRONMENT=staging' "$ROOT/lector/docker-compose.yml"
while read -r env_key parameter_suffix; do
  grep -q "^put $env_key $parameter_suffix$" "$ROOT/lector/refresh-env.sh"
  [ "$(grep -c "^put $env_key " "$ROOT/lector/refresh-env.sh")" -eq 1 ]
done <<'MAPPINGS'
BYOK_ENCRYPTION_KEY byok-encryption-key
OPENAI_COMPAT_WORD_GLOSS_MODEL openai-compat-word-gloss-model
OPENAI_COMPAT_SIMPLE_PHRASE_MODEL openai-compat-simple-phrase-model
OPENAI_COMPAT_SIMPLE_CONTEXT_MODEL openai-compat-simple-context-model
OPENAI_COMPAT_SIMPLIFY_MODEL openai-compat-simplify-model
CLASSIFY_LLM_URL classify-llm-url
CLASSIFY_LLM_MODEL classify-llm-model
CLASSIFY_LLM_API_KEY openrouter-api-key
LECTOR_FREE_TIER free-tier-enabled
LECTOR_FREE_TIER_CUTOFF free-tier-cutoff
PADDLE_PRICE_MONTHLY_TRIAL paddle-price-monthly-trial
PADDLE_PRICE_PLUS_MONTHLY_TRIAL paddle-price-plus-monthly-trial
LECTOR_TRIAL_OFFER trial-offer
YOUTUBE_RELAY_BASE youtube-relay-base
YOUTUBE_RELAY_BASIC_AUTH youtube-relay-basic-auth
SENTRY_DSN sentry-dsn
SENTRY_TRACES_SAMPLE_RATE sentry-traces-sample-rate
ANALYTICS_FORWARDING_URL analytics-forwarding-url
ANALYTICS_WEBSITE_ID analytics-website-id
LECTOR_PREVIEW_LANGUAGES preview-languages
MAPPINGS
grep -q '^BYOK_ENCRYPTION_KEY=fixture-key$' "$ROOT/lector/.env"

# A failed update restores the previously healthy image.
export LECTOR_IMAGE_TAG=sha-3333333333333333333333333333333333333333
export UPDATE_EXIT=1
if bash deploy/cloud/deploy-cloud.sh >/dev/null 2>&1; then
  echo 'expected failed deployment' >&2
  exit 1
fi
grep -q 'image: ghcr.io/heuwels/lector:sha-2222222222222222222222222222222222222222' "$ROOT/lector/docker-compose.yml"
[ "$(grep -c '^put LECTOR_FREE_TIER ' "$ROOT/lector/refresh-env.sh")" -eq 1 ]

# The first deploy from a mutable image rolls back by running-image digest.
sed -i.bak 's#image: ghcr.io/heuwels/lector:sha-[0-9a-f]*#image: ghcr.io/heuwels/lector:latest#' "$ROOT/lector/docker-compose.yml"
rm -f "$ROOT/lector/docker-compose.yml.bak"
export LECTOR_IMAGE_TAG=sha-4444444444444444444444444444444444444444
export UPDATE_EXIT=1
if bash deploy/cloud/deploy-cloud.sh >/dev/null 2>&1; then
  echo 'expected failed first deployment' >&2
  exit 1
fi
grep -q 'image: ghcr.io/heuwels/lector@sha256:0000000000000000000000000000000000000000000000000000000000000001' "$ROOT/lector/docker-compose.yml"

# Mutable or malformed tags are rejected before touching compose.
unset UPDATE_EXIT
export LECTOR_IMAGE_TAG=latest
if bash deploy/cloud/deploy-cloud.sh >/dev/null 2>&1; then
  echo 'expected mutable tag rejection' >&2
  exit 1
fi

# A box that already collected duplicates heals on the next deploy, and a
# compose file shaped like the real one (the key BELOW the anchor) keeps one
# copy. This is the shape the CDK user-data writes, which is why staging held
# roughly one SENTRY_ENVIRONMENT line per deploy it had ever taken.
cat > "$ROOT/lector/docker-compose.yml" <<'EOF'
services:
  lector:
    image: ghcr.io/heuwels/lector:sha-1111111111111111111111111111111111111111
    environment:
      - NODE_ENV=production
      - LECTOR_MODE=cloud
      - API_URL=https://staging.lector.dev
      - SENTRY_ENVIRONMENT=production
      - SENTRY_ENVIRONMENT=production
      - SENTRY_ENVIRONMENT=production
EOF
unset UPDATE_EXIT
export LECTOR_IMAGE_TAG=sha-5555555555555555555555555555555555555555
bash deploy/cloud/deploy-cloud.sh >/dev/null
[ "$(grep -c -- '- SENTRY_ENVIRONMENT=' "$ROOT/lector/docker-compose.yml")" -eq 1 ]
grep -q -- '- SENTRY_ENVIRONMENT=staging' "$ROOT/lector/docker-compose.yml"
# The surviving copy keeps its original position, below the anchor.
grep -q -A3 -- '- LECTOR_MODE=cloud' "$ROOT/lector/docker-compose.yml"

echo 'deploy-cloud tests passed'
