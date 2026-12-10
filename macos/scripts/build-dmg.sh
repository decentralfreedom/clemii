#!/usr/bin/env bash
# Developer ID distribution. Use build-local-dmg.sh for local development.
set -euo pipefail
# shellcheck source=former-names.sh
source "$(dirname "${BASH_SOURCE[0]}")/former-names.sh"

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPOSITORY_DIRECTORY="$(cd "${SCRIPT_DIRECTORY}/.." && pwd)"
DERIVED_DATA_DIRECTORY="${CLEMII_DERIVED_DATA_PATH:-/tmp/hush-release}"
RELEASE_DIRECTORY="${CLEMII_RELEASE_DIRECTORY:-${REPOSITORY_DIRECTORY}/artifacts/release}"
TEAM="${CLEMII_DEVELOPMENT_TEAM:-3A22UK7C9L}"
APP_PATH="${RELEASE_DIRECTORY}/export/clemii.app"
export CLEMII_DEVELOPMENT_TEAM="${TEAM}"
# The notarytool Keychain profile on the release Mac: a stored credential, so it keeps its name (docs/reference/former-name.md).
export CLEMII_NOTARY_KEYCHAIN_PROFILE="${CLEMII_NOTARY_KEYCHAIN_PROFILE:-HushNotary}"

if [[ $# -gt 1 || ! "${CLEMII_NOTARIZE:-0}" =~ ^[01]$ ]]; then
  echo "Usage: $0 [output.dmg]. Submission requires explicit CLEMII_NOTARIZE=1." >&2
  exit 1
fi
# The release's identity comes from its tag and its notes (release-notes/<version>.md),
# never from the project file, which keeps development placeholders (build 1, slug dev).
if [[ -n "${CLEMII_RELEASE_TAG:-}" ]]; then
  if ! command -v bun >/dev/null 2>&1; then
    echo "Bun reads the release notes; install it (https://bun.sh) and run bun install in webapp." >&2
    exit 1
  fi
  IDENTITY="$(bun "${SCRIPT_DIRECTORY}/../../webapp/packages/release-notes/src/cli.ts" release "${CLEMII_RELEASE_TAG}")"
  identity() { sed -n "s/^$1=//p" <<< "${IDENTITY}"; }
  CLEMII_MARKETING_VERSION="$(identity marketing_version)"
  CLEMII_BUILD_NUMBER="$(identity build)"
  CLEMII_RELEASE_SLUG="$(identity slug)"
  CLEMII_RELEASE_CHANNEL="$(identity channel)"
  echo "Building ${CLEMII_RELEASE_TAG}: ${CLEMII_MARKETING_VERSION}${CLEMII_RELEASE_SLUG:+ ${CLEMII_RELEASE_SLUG}} (build ${CLEMII_BUILD_NUMBER})"
elif [[ "${CLEMII_NOTARIZE:-0}" == "1" && -z "${CLEMII_BUILD_NUMBER:-}" ]]; then
  echo "Name the release: CLEMII_RELEASE_TAG=v<version> (its notes give the build)." >&2
  exit 1
fi
if [[ -e "${RELEASE_DIRECTORY}/Clemii.xcarchive" || -e "${RELEASE_DIRECTORY}/export" ]]; then
  echo "Release output already exists. Resume notarization or choose a new CLEMII_RELEASE_DIRECTORY." >&2
  exit 1
fi
mkdir -p "${RELEASE_DIRECTORY}/reports"
cd "${REPOSITORY_DIRECTORY}"
git rev-parse HEAD > "${RELEASE_DIRECTORY}/reports/source-revision.txt"
git diff --binary HEAD > "${RELEASE_DIRECTORY}/reports/source-changes.patch"
xcodebuild -version > "${RELEASE_DIRECTORY}/reports/xcode-version.txt"
cp Clemii/Clemii.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved \
  "${RELEASE_DIRECTORY}/reports/Package.resolved"
cp "${SCRIPT_DIRECTORY}/DeveloperID-ExportOptions.plist" "${RELEASE_DIRECTORY}/ExportOptions.plist"
/usr/libexec/PlistBuddy -c "Set :teamID ${TEAM}" "${RELEASE_DIRECTORY}/ExportOptions.plist"

# Signing. By default, Xcode's automatic signing with the Apple Account signed in to
# Xcode on the release Mac. CI has no account: CLEMII_PROVISIONING_PROFILE names an
# installed Developer ID provisioning profile, and the build signs manually with the
# Developer ID Application certificate in its keychain. The project applies the profile
# and the team entitlements to the app target only; package targets take neither.
if [[ -n "${CLEMII_PROVISIONING_PROFILE:-}" ]]; then
  SIGNING_ARGUMENTS=(CODE_SIGN_STYLE=Manual "CODE_SIGN_IDENTITY=Developer ID Application" DEVELOPMENT_TEAM="${TEAM}"
    CLEMII_CODE_SIGN_ENTITLEMENTS=Clemii/Clemii-Team.entitlements CLEMII_PROVISIONING_PROFILE="${CLEMII_PROVISIONING_PROFILE}")
  PROVISIONING_ARGUMENTS=()
  /usr/libexec/PlistBuddy -c "Set :signingStyle manual" \
    -c "Add :signingCertificate string Developer ID Application" \
    -c "Add :provisioningProfiles dict" \
    -c "Add :provisioningProfiles:com.decentralfreedom.clemii string ${CLEMII_PROVISIONING_PROFILE}" \
    "${RELEASE_DIRECTORY}/ExportOptions.plist"
else
  SIGNING_ARGUMENTS=(CODE_SIGN_STYLE=Automatic DEVELOPMENT_TEAM="${TEAM}" CODE_SIGN_ENTITLEMENTS=Clemii/Clemii-Team.entitlements)
  PROVISIONING_ARGUMENTS=(-allowProvisioningUpdates)
fi

RELEASE_ARGUMENTS=()
# Set, even to empty, overrides the project: a stable release has no slug or channel.
[[ -z "${CLEMII_RELEASE_CHANNEL+set}" ]] || RELEASE_ARGUMENTS+=(CLEMII_RELEASE_CHANNEL="${CLEMII_RELEASE_CHANNEL}")
[[ -z "${CLEMII_RELEASE_SLUG+set}" ]] || RELEASE_ARGUMENTS+=(CLEMII_RELEASE_SLUG="${CLEMII_RELEASE_SLUG}")
[[ -z "${CLEMII_MARKETING_VERSION:-}" ]] || RELEASE_ARGUMENTS+=(MARKETING_VERSION="${CLEMII_MARKETING_VERSION}")
[[ -z "${CLEMII_BUILD_NUMBER:-}" ]] || RELEASE_ARGUMENTS+=(CURRENT_PROJECT_VERSION="${CLEMII_BUILD_NUMBER}")
# Explicit trust in reviewed pinned packages, never global Xcode defaults.
TRUST_ARGUMENTS=()
if [[ "${CLEMII_TRUST_PINNED_BUILD_TOOLS:-0}" == "1" ]]; then
  TRUST_ARGUMENTS+=(-skipMacroValidation -skipPackagePluginValidation)
fi

xcodebuild -project Clemii/Clemii.xcodeproj -scheme Clemii -configuration Release \
  -destination 'generic/platform=macOS' -derivedDataPath "${DERIVED_DATA_DIRECTORY}" \
  -onlyUsePackageVersionsFromResolvedFile ${TRUST_ARGUMENTS[@]+"${TRUST_ARGUMENTS[@]}"} \
  ${PROVISIONING_ARGUMENTS[@]+"${PROVISIONING_ARGUMENTS[@]}"} "${SIGNING_ARGUMENTS[@]}" \
  ARCHS=arm64 ONLY_ACTIVE_ARCH=NO \
  CLEMII_PROOF_SERVICE_URL="${CLEMII_PROOF_SERVICE_URL:-https://clemii.com}" \
  CLEMII_PROOF_SHORT_URL="${CLEMII_PROOF_SHORT_URL:-https://clemii.com/s/}" \
  CLEMII_UPDATE_FEED_URL="${CLEMII_UPDATE_FEED_URL:-https://updates.clemii.com/alpha/appcast.xml}" \
  ${RELEASE_ARGUMENTS[@]+"${RELEASE_ARGUMENTS[@]}"} archive -archivePath "${RELEASE_DIRECTORY}/Clemii.xcarchive" \
  2>&1 | tee "${RELEASE_DIRECTORY}/reports/archive.log"

# Xcode's direct-distribution export: automatic signing picks the Developer ID certificate
# and creates or renews the Developer ID provisioning profile the keychain group needs.
# Manual signing (CI) uses the named profile instead.
xcodebuild -exportArchive ${PROVISIONING_ARGUMENTS[@]+"${PROVISIONING_ARGUMENTS[@]}"} -archivePath "${RELEASE_DIRECTORY}/Clemii.xcarchive" \
  -exportOptionsPlist "${RELEASE_DIRECTORY}/ExportOptions.plist" \
  -exportPath "${RELEASE_DIRECTORY}/export" \
  2>&1 | tee "${RELEASE_DIRECTORY}/reports/export.log"
python3 "${SCRIPT_DIRECTORY}/check_assistant_release.py" "${APP_PATH}/Contents/MacOS/clemii"
python3 "${SCRIPT_DIRECTORY}/check_distribution.py" "${APP_PATH}" \
  --report "${RELEASE_DIRECTORY}/reports/app-preflight.json"
# Submit the outermost distribution container once; Apple also checks its app.
DMG_ARGUMENTS=(--app "${APP_PATH}")
[[ $# == 0 ]] || DMG_ARGUMENTS+=(--output "$1")
"${SCRIPT_DIRECTORY}/release-dmg.sh" "${DMG_ARGUMENTS[@]}"
if [[ "${CLEMII_NOTARIZE:-0}" == "0" ]]; then
  echo "Local candidate prepared. Nothing submitted to Apple or published."
fi
