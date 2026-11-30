#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# Announces a published release on GitHub and in the Discord #changelog channel
# from its release notes (macos/release-notes/<version>.md). Run it after the
# website lists the release (published: true, deployed):
#
#   ./scripts/announce-release.sh 0.1.0-alpha.11 --dry-run   # print what would be sent
#   ./scripts/announce-release.sh 0.1.0-alpha.11
#
# Safe to run again: it updates the GitHub release and the Discord post it made.
# See docs/operations/app-updates.md#release-notes.

set -euo pipefail

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPOSITORY_DIRECTORY="$(cd "${SCRIPT_DIRECTORY}/../.." && pwd)"

if ! command -v bun >/dev/null 2>&1; then
  echo "Bun is required: https://bun.sh" >&2
  exit 1
fi
if [[ " $* " != *" --dry-run "* && " $* " != *" --skip-github "* ]] && ! command -v gh >/dev/null 2>&1; then
  echo "The GitHub CLI (gh) is required to create the GitHub release." >&2
  exit 1
fi

exec bun "${REPOSITORY_DIRECTORY}/webapp/packages/release-notes/src/announce.ts" "$@"
