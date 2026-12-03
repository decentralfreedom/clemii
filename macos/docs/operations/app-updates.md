# clemii app updates with Sparkle and Cloudflare R2

clemii uses one direct-distribution pipeline from private alpha testing through
notarized production releases:

The supported hardware is Apple Silicon (arm64), on macOS 15 or later. Intel
Macs are not supported by clemii's local AI stack. The transcription target is an
8 GB Mac. For clemii Assistant, recommend 16 GB unified memory without imposing a
16 GB minimum or preventing setup on 8 GB. Actual 8 GB performance still needs
hardware validation; do not present the target as a completed benchmark.

Sparkle 2.9+ generates an `arm64` hardware requirement from the app executable.
The packaging script verifies that metadata before publishing. Any upgrade
path from an older Sparkle client needs separate compatibility review.

```text
Xcode Release archive
  -> Developer ID export
  -> local preflight and review (default stopping point)
  -> explicitly requested Apple notarization and stapling
  -> Sparkle EdDSA-signed ZIP and appcast
  -> Cloudflare R2
  -> https://updates.clemii.com (and updates.behu.sh for builds released before it)
```

The Sparkle public key stays stable. clemii has its own bundle identifier
(`com.decentralfreedom.clemii`) and update origin, so hush installs do not
update into clemii; install clemii instead.
Public packaging and publishing require successful postflight checks. See
[Developer ID distribution](notarization.md) for the strategy and source review.

## Cloudflare setup

### 1. Create the bucket

1. Open **Cloudflare Dashboard > Storage & databases > R2**.
2. Create the dedicated public update bucket. The current production bucket is
   named `clemii`.
3. Open the bucket, then **Settings > Public access > Custom Domains**.
4. Select **Connect Domain** and enter `updates.clemii.com`. `updates.behu.sh`
   stays connected as well: builds released before clemii read their feed there.
5. Confirm the connection. Cloudflare creates the required DNS record and
   serves the bucket through its CDN.

Do not point `updates.clemii.com` at Coolify. `clemii.com` points at the
Coolify web service, while `updates.clemii.com` points directly at R2.

After the first publish, these URLs become public:

```text
https://updates.clemii.com/alpha/appcast.xml
https://updates.clemii.com/alpha/clemii-<version>-<channel>-build.<build>.zip
https://updates.clemii.com/downloads/hush-latest.dmg
```

### 2. Create a publishing token

1. In R2, select **Manage R2 API Tokens**.
2. Create a token with **Object Read & Write**.
3. Scope it only to the `clemii` update bucket.
4. Save its Access Key ID, Secret Access Key, and S3 endpoint in a password
   manager. The secret is shown only once.

Never put these values in Git, the app bundle, R2, or Coolify. They are build
machine or CI secrets only. The running proof service does not need access to
the update bucket.

Cloudflare's custom domain makes the complete bucket public. Do not connect
`updates.clemii.com` to a bucket used for encrypted proof objects or any other
application data. Keep the `clemii` bucket dedicated to public release artifacts
even when other application objects are encrypted.

## Build-machine setup

Install the AWS CLI once:

```sh
brew install awscli
```

Create the ignored local release environment once:

```sh
cp .env.update.example .env.update.local
chmod 600 .env.update.local
```

Fill `.env.update.local` with the S3 endpoint and the scoped R2 API-token
credentials. `publish-update-r2.sh` loads this file automatically. CI can use
secret environment variables without creating this file. Select a different
file with `CLEMII_UPDATE_ENV_FILE`, or set it to a nonexistent path when every
value comes from the CI environment.

The endpoint contains the Cloudflare account ID only. Do not append the bucket
name:

```dotenv
CLEMII_R2_ENDPOINT=https://ACCOUNT_ID.r2.cloudflarestorage.com
CLEMII_R2_BUCKET=clemii
AWS_ACCESS_KEY_ID=YOUR_R2_ACCESS_KEY_ID
AWS_SECRET_ACCESS_KEY=YOUR_R2_SECRET_ACCESS_KEY
AWS_DEFAULT_REGION=auto
```

The AWS CLI is used deliberately because R2 implements the standard S3 API and
the release workflow needs reliable sync, metadata, cache-control, and upload
ordering. Wrangler remains useful for Cloudflare infrastructure management,
but it is not the artifact transport for this pipeline.

Do not copy these secrets into Coolify. Coolify needs only the public download
URL at web-build time. The proof service and website receive no permission to
publish releases, which keeps a web-service compromise outside the software
update trust boundary.

Sparkle's private EdDSA key is stored in the macOS Keychain under the account
`behu.sh`. It must be backed up securely before moving release automation to a
new Mac:

```sh
SPARKLE_BIN=/tmp/hush-release/SourcePackages/artifacts/sparkle/Sparkle/bin
"$SPARKLE_BIN/generate_keys" --account behu.sh -x /secure/offline/Clemii-Sparkle.key
```

The exported file is equivalent to a release-signing password. Never commit or
upload it to R2.

## Publish an alpha

### Release identity

clemii keeps Apple's numeric bundle requirements separate from human prerelease
labels and Sparkle ordering:

| Purpose | Source | Example |
| --- | --- | --- |
| Product milestone | `MARKETING_VERSION` / `CFBundleShortVersionString` | `0.1.0` |
| Tester maturity | `CLEMII_RELEASE_SLUG` / `ClemiiReleaseSlug` | `alpha.1` |
| Update order | `CURRENT_PROJECT_VERSION` / `CFBundleVersion` | `10` |

Together these identify the release as `0.1.0-alpha.1 (10)`. Artifacts use the
same identity, for example
`hush-0.1.0-alpha.2-build.11.dmg`. A matching source tag is
`v0.1.0-alpha.1`.

Every build distributed to a tester is an immutable release. Increment both
the prerelease sequence and the globally monotonic build number, even when
shipping several fixes per week:

```text
0.1.0-alpha.1 (10)
0.1.0-alpha.2 (11)
0.1.0-alpha.3 (12)
0.1.0-beta.1  (13)
0.1.0-rc.1    (14)
0.1.0         (15)
```

Use a new `0.MINOR.0` milestone for a substantial pre-1.0 product capability.
After 1.0, use `MAJOR.MINOR.PATCH`: patch for compatible fixes, minor for
compatible features, and major for an intentionally incompatible product or
data-contract change. Commit volume and whether code was written by a human or
an AI assistant never affect the version. User-visible compatibility does.

Apple requires the short version and build fields to remain numeric. The
prerelease label therefore stays in clemii's own build setting and artifact
names, while Sparkle compares the strictly increasing numeric build.

The publisher downloads the live appcast and refuses any build that is not
higher than the latest public build. It also refuses malformed prerelease
labels and a DMG whose filename disagrees with the embedded bundle identity.
This prevents retries or parallel release work from replacing an immutable
tester build.

The current public alpha is `0.1.0-alpha.13 (22)`: a selected clemii message
opens in the composer again. Alpha.12 (21) brought the one-sheet composer and
the Verified Messages display name saved as you type. Alpha.11 (20) kept secrets
only in the data protection keychain, so macOS no longer asks for the login password. Alpha.10
(19) was the first clemii build: the app's new name, bundle identifier and icon,
the assistant's voice set up on M5 Macs and meetings on the day named. hush builds
(18 and older) see clemii updates as informational, with a link to clemii.com,
and install nothing; every clemii publish keeps that for builds below 19
(`package-update.sh`). Alpha.9 made
the assistant switch also stop ⌃ Fn and let local models leave memory while no
switched-on feature uses them. Alpha.8 made the assistant say it is an AI, talk in English and start with
⌃ Fn on the ChatGPT plan; alpha.7 added vocabulary taught by voice, Live Write's app list and the optional ChatGPT
plan; alpha.6 made the persona editor follow Light and Dark mode; alpha.5
restored the Finder layout; alpha.4 was the first notarized download. The next
tester release must use a build number greater than 22.

### Release notes

Every release has one notes file, `release-notes/<version>.md`, written before
the release is packaged. [Its README](../../release-notes/README.md) describes the
format, and the website's CI job rejects a malformed file. The same file feeds
four places:

1. **Update dialog.** `package-update.sh` (run by `publish-update-r2.sh`) renders
   the notes of the app's `<version>-<slug>` beside the archive. Sparkle shows the
   title, summary and sections before the user installs. The script refuses a
   release without notes or with notes for another build. The appcast links to
   the full history at clemii.com/releases (`--full-release-notes-url`).
   `CLEMII_RELEASE_NOTES_FILE` replaces the rendered notes with a ready Markdown
   file. Packaging needs Bun and `bun install` in `webapp`.
2. **Website.** Write `published: false` until the immutable download is
   published and verified, then set `published: true`, run
   `bun run releases:generate` in `webapp/apps/web` and merge. The same pull
   request moves the current-download checks in `webapp/apps/web/tests/landing.spec.ts`
   (DMG name, `/releases/latest`, build) and the current release in
   `private-alpha-download.md` to the new release. The deploy lists the release
   at `/releases/<version>`.
3. **GitHub** and 4. **Discord**, once the website lists the release:

```sh
./scripts/announce-release.sh 0.1.0-alpha.11 --dry-run   # prints what it would send
./scripts/announce-release.sh 0.1.0-alpha.11
```

The script tags the build's commit
(`$CLEMII_RELEASE_DIRECTORY/reports/source-revision.txt` from `build-dmg.sh`, or
`--target <commit>`), which must be on `main`. It creates the GitHub release
`v<version>` (a prerelease for alpha, beta and rc) with the notes and a link to
the release page, followed by GitHub's generated developer notes since the
previous release's tag (categories in `.github/release.yml`; pull requests are
labelled from their Conventional Commit titles). It then posts one embed to the
Discord #changelog announcement channel as the clemii bot, with the release's
picture, and publishes it to following servers. Discord settings come from
`~/.config/clemii/discord.env` (`DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, and
optionally `CLEMII_DISCORD_CHANGELOG_CHANNEL`, else the channel named
`changelog`). Running it again updates the GitHub release and the bot's earlier
post instead of making new ones. `--skip-github` or `--skip-discord` leaves one
out. Releases before alpha.11 have no tags.

Alpha.8 is the first release whose notes Sparkle shows. Alpha.11's update dialog
still used a hand-written file; the next release is the first packaged from
`release-notes/`.

If downloading the existing channel from R2 fails with `IncompleteRead`, the
AWS CLI's parallel ranged downloads broke on a slow line. Nothing is uploaded
before that step, so rerun with a release-only config instead of changing
`~/.aws`: `AWS_CONFIG_FILE` pointing at a file whose `[default]` section sets
`s3 = max_concurrent_requests = 2, multipart_chunksize = 32MB`, plus
`AWS_RETRY_MODE=standard AWS_MAX_ATTEMPTS=10`. Alpha.8 and alpha.9 published this way.

Build a signed candidate app and DMG for local review. This does not submit to
Apple or publish anything:

```sh
./scripts/build-dmg.sh
```

The outputs are `artifacts/release/export/clemii.app` and a versioned DMG under
`artifacts/release/dist`. Reports and build logs are under
`artifacts/release/reports`. The script refuses to overwrite an existing export;
use a new `CLEMII_RELEASE_DIRECTORY` for another candidate. Set
`CLEMII_TRUST_PINNED_BUILD_TOOLS=1` only after reviewing the pinned Swift macro and
build-plugin packages when Xcode's interactive trust validation is unavailable.
Release packaging requires a logged-in macOS desktop and Finder automation so
`create-dmg` can save the window background, icon positions and size. Packaging
and publishing verify the layout assets and the embedded app's release identity.
Open the final DMG in Finder to review the drag-and-drop layout before submission.
`CLEMII_DMG_HEADLESS=1` is allowed only with `release-dmg.sh --local`; those plain
development images cannot pass the public publisher's layout check.

Package, sign, and publish the Sparkle update. Pass the DMG path to also update
the stable website download URL:

```sh
CLEMII_RELEASE_DIRECTORY="artifacts/release-alpha6" \
CLEMII_DMG_PATH="artifacts/release-alpha6/final/hush-0.1.0-alpha.6-build.15.dmg" \
  ./scripts/publish-update-r2.sh
```

Each run stages a fresh mirror of the published channel under the release
directory (`updates.XXXXXX/<channel>`), so files Sparkle moved to `old_updates/`
in an earlier release never collide with the next one. The publisher performs
the safe order:

1. Downloads the existing alpha appcast and archives for delta generation.
2. Creates a metadata-preserving ZIP with `ditto`.
3. Signs the archive and appcast using the Keychain EdDSA key.
4. Uploads versioned archives and delta updates with immutable caching.
5. Uploads `appcast.xml` last with revalidation caching.
6. Optionally uploads both a versioned DMG and `hush-latest.dmg`.

Verify production after publishing:

```sh
./scripts/verify-update-feed.sh
```

Then publish the release on the website and announce it
([Release notes](#release-notes)).

## Local update development

Packaging a notarized app and generating an appcast do not require R2:

```sh
./scripts/package-update.sh \
  artifacts/release/export/clemii.app \
  /tmp/hush-local-updates/alpha

cd /tmp/hush-local-updates
python3 -m http.server 8088
```

Build a local development app against that feed. Its `alpha.1-local` identity
and unnotarized signature deliberately cannot enter the public packaging path:

```sh
CLEMII_UPDATE_FEED_URL=http://127.0.0.1:8088/alpha/appcast.xml \
  ./scripts/build-local-dmg.sh
```

Sparkle is intentionally not started in Debug builds. This prevents a local
development build from replacing itself with an alpha distribution build.

## Submit a reviewed candidate

The updater itself does not change. Configure Xcode signing and store notary
credentials once:

```sh
xcrun notarytool store-credentials HushNotary --team-id 3A22UK7C9L
```

Only after reviewing the candidate, opt in to submission. Submit the final DMG
once; Apple checks the nested app too. Use a new output path so the reviewed
candidate remains available:

```sh
export CLEMII_NOTARIZE=1
export CLEMII_NOTARY_KEYCHAIN_PROFILE=HushNotary
./scripts/release-dmg.sh --app artifacts/release/export/clemii.app \
  --output artifacts/release/final/hush-0.1.0-alpha.4-build.13.dmg
```

Use the actual version, slug and build number in the filename. For another
developer team, set `CLEMII_DEVELOPMENT_TEAM` before building; the default is clemii's
team. Signing follows Xcode's direct distribution: the archive and the Developer ID
export use automatic signing with `-allowProvisioningUpdates`, so Xcode picks the
Developer ID Application certificate and creates or renews the provisioning profile
that authorises the keychain access group (`Clemii/Clemii-Team.entitlements`). This needs
the team's Apple Account signed in under Xcode > Settings > Accounts on the release
Mac.

Submission IDs, Apple logs and postflight reports stay in
`artifacts/notarization` (override with `CLEMII_NOTARY_REPORTS`). Waiting defaults
to 15 minutes (`CLEMII_NOTARY_TIMEOUT`). A timeout does not cancel Apple's work.
Resume the unchanged artifact with `--resume SUBMISSION_ID`; do not rebuild or
upload it again. An invalid submission requires inspecting Apple's log and
fixing the candidate before a new submission.

The pipeline notarizes and staples the DMG, then staples the exported app with
its ticket from that same submission before creating the Sparkle archive. There
is no separate app submission. Sparkle still verifies its own EdDSA signature,
providing an independent update-chain guarantee.

## Tester experience

- clemii checks for alpha updates automatically.
- Updates download in the background after the tester opts into automatic
  updates.
- Sparkle presents native macOS update UI and lets the tester choose the
  relaunch moment.
- **Check for Updates...** in the clemii menu-bar panel remains the manual fallback.
- An active session is never force-restarted.

Public installers must pass the notarized distribution path. Test the downloaded
DMG on a clean Mac, including an offline launch after stapling. Existing local
Gatekeeper approvals can mask problems; a build-machine launch alone is not
that test. Do not instruct testers to remove quarantine.
