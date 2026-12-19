#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# Records what the update origin answers, as Sparkle (NSURLSession) asks for it:
# status, headers (without per-request ones such as date and cf-ray) and a body
# hash, for the appcast, update ZIP ranges, DMGs, conditional and error cases.
# Run it against the origin before the routes are attached and again after, or
# against the Worker's workers.dev address, and compare the two folders:
#
#   scripts/compare-origin.sh https://updates.clemii.com before
#   scripts/compare-origin.sh https://updates.clemii.com after
#   diff -r --exclude='*.head' --exclude='*.body' before after
#
# The files named are published releases, which never change (immutable).
set -euo pipefail
base="${1:?usage: compare-origin.sh <base URL> <output folder>}"
out="${2:?usage: compare-origin.sh <base URL> <output folder>}"
mkdir -p "$out"
# A test version, so these requests stay apart from real counts.
UA="clemii/0.0.1 Sparkle/2.9.0"
AE="gzip, deflate, br"
cases=(
  "appcast|/alpha/appcast.xml|"
  "appcast-304|/alpha/appcast.xml|If-None-Match: \"8adaf1780bb84428294f4997628406ae\""
  "appcast-range|/alpha/appcast.xml|Range: bytes=0-99"
  "zip-head|/alpha/clemii-0.1.0-alpha.14-build.23.zip|Range: bytes=0-65535"
  "zip-mid|/alpha/clemii-0.1.0-alpha.14-build.23.zip|Range: bytes=100000000-100065535"
  "zip-416|/alpha/clemii-0.1.0-alpha.14-build.23.zip|Range: bytes=999999999-"
  "delta|/alpha/clemii23-22.delta|"
  "delta-range|/alpha/clemii23-22.delta|Range: bytes=0-65535"
  "dmg-head|/downloads/clemii-0.1.0-alpha.14-build.23.dmg|Range: bytes=0-65535"
  "dmg-304|/downloads/clemii-0.1.0-alpha.14-build.23.dmg|If-None-Match: \"b6a27f9163373b4de47ceb2fcb0cf281-5\""
  # A Redirect Rule since 2026-12-19: a 302 to clemii.com/download, answered before the Worker.
  "latest-head|/downloads/hush-latest.dmg|Range: bytes=0-65535"
  "notes|/alpha/clemii-0.1.0-alpha.14-build.23.md|"
  "missing|/downloads/missing.dmg|"
)
for entry in "${cases[@]}"; do
  IFS='|' read -r name path extra <<< "$entry"
  : > "$out/$name.body"
  args=(-sS -o "$out/$name.body" -D "$out/$name.head" -A "$UA" -H "Accept-Encoding: $AE")
  if [[ -n "$extra" ]]; then args+=(-H "$extra"); fi
  curl "${args[@]}" "$base$path"
  grep -v -i -E '^(date|cf-ray|nel|report-to|age|server-timing|alt-svc):' "$out/$name.head" | tr -d '\r' | sort > "$out/$name.headers"
  printf '%s\n' "$(shasum -a 256 < "$out/$name.body" | cut -d' ' -f1)" > "$out/$name.sha256"
  printf '%-14s %s sha256 %s\n' "$name" "$(head -1 "$out/$name.head" | tr -d '\r')" "$(cut -c1-16 "$out/$name.sha256")"
done
