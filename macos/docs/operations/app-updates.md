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
Tag v<version> on main, approved once
  -> Xcode Release archive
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

A release is a tag: [Release from a tag](#release-from-a-tag) builds, notarizes,
publishes, lists and announces it in GitHub Actions. The scripts below are the
steps it runs, and [the manual release](#manual-release-the-fallback) runs them
on the release Mac when the workflow cannot.

## Cloudflare setup

### 1. Create the bucket

1. Open **Cloudflare Dashboard > Storage & databases > R2**.
2. Create the dedicated public update bucket. The current production bucket is
   named `hush` (it predates the rename; the `CLEMII_R2_BUCKET` variable says so).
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
https://updates.clemii.com/downloads/clemii-<version>-<channel>-build.<build>.dmg
```

Every published file keeps its name and content for good. There is no file whose
content changes under a fixed name except `appcast.xml`, which Sparkle fetches
whole. A link to "the current version" is a redirect, never a copy:
`https://clemii.com/download` redirects (302, `no-store`) to the current release's
DMG.

The old links `/downloads/hush-latest.dmg` (a copy of each release until alpha
17) and `/downloads/Hush-latest.dmg` (alpha 1, never updated) on
`updates.clemii.com` and `updates.behu.sh` are a Cloudflare Redirect Rule in each
zone (**Rules** > **Redirect Rules**, "Old download links: ..."):
`http.host eq "<host>" and http.request.uri.path in {"/downloads/hush-latest.dmg"
"/downloads/Hush-latest.dmg"}`, 302 to
`https://clemii.com/download?utm_source=<host>&utm_medium=legacy-link`, query
string not kept. The website counts these downloads under that campaign, so they
are not mistaken for downloads from a page. Redirect Rules run before Worker
routes, so the update counter counts the versioned DMG the redirect ends at. Both
R2 objects were deleted on 2026-12-19; they were byte-identical copies of
`clemii-0.1.0-alpha.17-build.26.dmg` and `Hush-0.1.0-alpha.1-build.10.dmg`. Do not
disable the rules: the links would then answer 404.

### 2. Create a publishing token

1. In R2, select **Manage R2 API Tokens**.
2. Create a token with **Object Read & Write**.
3. Scope it only to the `hush` update bucket.
4. Save its Access Key ID, Secret Access Key, and S3 endpoint in a password
   manager. The secret is shown only once.

Never put these values in Git, the app bundle, R2, or Coolify. They are build
machine or CI secrets only. The running proof service does not need access to
the update bucket.

Cloudflare's custom domain makes the complete bucket public. Do not connect
`updates.clemii.com` to a bucket used for encrypted proof objects or any other
application data. Keep the `hush` bucket dedicated to public release artifacts
even when other application objects are encrypted.

### 3. Count update checks and downloads

The Worker `clemii-updates-counter` (`webapp/apps/updates-counter`) counts update
checks, update ZIPs, deltas and DMGs as daily totals, privacy first (PRD
`docs/explanation/privacy-first-usage-counts.md`, journey
`webapp/apps/updates-counter/docs/user-journeys/update-counting.md`). It runs on
Worker routes in front of the custom domains above and passes every request to
R2 unchanged; it has no R2 binding. Until its routes are attached, it only
serves its read endpoint on workers.dev.

Deploy it without routes first. The account needs a workers.dev subdomain once
(**Workers & Pages** > onboarding). The read token comes from the login Keychain
and goes to the Worker secret `READ_TOKEN` without being printed:

```sh
cd webapp/apps/updates-counter
export CLOUDFLARE_ACCOUNT_ID=387428374dceb38775370c978247c61a
umask 077; secrets="$(mktemp)"
printf 'READ_TOKEN=%s\n' "$(security find-generic-password -s clemii-updates-counter -a READ_TOKEN -w)" > "$secrets"
./node_modules/.bin/cf deploy --secrets-file "$secrets"; rm -f "$secrets"
```

In this mode workers.dev passes requests to `https://updates.clemii.com` and counts
them, so the passthrough and the read endpoint can be checked before any route
exists. Use a test User-Agent such as `clemii/0.0.1 Sparkle/2.9.0`, so test counts
stay apart from real ones.

Attach the routes only once the privacy policy's section 7 "What clemii counts"
is live on clemii.com (EN and DE):

```sh
curl -s https://clemii.com/datenschutz | grep -c "What clemii counts"   # must be 1 or more
cd webapp/apps/updates-counter
export CLOUDFLARE_ACCOUNT_ID=387428374dceb38775370c978247c61a
./node_modules/.bin/cf deploy --mode live --dry-run   # lists the six routes
./node_modules/.bin/cf deploy --mode live
```

`--mode live` attaches `updates.clemii.com/alpha/appcast.xml`,
`updates.clemii.com/alpha/clemii*` (update ZIPs, deltas and release notes),
`updates.clemii.com/downloads/*`, `updates.behu.sh/alpha/appcast.xml`,
`updates.behu.sh/alpha/clemii*` and `updates.behu.sh/downloads/*`, and stops
passing workers.dev requests to the origin. Then, for each of the six routes, set
the request limit failure mode to **fail open** (**clemii.com** or **behu.sh** zone >
**Workers Routes** > edit the route). On the Workers Free plan, once the account's
100,000 requests of a day are used up, a fail-open route bypasses the Worker and
the update keeps working; a fail-closed route returns error 1027 to every Mac
([Workers limits: daily requests](https://developers.cloudflare.com/workers/platform/limits/#daily-requests)).
The documentation names no default, so check every route.

Right before and right after attaching, record what the origin answers to
Sparkle-style requests (status, headers including `cache-control`, `etag` and
`cf-cache-status`, and the body hash) and compare; the direct results recorded
on 2026-12-18 are in pull request #283. Then confirm a test count with the read
endpoint and compare the latency:

```sh
cd webapp/apps/updates-counter
scripts/compare-origin.sh https://updates.clemii.com before   # before attaching
scripts/compare-origin.sh https://updates.clemii.com after    # after attaching
diff -r --exclude='*.head' --exclude='*.body' before after     # the 404 page's body differs per request
scripts/latency.sh 50 appcast=https://updates.clemii.com/alpha/appcast.xml
curl -sS -H @"$HOME/.config/clemii/updates-counter.header" \
  "https://clemii-updates-counter.<workers.dev subdomain>.workers.dev/v1/totals"
```

The read token is the Worker secret `READ_TOKEN`; a copy lives in the login
Keychain (service `clemii-updates-counter`, account `READ_TOKEN`). Write the header
file without printing the token:

```sh
umask 077; mkdir -p ~/.config/clemii
printf 'Authorization: Bearer %s\n' "$(security find-generic-password -s clemii-updates-counter -a READ_TOKEN -w)" \
  > ~/.config/clemii/updates-counter.header
```

**Rollback: detach the routes.** Requests then go straight to R2 again, as before;
the Worker and its totals stay. In the dashboard: **Workers & Pages** >
`clemii-updates-counter` > **Settings** > **Domains & Routes**, remove the six
routes. Or with an API token that has **Workers Routes: Edit** for both zones
([List](https://developers.cloudflare.com/api/resources/workers/subresources/routes/methods/list/)
and [Delete Route](https://developers.cloudflare.com/api/resources/workers/subresources/routes/methods/delete/)):

```sh
for zone in e2595c29fd5de02b8e31f8ff708b89c0 bc802e202ef5f31968eed9414e247d85; do  # clemii.com, behu.sh
  curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/zones/$zone/workers/routes" |
    jq -r '.result[] | select(.script == "clemii-updates-counter") | .id' |
    xargs -I{} curl -s -X DELETE -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
      "https://api.cloudflare.com/client/v4/zones/$zone/workers/routes/{}"
done
```

A plain `cf deploy` (without `--mode live`) does not remove attached routes: `cf`
only sends the route list when it is not empty.

#### Counting days in US Pacific time

clemii reports every number in US Pacific time (America/Los_Angeles), like
Google Search Console and the CMS's website imports. The counter counted UTC
days from 2026-12-18; from **2026-12-20** a counting day is the US Pacific
calendar day (23 hours when daylight saving time starts, 25 when it ends). The
switch day **2026-12-19** starts at UTC midnight and ends at Pacific midnight
(2026-12-20 08:00 UTC), so it lasts 32 hours; every request belongs to exactly
one day and no date is both a UTC and a Pacific day. The constant is
`PACIFIC_DAYS_SINCE` in `webapp/apps/updates-counter/src/days.ts`; the read
endpoint returns it as `pacific_days_since`, with `time_zone`.

Deploy the change while the routes are attached, so in live mode (a plain
`cf deploy` would also make workers.dev pass requests to the origin again):

```sh
cd webapp/apps/updates-counter
export CLOUDFLARE_ACCOUNT_ID=387428374dceb38775370c978247c61a
./node_modules/.bin/cf deploy --mode live --dry-run   # still lists the six routes
./node_modules/.bin/cf deploy --mode live
```

Deploy it before the switch day ends in UTC, **2026-12-20 00:00 UTC**
(2026-12-19 16:00 in Los Angeles); it was deployed during the switch day, on
2026-12-19. A day opened by the earlier deployment keeps working:
its alarm only ever moves on to the day's new end. If it cannot be deployed in
time, first move `PACIFIC_DAYS_SINCE` (and the dates in `tests/days.test.ts`,
`tests/read-api.test.ts`, `tests/handler.test.ts` and the integration test) to a
later day and run the checks again; never move it once it has passed, since the
archive's rows before it are UTC days. Deploy Insights' matching change before
2026-12-20 too, so it never labels a Pacific day as UTC.

Then check the read endpoint:

```sh
curl -sS -H @"$HOME/.config/clemii/updates-counter.header" \
  "https://clemii-updates-counter.<workers.dev subdomain>.workers.dev/v1/totals" |
  jq '{partial_day, time_zone, pacific_days_since}'
TZ=America/Los_Angeles date +%F
```

It shows `"America/Los_Angeles"` and `"2026-12-20"`. `partial_day` is today's UTC
day until 2026-12-19, stays `2026-12-19` until 2026-12-20 08:00 UTC, and from
then on equals the Pacific date printed by `date`. After 2026-12-20 08:02 UTC,
the totals of 2026-12-19 are archived (no longer `partial_day`), and the update
checks of the next days still arrive.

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
CLEMII_R2_BUCKET=hush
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

| Purpose | Source | Build setting / Info.plist | Example |
| --- | --- | --- | --- |
| Product milestone | the tag | `MARKETING_VERSION` / `CFBundleShortVersionString` | `0.1.0` |
| Tester maturity | the tag | `CLEMII_RELEASE_SLUG` / `ClemiiReleaseSlug` | `alpha.1` |
| Shown in About | the tag | `CLEMII_RELEASE_CHANNEL` / `ClemiiReleaseChannel` | `Alpha 1` |
| Update order | `build` in the release notes | `CURRENT_PROJECT_VERSION` / `CFBundleVersion` | `10` |

The tag `v0.1.0-alpha.1` and `release-notes/0.1.0-alpha.1.md` (`build: 10`) name
the release; `build-dmg.sh` passes them to `xcodebuild` as build-setting overrides
when `CLEMII_RELEASE_TAG` is set (`webapp/packages/release-notes`, `cli.ts release`).
The project file keeps development placeholders: build `1`, slug `dev`, channel
`Development`. A build without a tag therefore says "Development" in About, and
the publisher refuses its `dev` slug and its build. Nobody edits the project file
to release, so there is no version-bump pull request.

Together these identify the release as `0.1.0-alpha.1 (10)`. Every update check
names it the same way in its User-Agent, `clemii/0.1.0-alpha.1 (10) Sparkle/2.9.5`,
so update checks can be counted per release
([privacy-first usage counts](../../../docs/explanation/privacy-first-usage-counts.md)).
A stable release has no slug and sends `clemii/0.1.0 (15) Sparkle/2.9.5`; a build
without a tag leaves out the `dev` slug. Nothing else is added to the request. Artifacts use the
same identity, for example
`hush-0.1.0-alpha.2-build.11.dmg`. A matching source tag is
`v0.1.0-alpha.1`.

Every build distributed to a tester is an immutable release. Increment both
the prerelease sequence (the tag) and the globally monotonic build number (the
notes), even when shipping several fixes per week:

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

The release workflow checks the live appcast before it asks for approval, and
the publisher downloads it again and refuses any build that is not higher than
the latest public build. It also refuses malformed prerelease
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
restored the Finder layout; alpha.4 was the first notarized download. From here
on the website's release index and the GitHub releases are the record of what is
current; the next tester release needs a build greater than the live appcast's.

### Release notes

Every release has one notes file, `release-notes/<version>.md`, written in the
pull request that ships the change, with `published: false`. [Its README](../../release-notes/README.md) describes the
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
   published and verified. The release workflow then opens the pull request that
   removes it, dates the notes the day they ship and runs `bun run releases:generate`
   in `webapp/apps/web` and `webapp/apps/insights` (`cli.ts publish <version>` does the first two). Nothing
   else changes: the website's download checks read the newest release from the
   catalogue. The deploy lists the release at `/releases/<version>`.
3. **GitHub** and 4. **Discord**, once the website lists the release. The release
   workflow runs this for you; by hand:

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
Apple or publish anything. Name the release with its tag, or leave it out for a
development candidate:

```sh
CLEMII_RELEASE_TAG=v0.1.0-alpha.15 ./scripts/build-dmg.sh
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
6. Optionally uploads the versioned DMG with immutable caching.

Verify production after publishing:

```sh
./scripts/verify-update-feed.sh
```

Then publish the release on the website and announce it
([Release notes](#release-notes)).

## Release from a tag

`.github/workflows/release-macos.yml` releases the app from a tag. Nobody runs
scripts or opens a version pull request:

1. **Write the notes in the pull request that ships the change.** Add
   `release-notes/<version>.md` with the next build (higher than the live
   appcast's) and `published: false`, and merge it through the queue as usual.
2. **Tag the merged commit and push the tag:**

   ```sh
   git switch main && git pull --ff-only
   git tag v0.1.0-alpha.15
   git push origin v0.1.0-alpha.15
   ```

3. **Approve once.** GitHub asks the `release` environment's reviewer to approve
   the build job; the run shows the tag and its commit, so approve only a tag you
   pushed. Everything else runs unattended.

| Job | Runner and environment | What it does |
| --- | --- | --- |
| Check the tag and its notes | Linux, no secrets, no approval | Refuses a tag that is not on `main`, a malformed tag, missing notes, notes that already say published, and a build that is not newer than the live appcast's |
| Build, notarize and publish | `macos-26`, Xcode 26.6 (as `ci-macos.yml`), `release` | Imports the signing identity into a temporary keychain, runs `build-dmg.sh` with `CLEMII_NOTARIZE=1`, `publish-update-r2.sh` and `verify-update-feed.sh`, then checks that the live appcast names the build and the public DMG is byte for byte the notarized, stapled one. Keeps the build and notarization reports as the `release-reports` artifact for 90 days |
| Offer the release on clemii.com | Linux, `release-announce` | Opens the pull request that lists the release (`cli.ts publish`, `releases:generate`) as the release App, and queues it with auto-merge |
| Announce on GitHub and Discord | Linux, `release-announce` | Waits up to two hours until `clemii.com/releases/<version>` answers, then runs `announce.ts` from `main` for the tagged commit |

The Mac job takes about as long as the native Release build in CI (about 25
minutes, cold, because signed builds never reuse build caches) plus Apple's
notarization (usually minutes) and the R2 upload. The website pull request then
runs the queue's web journeys and the deploy. Expect roughly an hour from the
tag to the Discord post, all of it without anyone waiting; the first tagged runs
will give measured times. The run summary is the release's distribution record
(DMG SHA-256, live build, report artifact) that `notarization.md` kept by hand
before.

A manual run (Actions > Release macOS > Run workflow, from `main`) takes an
existing tag and is how a release is retried from the start. When a job fails,
**Re-run failed jobs** continues from it:

- Before the build job publishes, nothing is public. A refused tag published
  nothing: delete it (`git push origin :refs/tags/v0.1.0-alpha.15`), fix the
  notes on `main` and tag again. Never move a tag whose build was published.
- After the publish step, the publisher refuses the same build twice. Re-run only
  the failed website or announce job, or finish that step by hand.
- Without the release App (below) the website job only writes the manual steps
  into the summary, and the announce job waits for the page as usual.

### One-time setup

Repository settings, by the owner:

1. **Environments > New environment `release`.** Required reviewers: yourself.
   Deployment branches and tags: selected, the tag rule `v*` and the branch
   `main` (for manual runs). It holds every signing and publishing secret, and only
   the build job uses it, so one approval covers the release.
2. **Environment `release-announce`.** No reviewers, the same deployment rule. It
   holds the Discord token and the release App's key; its jobs run only after
   the approved build succeeded.
3. **General > Allow auto-merge**, so the website pull request merges itself
   once the queue passes.
4. **Rules > New tag ruleset** for `v*`: restrict creation, update and deletion,
   with only the owner (or repository admins) allowed to bypass. A tag push runs
   the workflow file of the tagged commit, so whoever can push a `v*` tag can run
   any workflow in `release-announce`, which has no reviewer. The `release`
   reviewer still guards the signing secrets either way.

Then load the secrets with `./scripts/load-release-secrets.sh` on the release
Mac. It refuses to run until `release` has a required reviewer, reads each value
from a file, the login Keychain or the existing local settings files, and pipes
it into `gh secret set --env` on standard input; it prints and stores nothing.
Never paste a secret into a chat, an issue or a command line.

| Secret (environment) | What it is and how to obtain it | Rotate |
| --- | --- | --- |
| `CLEMII_DEVELOPER_ID_P12_BASE64`, `CLEMII_DEVELOPER_ID_P12_PASSWORD` (`release`) | The Developer ID Application certificate with its private key. Keychain Access > login > My Certificates > "Developer ID Application: Clemens Kressmann (3A22UK7C9L)" > Export, as `.p12` with a new password. Export only that item. `--p12 <file>`; the script asks for the password without echoing it. | When the certificate is renewed (it is valid for five years): export the new one, load it with a new profile. Revoking a Developer ID certificate needs Apple's help and affects shipped apps; only do it after a compromise. |
| `CLEMII_DEVELOPER_ID_PROFILE_BASE64` (`release`) | A Developer ID provisioning profile for `com.decentralfreedom.clemii` (the keychain access group needs one). developer.apple.com > Certificates, Identifiers & Profiles > Profiles > + > Developer ID, App ID `com.decentralfreedom.clemii`, that certificate, name it "clemii Developer ID", download. Xcode's own "Mac Team Direct Provisioning Profile" cannot be used with manual signing. `--profile <file>` | With the certificate, or when the App ID's capabilities change. Profiles made since 2017 are valid for 18 years. |
| `CLEMII_NOTARY_API_KEY`, `CLEMII_NOTARY_API_KEY_ID`, `CLEMII_NOTARY_API_ISSUER_ID` (`release`) | An App Store Connect **team** API key for `notarytool`. App Store Connect > Users and Access > Integrations > App Store Connect API > Team Keys > +, name "clemii notarization", access **Developer**. Download the `.p8` (only once), note the Key ID and the Issuer ID shown above the list. `--api-key <file> --api-key-id <id> --api-issuer <uuid>` | Create a new key, load it, run a release, revoke the old key. If Apple answers 401 with Developer access, use App Manager. |
| `CLEMII_SPARKLE_PRIVATE_KEY` (`release`) | Sparkle's EdDSA private key, exported from the login Keychain (account `behu.sh`) by `generate_keys -x` into a private temporary file that is deleted again. `--sparkle` | Do not rotate casually: every installed app trusts its public key. A suspected leak needs Sparkle's key rotation (a release signed with both keys) before the old key is dropped. |
| `CLEMII_R2_ENDPOINT`, `CLEMII_R2_ACCESS_KEY_ID`, `CLEMII_R2_SECRET_ACCESS_KEY`, variable `CLEMII_R2_BUCKET` (`release`) | The R2 publishing token, read from `.env.update.local` (see [Create a publishing token](#2-create-a-publishing-token)). A separate token for CI, scoped to the `hush` bucket, keeps the local one independent. `--r2` | Create a new token, put it in `.env.update.local`, load it, delete the old token. |
| `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, variable `CLEMII_DISCORD_CHANGELOG_CHANNEL` (`release-announce`) | The clemii bot, read from `~/.config/clemii/discord.env`. `--discord` | Reset the token in the Discord developer portal, update the file, load it. |
| `CLEMII_RELEASE_APP_PRIVATE_KEY`, variable `CLEMII_RELEASE_APP_CLIENT_ID` (`release-announce`) | The release GitHub App that opens the website pull request. Pull requests opened with `GITHUB_TOKEN` start no workflows, so the queue's required checks would never run; an App installation token does ([GitHub](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)). Create it under the organisation's Developer settings > GitHub Apps: no webhook, repository permissions Contents and Pull requests read and write, installed only on `decentralfreedom/clemii`. Generate a private key; the client ID is on the App's page. `--app-key <file.pem> --app-client-id <id>`. Setting the client ID switches the website job on. | Generate a new private key on the App's page, load it, delete the old key. |

The GitHub release itself uses the job's own `GITHUB_TOKEN`, with `contents:
write` granted to the announce job only. The temporary keychain gets a random
password per run, so it needs no secret.

### Manual release, the fallback

The same scripts run on the release Mac, signed as before through Xcode's
account, the `HushNotary` notarytool profile and the Keychain's Sparkle key:

```sh
cd macos
CLEMII_RELEASE_TAG=v0.1.0-alpha.15 CLEMII_NOTARIZE=1 CLEMII_TRUST_PINNED_BUILD_TOOLS=1 \
  CLEMII_RELEASE_DIRECTORY=artifacts/release-alpha15 ./scripts/build-dmg.sh
CLEMII_RELEASE_DIRECTORY=artifacts/release-alpha15 \
  CLEMII_DMG_PATH=artifacts/release-alpha15/dist/clemii-0.1.0-alpha.15-build.24.dmg \
  ./scripts/publish-update-r2.sh
./scripts/verify-update-feed.sh
```

Then list the release (`bun src/cli.ts publish 0.1.0-alpha.15` in
`webapp/packages/release-notes`, `bun run releases:generate` in `webapp/apps/web`
and `webapp/apps/insights`, one pull request) and announce it with `announce-release.sh` once the website
shows it. `build-dmg.sh` refuses to notarize a build without
`CLEMII_RELEASE_TAG`, because the project file only holds development
placeholders.

CI signs differently from the release Mac, with the same certificate and the
same result: the archive and the export sign manually with the Developer ID
Application identity and the named profile (`CLEMII_PROVISIONING_PROFILE`),
because automatic signing needs the Apple Account signed in to Xcode and a
registered Mac for its development signature. The project applies the profile
and the team entitlements only to the app target (`CLEMII_PROVISIONING_PROFILE`,
`CLEMII_CODE_SIGN_ENTITLEMENTS`); on the command line they would reach every
package target. `notarize_artifact.py` uses the API key when
`CLEMII_NOTARY_KEY_PATH`, `CLEMII_NOTARY_KEY_ID` and `CLEMII_NOTARY_ISSUER` are
set, and `package-update.sh` signs with `CLEMII_SPARKLE_KEY_FILE`
(`--ed-key-file`, Sparkle 2.9.5) instead of the Keychain. It first checks that
the key file belongs to the app's `SUPublicEDKey` (`check_sparkle_key.py`, with
Homebrew's OpenSSL 3): `generate_appcast` silently leaves a feed unsigned with a
wrong key, and verifying with the same wrong key would pass.

`create-dmg` lays out the DMG through Finder on the hosted runner as well. A probe
on `macos-26` (macOS 26.7.2) ran the release's exact `create-dmg` line three
times: each wrote the Finder layout, passed `check_dmg_layout.py`, and matched
alpha.13's background, icon size, text size, icon positions and window size.
Only the window's stored vertical position differs (Finder stores it relative to
the runner's smaller screen), so the window opens at a different height. Open the first CI-built DMG in
Finder to review it, as every release needs.

The hosted runners run with XProtect launch scans disabled. There
`syspolicy_check` cannot scan an unnotarized app and reports "Internal Xprotect
Error" next to the missing ticket, which stopped alpha.16's first two runs in the
app preflight. Preflight now tolerates that pair on such a Mac only; postflight
still assesses the stapled app in full
([notarization](notarization.md#acceptance-and-remaining-checks)).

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

- clemii checks for alpha updates automatically, once a day while it runs. The
  tester can turn this off in Settings > About > **Check for updates automatically**.
- Updates download and are verified in the background by default
  (`SUAutomaticallyUpdate`); there is no opt-in step.
- A downloaded update installs the next time clemii quits. Until then a dot on
  the menu-bar icon and **Restart to Update** in the menu-bar panel show that it
  is ready. clemii never opens an update window by itself; Sparkle's native
  window with the release notes and **Install and Relaunch** opens only when the
  tester selects the row, so the tester chooses the relaunch moment (UPDATE-05).
- **Check for Updates...** in the clemii menu-bar panel remains the manual fallback.
- An active dictation is never force-restarted: the row is disabled while
  clemii records or processes, and a requested relaunch waits until the text is
  inserted.

Public installers must pass the notarized distribution path. Test the downloaded
DMG on a clean Mac, including an offline launch after stapling. Existing local
Gatekeeper approvals can mask problems; a build-machine launch alone is not
that test. Do not instruct testers to remove quarantine.
