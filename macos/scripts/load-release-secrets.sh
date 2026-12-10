#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# Loads the release workflow's secrets (.github/workflows/release-macos.yml) into
# the GitHub environments "release" and "release-announce". Run it on the release
# Mac, once and after rotating a credential. It reads files, the login Keychain
# and the local settings files, and pipes every value into `gh secret set` on
# standard input: nothing is printed, logged, written to the repository or passed
# on a command line. Each option loads one group; pass several at once.
#
#   ./scripts/load-release-secrets.sh \
#     --p12 ~/secure/developer-id.p12 \
#     --profile ~/Downloads/clemii_Developer_ID.provisionprofile \
#     --api-key ~/secure/AuthKey_ABC123.p8 --api-key-id ABC123 --api-issuer <issuer UUID> \
#     --sparkle --r2 --discord \
#     --app-key ~/secure/clemii-release.private-key.pem --app-client-id <client ID>
#
# See docs/operations/app-updates.md#release-from-a-tag for how to obtain each file.
set -euo pipefail

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPOSITORY_DIRECTORY="$(cd "${SCRIPT_DIRECTORY}/.." && pwd)"
REPOSITORY="${CLEMII_GITHUB_REPOSITORY:-decentralfreedom/clemii}"
P12="" PROFILE="" API_KEY="" API_KEY_ID="" API_ISSUER="" APP_KEY="" APP_CLIENT_ID=""
SPARKLE=0 R2=0 DISCORD=0

usage() {
  sed -n '5,19p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}
while [[ $# -gt 0 ]]; do
  case "$1" in
    --p12) P12="$2"; shift 2 ;;
    --profile) PROFILE="$2"; shift 2 ;;
    --api-key) API_KEY="$2"; shift 2 ;;
    --api-key-id) API_KEY_ID="$2"; shift 2 ;;
    --api-issuer) API_ISSUER="$2"; shift 2 ;;
    --sparkle) SPARKLE=1; shift ;;
    --r2) R2=1; shift ;;
    --discord) DISCORD=1; shift ;;
    --app-key) APP_KEY="$2"; shift 2 ;;
    --app-client-id) APP_CLIENT_ID="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done
if [[ -z "${P12}${PROFILE}${API_KEY}${APP_KEY}" && "${SPARKLE}${R2}${DISCORD}" == "000" ]]; then
  usage >&2
  exit 1
fi
command -v gh >/dev/null 2>&1 || { echo "The GitHub CLI (gh) is required." >&2; exit 1; }

# The environments are created by hand, so their protection is deliberate: the
# signing secrets never go into an environment that runs without an approval.
rules="$(gh api "repos/${REPOSITORY}/environments/release" --jq '[.protection_rules[].type] | join(" ")' 2>/dev/null)" || {
  echo "Create the release environment first (docs/operations/app-updates.md#release-from-a-tag)." >&2
  exit 1
}
if [[ " ${rules} " != *" required_reviewers "* ]]; then
  echo "The release environment has no required reviewer. Add yourself before loading signing secrets." >&2
  exit 1
fi
if [[ -n "${APP_KEY}" || "${DISCORD}" == "1" ]] && ! gh api "repos/${REPOSITORY}/environments/release-announce" --silent 2>/dev/null; then
  echo "Create the release-announce environment first (docs/operations/app-updates.md#release-from-a-tag)." >&2
  exit 1
fi

# A secret value arrives on standard input only.
secret() { gh secret set "$2" --env "$1" --repo "${REPOSITORY}"; }
require_file() { [[ -f "$1" ]] || { echo "File not found: $1" >&2; exit 1; }; }
loaded() { echo "Loaded $2 into the $1 environment."; }

if [[ -n "${P12}" ]]; then
  require_file "${P12}"
  # Only the Developer ID Application identity belongs here: export that one
  # certificate with its key from Keychain Access, never the whole keychain.
  # The release job refuses a file without the team's Developer ID Application identity.
  read -rsp "Password of ${P12}: " p12_password; echo
  [[ -n "${p12_password}" ]] || { echo "Export the .p12 with a password." >&2; exit 1; }
  base64 -i "${P12}" | secret release CLEMII_DEVELOPER_ID_P12_BASE64
  printf '%s' "${p12_password}" | secret release CLEMII_DEVELOPER_ID_P12_PASSWORD
  unset p12_password
  loaded release "the Developer ID certificate and its password"
fi

if [[ -n "${PROFILE}" ]]; then
  require_file "${PROFILE}"
  name="$(security cms -D -i "${PROFILE}" | plutil -extract Name raw -)"
  # Xcode's own profiles ("Mac Team Direct Provisioning Profile: ...") cannot be used
  # with manual signing; create a Developer ID profile in the developer portal.
  if [[ "${name}" == Mac\ Team* ]]; then
    echo "${PROFILE} is Xcode-managed (${name}). Create a Developer ID profile in the developer portal." >&2
    exit 1
  fi
  base64 -i "${PROFILE}" | secret release CLEMII_DEVELOPER_ID_PROFILE_BASE64
  loaded release "the Developer ID provisioning profile \"${name}\""
fi

if [[ -n "${API_KEY}" ]]; then
  require_file "${API_KEY}"
  [[ -n "${API_KEY_ID}" && -n "${API_ISSUER}" ]] || { echo "--api-key needs --api-key-id and --api-issuer." >&2; exit 1; }
  secret release CLEMII_NOTARY_API_KEY < "${API_KEY}"
  printf '%s' "${API_KEY_ID}" | secret release CLEMII_NOTARY_API_KEY_ID
  printf '%s' "${API_ISSUER}" | secret release CLEMII_NOTARY_API_ISSUER_ID
  loaded release "the App Store Connect API key for notarization"
fi

if [[ "${SPARKLE}" == "1" ]]; then
  # generate_keys -x exports the EdDSA key from the login Keychain (account behu.sh)
  # into a private temporary file, deleted again on exit.
  bin="${CLEMII_SPARKLE_BIN_DIRECTORY:-${CLEMII_DERIVED_DATA_PATH:-/tmp/hush-release}/SourcePackages/artifacts/sparkle/Sparkle/bin}"
  [[ -x "${bin}/generate_keys" ]] || { echo "Sparkle's generate_keys not found; build clemii once or set CLEMII_SPARKLE_BIN_DIRECTORY." >&2; exit 1; }
  directory="$(mktemp -d)"
  trap 'rm -rf "${directory}"' EXIT
  (umask 077 && "${bin}/generate_keys" --account "${CLEMII_SPARKLE_ACCOUNT:-behu.sh}" -x "${directory}/sparkle.key" >/dev/null)
  python3 "${SCRIPT_DIRECTORY}/check_sparkle_key.py" "${directory}/sparkle.key" "${REPOSITORY_DIRECTORY}/Clemii/Clemii/Info.plist"
  secret release CLEMII_SPARKLE_PRIVATE_KEY < "${directory}/sparkle.key"
  rm -f "${directory}/sparkle.key"
  loaded release "the Sparkle EdDSA private key"
fi

if [[ "${R2}" == "1" ]]; then
  file="${CLEMII_UPDATE_ENV_FILE:-${REPOSITORY_DIRECTORY}/.env.update.local}"
  require_file "${file}"
  # A subshell keeps the settings out of this shell.
  (
    set -a
    # shellcheck disable=SC1090
    source "${file}"
    set +a
    # shellcheck source=former-names.sh
    source "${SCRIPT_DIRECTORY}/former-names.sh"
    for name in CLEMII_R2_ENDPOINT AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
      [[ -n "${!name:-}" ]] || { echo "${file} does not set ${name}." >&2; exit 1; }
    done
    printf '%s' "${CLEMII_R2_ENDPOINT}" | secret release CLEMII_R2_ENDPOINT
    printf '%s' "${AWS_ACCESS_KEY_ID}" | secret release CLEMII_R2_ACCESS_KEY_ID
    printf '%s' "${AWS_SECRET_ACCESS_KEY}" | secret release CLEMII_R2_SECRET_ACCESS_KEY
    # The bucket name is public (it serves updates.clemii.com): a variable, not a secret.
    gh variable set CLEMII_R2_BUCKET --env release --repo "${REPOSITORY}" --body "${CLEMII_R2_BUCKET:-clemii}"
  )
  loaded release "the R2 endpoint and publishing token"
fi

if [[ "${DISCORD}" == "1" ]]; then
  file="${HOME}/.config/clemii/discord.env"
  require_file "${file}"
  (
    set -a
    # shellcheck disable=SC1090
    source "${file}"
    set +a
    [[ -n "${DISCORD_BOT_TOKEN:-}" && -n "${DISCORD_GUILD_ID:-}" ]] || { echo "${file} needs DISCORD_BOT_TOKEN and DISCORD_GUILD_ID." >&2; exit 1; }
    printf '%s' "${DISCORD_BOT_TOKEN}" | secret release-announce DISCORD_BOT_TOKEN
    printf '%s' "${DISCORD_GUILD_ID}" | secret release-announce DISCORD_GUILD_ID
    if [[ -n "${CLEMII_DISCORD_CHANGELOG_CHANNEL:-}" ]]; then
      gh variable set CLEMII_DISCORD_CHANGELOG_CHANNEL --env release-announce --repo "${REPOSITORY}" --body "${CLEMII_DISCORD_CHANGELOG_CHANNEL}"
    fi
  )
  loaded release-announce "the Discord bot token and server"
fi

if [[ -n "${APP_KEY}" ]]; then
  require_file "${APP_KEY}"
  [[ -n "${APP_CLIENT_ID}" ]] || { echo "--app-key needs --app-client-id." >&2; exit 1; }
  secret release-announce CLEMII_RELEASE_APP_PRIVATE_KEY < "${APP_KEY}"
  # The client ID is public; setting it switches on the website pull request.
  gh variable set CLEMII_RELEASE_APP_CLIENT_ID --env release-announce --repo "${REPOSITORY}" --body "${APP_CLIENT_ID}"
  loaded release-announce "the release App's private key and client ID"
fi
