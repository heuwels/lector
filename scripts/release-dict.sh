#!/usr/bin/env bash
#
# Build data/dictionary-<lang>.db from kaikki.org (+ curated roots for af), upload
# it as a GitHub Release asset, then pin it (DICT_VERSION_<LANG> + DICT_SHA256_<LANG>)
# in dict.env so subsequent docker builds and CI pull this exact file. Other
# languages' pins already in dict.env are preserved.
#
# Usage:
#   scripts/release-dict.sh                  # af (default), tag dict-af-YYYY-MM-DD
#   scripts/release-dict.sh de               # German, tag dict-de-YYYY-MM-DD
#   scripts/release-dict.sh de dict-de-v2    # explicit tag
#   scripts/release-dict.sh en-es            # English with Spanish meanings (#586),
#                                            # tag dict-en-es-YYYY-MM-DD
#   scripts/release-dict.sh es-lt            # Spanish with Lithuanian meanings, from WikDict
#   scripts/release-dict.sh en-lt            # English with Lithuanian meanings, from WikDict
#
# A pair `<lang>-<gloss>` builds data/dictionary-<lang>-<gloss>.db. Its pin goes in
# DICT_PAIRS, with DICT_VERSION_<LANG>_<GLOSS> and DICT_SHA256_<LANG>_<GLOSS>. It
# stays out of DICT_LANGS, because the Dockerfile and the CI scripts loop over that
# list and expect one English dictionary for each code.
#
# Requires: gh (authenticated to heuwels/lector), npx, sqlite3, sha256sum (or shasum).

set -euo pipefail

cd "$(dirname "$0")/.."

LANG_CODE="${1:-af}"
TAG="${2:-dict-${LANG_CODE}-$(date -u +%Y-%m-%d)}"
DB_PATH="data/dictionary-${LANG_CODE}.db"
# `en-es` → EN_ES. A `-` is not valid in a shell name.
LUP=$(printf '%s' "$LANG_CODE" | tr '[:lower:]-' '[:upper:]_')

IS_PAIR=0
BUILD_ARGS=(--lang "$LANG_CODE")
case "$LANG_CODE" in
  *-*)
    IS_PAIR=1
    BUILD_ARGS=(--lang "${LANG_CODE%%-*}" --gloss "${LANG_CODE#*-}")
    ;;
esac

echo ">> Building ${LANG_CODE} dictionary…"
# A WikDict pair has its own builder. Every other language or pair comes from
# the kaikki.org dump through build-dictionary.ts.
WIKDICT_BUILDER=""
case "$LANG_CODE" in
  es-lt) WIKDICT_BUILDER="scripts/languages/es/build-wikdict-es-lt.py" ;;
  en-lt) WIKDICT_BUILDER="scripts/languages/en/build-wikdict-en-lt.py" ;;
esac
if [[ -n "$WIKDICT_BUILDER" ]]; then
  python3 "$WIKDICT_BUILDER" --output "$DB_PATH"
else
  # de's in-memory maps need a larger heap; harmless for af.
  NODE_OPTIONS=--max-old-space-size=8192 npx tsx scripts/build-dictionary.ts "${BUILD_ARGS[@]}"
fi

if [[ ! -f "$DB_PATH" ]]; then
  echo "!! Build did not produce $DB_PATH" >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  SHA=$(sha256sum "$DB_PATH" | awk '{print $1}')
else
  SHA=$(shasum -a 256 "$DB_PATH" | awk '{print $1}')
fi

SIZE_MB=$(du -m "$DB_PATH" | awk '{print $1}')
ENTRIES=$(sqlite3 "$DB_PATH" 'SELECT COUNT(*) FROM entries;')
SENSES=$(sqlite3 "$DB_PATH" 'SELECT COUNT(*) FROM senses;')

ROOTS_NOTE=""
if [[ "$LANG_CODE" == "af" ]]; then
  ROOTS_NOTE=" + curated roots in \`src/lib/dictionary-roots.json\`"
fi

if [[ -n "$WIKDICT_BUILDER" ]]; then
  NOTES=$(cat <<EOF
On-device ${LANG_CODE} dictionary adapted from [WikDict](https://www.wikdict.com/page/download), which extracts data from Wiktionary via DBnary.

The source and this adapted database are licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- Entries: ${ENTRIES}
- Senses: ${SENSES}
- Size: ${SIZE_MB} MB
- SHA-256: \`${SHA}\`

Source snapshot: \`2_2026-11/${LANG_CODE}.sqlite3\`.
EOF
  )
else
  NOTES=$(cat <<EOF
On-device ${LANG_CODE} dictionary built from the kaikki.org Wiktionary dump${ROOTS_NOTE}.

- Entries: ${ENTRIES}
- Senses: ${SENSES}
- Size: ${SIZE_MB} MB
- SHA-256: \`${SHA}\`

Pulled into the Docker image at build time — pinned per language in \`dict.env\`.
EOF
  )
fi

echo ">> Creating GitHub release: $TAG"
if gh release view "$TAG" >/dev/null 2>&1; then
  echo ">> Release $TAG already exists — uploading asset with --clobber"
  gh release upload "$TAG" "$DB_PATH" --clobber
else
  gh release create "$TAG" "$DB_PATH" \
    --title "Dictionary ${LANG_CODE} ${TAG}" \
    --notes "$NOTES" \
    --latest=false
fi

echo ">> Updating dict.env pin for ${LANG_CODE} (preserving other languages)"
if [[ -f dict.env ]]; then
  # shellcheck disable=SC1091
  . ./dict.env
fi
eval "DICT_VERSION_${LUP}=\$TAG"
eval "DICT_SHA256_${LUP}=\$SHA"

# Union of the existing list with this language or pair (order-preserving, de-duped).
union() {
  local out="" item
  for item in "$@"; do
    case " $out " in
      *" $item "*) ;;
      *) out="${out:+$out }$item" ;;
    esac
  done
  printf '%s' "$out"
}
if [[ "$IS_PAIR" == 1 ]]; then
  # shellcheck disable=SC2086
  DICT_PAIRS=$(union ${DICT_PAIRS:-} "$LANG_CODE")
else
  # shellcheck disable=SC2086
  DICT_LANGS=$(union ${DICT_LANGS:-} "$LANG_CODE")
fi
DICT_PAIRS="${DICT_PAIRS:-}"

{
  echo '# Pinned on-device dictionary releases — single source of truth.'
  echo '# Sourced by the Dockerfile (dict stage), the CI workflows, and the running'
  echo '# app (api/src/lib/dict-pins.ts). Per language:'
  echo '#   DICT_VERSION_<LANG>  release tag holding dictionary-<lang>.db'
  echo '#   DICT_SHA256_<LANG>   sha256 of that asset'
  echo '# DICT_LANGS lists every published language. The image bakes none of them'
  echo '# by default: the app downloads what a box asks for and checks it against'
  echo '# the sha256 here (#438).'
  echo '# Regenerate a language with: scripts/release-dict.sh <lang>'
  echo '# DICT_PAIRS lists every published pair, as <lang>-<gloss> (#586). A pair holds'
  echo '# meanings in a language other than English, in dictionary-<lang>-<gloss>.db.'
  echo '# Its pins are DICT_VERSION_<LANG>_<GLOSS> and DICT_SHA256_<LANG>_<GLOSS>.'
  echo '# Regenerate a pair with: scripts/release-dict.sh <lang>-<gloss>'
  echo "DICT_LANGS=\"${DICT_LANGS}\""
  echo "DICT_PAIRS=\"${DICT_PAIRS}\""
  for L in $DICT_LANGS $DICT_PAIRS; do
    U=$(printf '%s' "$L" | tr '[:lower:]-' '[:upper:]_')
    eval "v=\${DICT_VERSION_${U}:-}"
    eval "s=\${DICT_SHA256_${U}:-}"
    echo ""
    echo "# ${L}"
    echo "DICT_VERSION_${U}=${v}"
    echo "DICT_SHA256_${U}=${s}"
  done
} >dict.env

cat <<EOF

============================================================
Release published and dict.env updated for ${LANG_CODE}:

  DICT_VERSION_${LUP}=${TAG}
  DICT_SHA256_${LUP}=${SHA}
  DICT_LANGS="${DICT_LANGS}"
  DICT_PAIRS="${DICT_PAIRS}"

Commit dict.env to pin this dictionary into the image + CI, then open a PR.

Verify the download manually with:

  curl -fL "https://github.com/heuwels/lector/releases/download/${TAG}/dictionary-${LANG_CODE}.db" \\
    | sha256sum -c <(echo "${SHA}  -")
============================================================
EOF
