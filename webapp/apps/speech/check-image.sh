#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# Starts the image as it runs on the server (read-only, no swap, no rights) but without
# any network, so a program that wants to report home cannot hide it, and asks it once.
set -euo pipefail
image=${1:?usage: check-image.sh <image>}
name=clemii-speech-check-$$
trap 'docker rm --force "$name" >/dev/null 2>&1 || true' EXIT
docker run --detach --name "$name" --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 3g --memory-swap 3g "$image" >/dev/null
for _ in $(seq 60); do
  if docker exec "$name" python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:4175/health', timeout=2)" 2>/dev/null; then break; fi
  sleep 1
done
docker exec "$name" python -c '
import json, urllib.request as u
for path, key in (("/transcribe", "words"), ("/voices", "voices")):
    answer = json.load(u.urlopen(u.Request("http://127.0.0.1:4175" + path, data=bytes(32000)), timeout=30))
    assert answer[key] == [], (path, answer)
    print(path, "answers")
'
logs=$(docker logs "$name" 2>&1)
if grep --ignore-case telemetry <<<"$logs"; then echo "ONNX Runtime wants to report its use" >&2; exit 1; fi
