#!/usr/bin/env bash

set -euo pipefail
# shellcheck source=former-names.sh
source "$(dirname "${BASH_SOURCE[0]}")/former-names.sh"

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_PATH="${1:-${CLEMII_RELEASE_DIRECTORY:-${SCRIPT_DIRECTORY}/../artifacts/release}/export/clemii.app}"
OUTPUT_DIRECTORY="${2:-${SCRIPT_DIRECTORY}/../artifacts/updates/alpha}"
UPDATE_ORIGIN="${CLEMII_UPDATE_ORIGIN:-https://updates.clemii.com}"
UPDATE_CHANNEL="${CLEMII_UPDATE_CHANNEL:-alpha}"
# The Keychain account holding the Sparkle EdDSA key: a stored name, not an address. Keep it.
SPARKLE_ACCOUNT="${CLEMII_SPARKLE_ACCOUNT:-behu.sh}"
# CI has no login Keychain: CLEMII_SPARKLE_KEY_FILE names the exported private key
# (generate_keys -x) instead, and the Keychain is not read.
if [[ -n "${CLEMII_SPARKLE_KEY_FILE:-}" ]]; then
  [[ -f "${CLEMII_SPARKLE_KEY_FILE}" ]] || { echo "Sparkle key file not found: ${CLEMII_SPARKLE_KEY_FILE}" >&2; exit 1; }
  SPARKLE_KEY_ARGUMENTS=(--ed-key-file "${CLEMII_SPARKLE_KEY_FILE}")
else
  SPARKLE_KEY_ARGUMENTS=(--account "${SPARKLE_ACCOUNT}")
fi
SPARKLE_BIN_DIRECTORY="${CLEMII_SPARKLE_BIN_DIRECTORY:-}"

if [[ ! -d "${APP_PATH}" ]]; then
  echo "App bundle not found: ${APP_PATH}" >&2
  exit 1
fi

python3 "${SCRIPT_DIRECTORY}/check_distribution.py" "${APP_PATH}" --phase postflight
# The Keychain key is the one clemii was always signed with; a key file could be any key.
if [[ -n "${CLEMII_SPARKLE_KEY_FILE:-}" ]]; then
  python3 "${SCRIPT_DIRECTORY}/check_sparkle_key.py" "${CLEMII_SPARKLE_KEY_FILE}" "${APP_PATH}"
fi

INFO_PLIST="${APP_PATH}/Contents/Info.plist"
BUNDLE_IDENTIFIER="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "${INFO_PLIST}")"
VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "${INFO_PLIST}")"
BUILD="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "${INFO_PLIST}")"
RELEASE_SLUG="$(/usr/libexec/PlistBuddy -c 'Print :ClemiiReleaseSlug' "${INFO_PLIST}" 2>/dev/null || true)"

if [[ "${BUNDLE_IDENTIFIER}" != "com.decentralfreedom.clemii" ]]; then
  echo "Refusing to publish unexpected bundle identifier: ${BUNDLE_IDENTIFIER}" >&2
  exit 1
fi
if ! [[ "${BUILD}" =~ ^[0-9]+$ ]]; then
  echo "CFBundleVersion must be an increasing integer, found: ${BUILD}" >&2
  exit 1
fi
if [[ -n "${RELEASE_SLUG}" ]] && ! [[ "${RELEASE_SLUG}" =~ ^(alpha|beta|rc)\.[1-9][0-9]*$ ]]; then
  echo "ClemiiReleaseSlug must be alpha.N, beta.N, rc.N, or empty for stable releases; found: ${RELEASE_SLUG}" >&2
  exit 1
fi

if [[ -z "${SPARKLE_BIN_DIRECTORY}" ]]; then
  DERIVED_DATA_DIRECTORY="${CLEMII_DERIVED_DATA_PATH:-/tmp/hush-release}"
  CANDIDATE="${DERIVED_DATA_DIRECTORY}/SourcePackages/artifacts/sparkle/Sparkle/bin"
  if [[ -x "${CANDIDATE}/generate_appcast" ]]; then
    SPARKLE_BIN_DIRECTORY="${CANDIDATE}"
  fi
fi
if [[ ! -x "${SPARKLE_BIN_DIRECTORY}/generate_appcast" ]]; then
  echo "Sparkle tools not found. Build clemii once or set CLEMII_SPARKLE_BIN_DIRECTORY." >&2
  exit 1
fi

mkdir -p "${OUTPUT_DIRECTORY}"
SUFFIX="${RELEASE_SLUG:+-${RELEASE_SLUG}}"
ARCHIVE_NAME="clemii-${VERSION}${SUFFIX}-build.${BUILD}.zip"
ARCHIVE_PATH="${OUTPUT_DIRECTORY}/${ARCHIVE_NAME}"
rm -f "${ARCHIVE_PATH}"
ditto -c -k --sequesterRsrc --keepParent "${APP_PATH}" "${ARCHIVE_PATH}"

# Sparkle shows the Markdown file named like the archive in its update dialog. It
# comes from the release's notes, macos/release-notes/<version>.md (checked and
# rendered by webapp/packages/release-notes); CLEMII_RELEASE_NOTES_FILE replaces
# it with a ready Markdown file. A release without notes is not packaged.
RELEASE_NOTES_PATH="${ARCHIVE_PATH%.*}.md"
if [[ -n "${CLEMII_RELEASE_NOTES_FILE:-}" ]]; then
  if [[ ! -f "${CLEMII_RELEASE_NOTES_FILE}" ]]; then
    echo "Release notes file not found: ${CLEMII_RELEASE_NOTES_FILE}" >&2
    exit 1
  fi
  cp "${CLEMII_RELEASE_NOTES_FILE}" "${RELEASE_NOTES_PATH}"
else
  if ! command -v bun >/dev/null 2>&1; then
    echo "Bun renders the release notes; install it (https://bun.sh) and run bun install in webapp." >&2
    exit 1
  fi
  bun "${SCRIPT_DIRECTORY}/../../webapp/packages/release-notes/src/cli.ts" \
    sparkle "${VERSION}${SUFFIX}" "${RELEASE_NOTES_PATH}" --build "${BUILD}"
fi

# The feed began as hush's, and generate_appcast keeps an existing feed's channel
# title. Name the channel clemii in the input feed; nothing edits the generated one.
APPCAST_PATH="${OUTPUT_DIRECTORY}/appcast.xml"
if [[ -f "${APPCAST_PATH}" ]]; then
  python3 - "${APPCAST_PATH}" <<'PYTHON'
import re, sys
path = sys.argv[1]
with open(path, encoding="utf-8") as feed:
    text = feed.read()
renamed = re.sub(r"(<channel>\s*<title>)[^<]*(</title>)", r"\1clemii\2", text, count=1)
if renamed != text:
    with open(path, "w", encoding="utf-8") as feed:
        feed.write(renamed)
PYTHON
fi

# hush (builds 18 and older) reads this channel too and shares the EdDSA key, so Sparkle
# would install clemii over hush.app under the old name. For those builds every clemii
# update is informational: Sparkle shows it with the link and installs nothing.
FIRST_CLEMII_BUILD=19
"${SPARKLE_BIN_DIRECTORY}/generate_appcast" \
  "${SPARKLE_KEY_ARGUMENTS[@]}" \
  --download-url-prefix "${UPDATE_ORIGIN%/}/${UPDATE_CHANNEL}/" \
  --link "https://clemii.com" \
  --full-release-notes-url "https://clemii.com/releases" \
  --informational-update-versions "<${FIRST_CLEMII_BUILD}" \
  --maximum-versions 3 \
  --maximum-deltas 3 \
  --delta-compression lzfse \
  -o "${APPCAST_PATH}" \
  "${OUTPUT_DIRECTORY}"

CHANNEL_TITLE="$(xmllint --xpath "string(/rss/channel/title)" "${APPCAST_PATH}")"
if [[ "${CHANNEL_TITLE}" != "clemii" ]]; then
  echo "Generated appcast names its channel '${CHANNEL_TITLE}', not clemii; refusing to publish." >&2
  exit 1
fi
INFORMATIONAL_BELOW="$(xmllint --xpath "string(//*[local-name()='item'][*[local-name()='version' and text()='${BUILD}']]/*[local-name()='informationalUpdate']/*[local-name()='belowVersion'])" "${APPCAST_PATH}")"
if [[ "${INFORMATIONAL_BELOW}" != "${FIRST_CLEMII_BUILD}" ]]; then
  echo "Build ${BUILD} is not informational for hush builds below ${FIRST_CLEMII_BUILD}; refusing to publish." >&2
  exit 1
fi
# Sparkle 2.9+ infers this from the arm64 app. Verify the generated metadata
# rather than editing an automatically generated appcast after signing.
HARDWARE_REQUIREMENT="$(xmllint --xpath "string(//*[local-name()='item'][*[local-name()='version' and text()='${BUILD}']]/*[local-name()='hardwareRequirements'])" "${APPCAST_PATH}")"
if [[ "${HARDWARE_REQUIREMENT}" != "arm64" ]]; then
  echo "Generated appcast must restrict this update to Apple Silicon." >&2
  exit 1
fi
ARCHIVE_URL="$(xmllint --xpath "string(//*[local-name()='item'][*[local-name()='version' and text()='${BUILD}']]/*[local-name()='enclosure']/@url)" "${APPCAST_PATH}")"
ARCHIVE_SIGNATURE="$(xmllint --xpath "string(//*[local-name()='item'][*[local-name()='version' and text()='${BUILD}']]/*[local-name()='enclosure']/@*[local-name()='edSignature'])" "${APPCAST_PATH}")"
if [[ -z "${ARCHIVE_URL}" || -z "${ARCHIVE_SIGNATURE}" ]]; then
  echo "Generated appcast is missing the signed enclosure for build ${BUILD}" >&2
  exit 1
fi
if [[ "$(basename "${ARCHIVE_URL}")" != "${ARCHIVE_NAME}" ]]; then
  echo "Generated appcast points to an unexpected archive: ${ARCHIVE_URL}" >&2
  exit 1
fi
"${SPARKLE_BIN_DIRECTORY}/sign_update" \
  "${SPARKLE_KEY_ARGUMENTS[@]}" \
  --verify "${ARCHIVE_PATH}" \
  "${ARCHIVE_SIGNATURE}"

echo "Packaged signed Sparkle update:"
echo "  ${ARCHIVE_PATH}"
echo "  ${OUTPUT_DIRECTORY}/appcast.xml"
