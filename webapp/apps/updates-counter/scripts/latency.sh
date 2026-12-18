#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# Interleaved time-to-first-byte samples, in milliseconds, with a Sparkle-style
# User-Agent (a test version), reported as p50 and p95 per target:
#
#   scripts/latency.sh 50 direct=https://updates.clemii.com/alpha/appcast.xml \
#     worker=https://clemii-updates-counter.<subdomain>.workers.dev/alpha/appcast.xml
set -euo pipefail
n="${1:?usage: latency.sh <samples> <label=URL>...}"; shift
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
for ((i = 0; i < n; i++)); do
  for target in "$@"; do
    label="${target%%=*}"; url="${target#*=}"
    curl -s -o /dev/null -A "clemii/0.0.1 Sparkle/2.9.0" -H "Accept-Encoding: gzip, deflate, br" \
      -w '%{time_starttransfer}\n' "$url" >> "$dir/$label"
  done
done
for target in "$@"; do
  label="${target%%=*}"
  sort -n "$dir/$label" | awk -v label="$label" '{ v[NR] = $1 * 1000 } END {
    p50 = v[int(NR * 0.5 + 0.5)]; p95 = v[int(NR * 0.95 + 0.5)];
    printf "%s: n=%d p50=%.1f ms p95=%.1f ms\n", label, NR, p50, p95 }'
done
