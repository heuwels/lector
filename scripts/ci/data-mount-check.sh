#!/bin/bash
# Boot checks for a Linux bind mount on /app/data (#606, #607).
#
# Usage: scripts/ci/data-mount-check.sh <image>
#
# Case 1: the data folder does not exist, so Docker creates it as root.
# Case 2: the data folder exists and belongs to a host user (uid 1000).
# Case 3: the container starts as 1001:1001 (the cloud canary shape) on a
#         folder that it cannot write. The entrypoint cannot correct this, so
#         /health must answer 503.
#
# Cases 1 and 2 must give a healthy API, a working library route and a data
# folder that belongs to uid 1001. The script needs sudo for chown and for the
# cleanup of files that the container writes.
set -euo pipefail

image=${1:?usage: data-mount-check.sh <image>}
tmp=$(mktemp -d)
port=3470
failed=0

cleanup() {
  docker rm -f lector-mount-1 lector-mount-2 lector-mount-3 >/dev/null 2>&1 || true
  sudo rm -rf "$tmp"
}
trap cleanup EXIT

# Prints the HTTP status and the body of /health, after the API starts.
wait_for_health() {
  local p=$1 body code
  for _ in $(seq 1 30); do
    code=$(curl -s -o "$tmp/health.json" -w '%{http_code}' "http://localhost:$p/health" || true)
    if [ "$code" != "000" ]; then
      body=$(cat "$tmp/health.json")
      echo "$code $body"
      return 0
    fi
    sleep 2
  done
  echo "000 no answer"
}

check_writable_case() {
  local name=$1 dir=$2 p=$3
  docker run -d --name "$name" -p "$p:3457" -v "$dir:/app/data" "$image" >/dev/null
  local health collections owner
  health=$(wait_for_health "$p")
  collections=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$p/api/collections")
  owner=$(stat -c '%u' "$dir")
  echo "$name: health=$health collections=$collections owner=$owner"
  if [[ "$health" != 200* ]] || [ "$collections" != "200" ] || [ "$owner" != "1001" ]; then
    echo "FAIL: $name. Want health 200, collections 200, owner 1001." >&2
    docker logs "$name" 2>&1 | tail -20 >&2
    failed=1
  fi
}

# Case 1: Docker creates the folder.
check_writable_case lector-mount-1 "$tmp/created-by-docker" $port

# Case 2: a folder that belongs to the host user.
mkdir -p "$tmp/host-user"
sudo chown 1000:1000 "$tmp/host-user"
check_writable_case lector-mount-2 "$tmp/host-user" $((port + 1))

# Case 3: no root step, and a folder that the container cannot write.
mkdir -p "$tmp/read-only"
sudo chown 0:0 "$tmp/read-only"
sudo chmod 755 "$tmp/read-only"
docker run -d --name lector-mount-3 --user 1001:1001 -p $((port + 2)):3457 \
  -v "$tmp/read-only:/app/data" "$image" >/dev/null
health=$(wait_for_health $((port + 2)))
echo "lector-mount-3: health=$health"
if [[ "$health" != 503* ]] || [[ "$health" != *EACCES* ]]; then
  echo "FAIL: lector-mount-3. Want health 503 with EACCES." >&2
  docker logs lector-mount-3 2>&1 | tail -20 >&2
  failed=1
fi

exit $failed
