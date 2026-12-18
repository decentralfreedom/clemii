# Developer ID distribution

clemii distributes directly from its website using Developer ID. An App Store
Connect app record is not required. Notarization is Apple's automated security
check, not App Review and not a guarantee of application correctness.

## Strategy

1. Commit Xcode's generated package resolution. Build with the resolved versions
   only and record the source revision and Xcode version.
2. Archive Release for generic macOS with `ARCHS=arm64`, then export with `method=developer-id`.
   Only the exported app is a distribution input. A plain Release build is not
   sufficient: Code Sign on Copy does not re-sign Sparkle's nested helpers.
3. Check every Mach-O architecture's Developer ID, team, secure timestamp and
   entitlements. Executables require hardened runtime; dylibs do not run as
   separate processes. Verify the complete bundle seal.
4. Run Apple's local distribution assessment. Before submission, only a missing
   notarization ticket is an expected failure. This is not an Apple dry-run:
   server-side checks and acceptance cannot be predicted conclusively.
5. Package the exported app into the DMG, then sign the DMG with Developer ID
   and a secure timestamp. Submit only this outermost container with Keychain
   credentials. Apple also checks the nested app and creates its ticket.
   Persist the submission ID, require `Accepted`, inspect Apple's log, then
   staple and validate the DMG. A timeout resumes the same submission rather
   than submitting again. Do not rebuild or re-sign the accepted DMG.
6. Staple the exported app using the ticket from the same DMG submission and
   validate it. Create the Sparkle ZIP from that stapled app. A ZIP cannot be
   stapled itself. Sparkle EdDSA signing remains independent of Developer ID
   signing. No separate app notarization submission is required.
7. Require final Gatekeeper and stapler checks before publishing. Test a real
   downloaded, quarantined installer on a clean Mac or VM before release.
   Never distribute instructions to remove quarantine as the normal install path.

Keep public upload separate from preparing and notarizing a candidate. Do not
change the app ID, Sparkle key or public appcast to repair code signing. Do not
publish an already distributed build number again.

## Source cross-check

These are primary documentation and source-code comparisons, not an independent
human review or peer-reviewed experimental results. Checked 2026-11-04.

| Source | Practice used | Boundary |
| --- | --- | --- |
| [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) and [custom workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) | Developer ID, hardened runtime, secure timestamps, notarytool, stapling | Only Apple's service can accept a submission |
| [Apple packaging workflow](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution) | Sign nested code, submit only the outermost distribution container, staple it | clemii's drag-and-drop DMG is not a custom installer requiring two submissions |
| [Apple distribution testing](https://developer.apple.com/forums/thread/706442) | `syspolicy_check distribution`, clean-machine download test | Local checks cannot reproduce every recipient machine |
| [Sparkle signing guidance](https://sparkle-project.github.io/documentation/sandboxing/#code-signing) | Archive/export re-signs helpers; preserve nested entitlements | Do not use `codesign --deep` to sign; it is appropriate for verification |
| [UTM packaging source](https://github.com/utmapp/UTM/blob/main/scripts/package_mac.sh) | Explicit export method and separate exported artifact | UTM's QEMU signing exceptions and provisioning are not needed by clemii |
| [CodexBar release source](https://github.com/steipete/CodexBar/blob/main/Scripts/sign-and-notarize.sh) | Staple before final ZIP; distribution assessment after notarization | clemii uses Xcode export instead of copying a SwiftPM-specific signing implementation |
| [Apple Swift package CI](https://developer.apple.com/documentation/xcode/building-swift-packages-or-apps-that-use-them-in-continuous-integration-workflows) | Check in resolved dependencies; reject silent resolution updates | Pinned dependencies improve repeatability, not byte-identical signed output |
| [MLX platform requirements](https://ml-explore.github.io/mlx/build/html/install.html) and [FluidAudio](https://github.com/FluidInference/FluidAudio) | Support Apple Silicon for the current local AI stack | A successful Intel compile is not inference compatibility evidence |
| [Sparkle publishing](https://sparkle-project.org/documentation/publishing/) | Generated arm64 hardware requirement, checked before upload | Older updater clients require migration review |

## One submission or two

Rechecked against Apple's documentation on 2026-11-04: submit clemii's signed
drag-and-drop DMG once. Apple's packaging guidance explicitly recommends the
outermost container, and its custom workflow explains that nested signed code
receives tickets from that submission. Finder styling from `create-dmg` does not
make this a custom executable installer. The two-round exception applies to
third-party installers that install a separately packaged payload, or network
installers and their downloads.

No comparative success-rate or timing evidence was found in Apple's guidance
showing that separately submitting this app before its DMG improves either
outcome. The earlier successful app-then-DMG release is one observation without
a matched control; it cannot establish a speed advantage. Separate submissions
add another upload and completion dependency, so retain the single submission.

[Apple's notary team Q&A](https://developer.apple.com/news/?id=s8eigiyj) explains
that some submissions need additional analysis. Its
[workflow guidance](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)
recommends reducing file count, keeping large non-executable data out of uploads,
avoiding heavily compressed images, and checking image integrity. clemii downloads
models separately, uses UDZO, verifies the image on mount, and retains submission
IDs instead of retrying uploads. These reduce avoidable work, but do not guarantee
Apple's processing time or acceptance.

Before signing a release DMG, require the saved Finder layout, the reviewed
background and the Applications link. Repeat these checks before publication.
`check_dmg_layout.py` detects missing assets and mismatched release metadata;
actual Finder visual review still verifies composition. Headless local images
must not enter the public distribution path.

## Credentials

Create an app-specific password under Apple Account > Sign-In and Security.
Enter it at the secure Terminal prompt, never in Git, shell history or chat:

```sh
xcrun notarytool store-credentials HushNotary --team-id 3A22UK7C9L
```

The Developer ID Application certificate and its private key must also be in the
signing Mac's Keychain. The password above authenticates to the notary service;
it is not the signing certificate or Sparkle signing key.

The release workflow has no Keychain profile. It authenticates with an App Store
Connect team API key (`notarytool --key --key-id --issuer`), which
`notarize_artifact.py` uses when `CLEMII_NOTARY_KEY_PATH`, `CLEMII_NOTARY_KEY_ID`
and `CLEMII_NOTARY_ISSUER` are set, and imports the certificate into a temporary
keychain ([Release from a tag](app-updates.md#release-from-a-tag)).

The DMG is signed with the SHA-1 identity of the exported app's leaf certificate,
extracted using `codesign --display --extract-certificates=...`. The fingerprint
selects an identity; it does not select the digest algorithm for the signature.
This avoids ambiguous display names when renewed Developer ID certificates coexist.
Do not delete older identities automatically. The app and DMG preflight both check
team `3A22UK7C9L`, and signing fails if the matching private key is unavailable.

## Acceptance and remaining checks

- Release pipeline rejects Debug/ad-hoc signatures, a wrong team, missing secure
  timestamps, `get-task-allow`, broken seals and unexpected policy failures.
- A preflight success explicitly says the app is not yet approved by Apple.
- Before notarization `syspolicy_check distribution` always reports the missing
  ticket. On a Mac where `xprotect status` says `XProtect launch scans: disabled`,
  as on GitHub's hosted `macos-26` and `macos-15` runners, it also reports
  "Internal Xprotect Error" for every unnotarized app, even an empty one built on
  the runner; running it as root or after `xprotect update` changes nothing.
  Preflight tolerates that error only on such a Mac and only next to the missing
  ticket, and records both in its report (`expected_before_notarization`). Apple's
  notary service scans the upload for malware, and postflight runs the full
  assessment on the stapled app, which passes on the same runners (alpha.14:
  no findings, `spctl` "Notarized Developer ID"), so it tolerates nothing.
- Submission IDs and logs remain available when Apple is slow or rejects a file.
- The final DMG has a validated staple and passes Gatekeeper. The separately
  exported app is also stapled and assessed before creating the Sparkle ZIP.
  The app inside the sealed DMG is covered by the DMG's ticket; do not rebuild
  that container just to add a separate app staple.
- Swift package tests, Hono integration and the full Release archive pass.
- Smoke-test MLX, WhisperKit, FluidAudio/Parakeet, Kokoro and Sparkle on the
  exported app before removing a hardened-runtime exception permanently.
- clemii supports Apple Silicon only. Do not produce or advertise an Intel build:
  the MLX inference path requires Apple Silicon on macOS. Prebuilt nested
  frameworks may retain additional signed slices; the app executable is arm64 only.
- Record clean-Mac offline installation as unverified unless actually tested.
  A local signature check does not prove that installation journey.

Apple's queue and first-submission checks are outside clemii's control. Keep model
downloads outside the app bundle, use the default accelerated upload, avoid
unnecessary resubmissions and retain the submission ID. Do not promise a fixed
notarization time or bypass notarytool's preflight with `--force`.

## Check an existing submission

```sh
xcrun notarytool history --keychain-profile HushNotary
xcrun notarytool info SUBMISSION_ID --keychain-profile HushNotary
```

`In Progress` means Apple is still processing; `Accepted` is success. Inspect
the saved Apple log even on success, then validate the distribution with
`check_distribution.py --phase postflight`. Do not submit again just to query
status. If the packaging command timed out, resume the saved DMG submission
with `notarize-artifact.sh --resume SUBMISSION_ID path/to/clemii.dmg`, then staple
and check the exported app before building its Sparkle ZIP.

## Distribution records

The records below were written by hand for releases made on the release Mac.
A release from a tag keeps its record in the workflow run: the summary names the
DMG's SHA-256 and the live build, and the `release-reports` artifact holds the
source revision, build logs, `Package.resolved`, the preflight and postflight
reports and Apple's notarization log.

## Alpha.4 distribution record

Published 2026-11-04 as `0.1.0-alpha.4 (13)`, built from clean source revision
`248cffa50b85ddcb9eb0e11121d5cb340fe3b6bb`.

- App submission: `c081de8d-42e6-4588-a75d-608bc665dd17`.
- DMG submission: `b82390a5-462f-40b3-9818-71309f7e0384`.
- Both accepted; Apple logs contain no issues. The separate app submission was
  redundant for DMG distribution and is removed from the subsequent workflow.
- Download: `https://updates.behu.sh/downloads/hush-0.1.0-alpha.4-build.13.dmg`.
- SHA-256: `0763bd7691f4b0690c90212a1c74e681c8217f21a6603083cac37a7264254da5`.
- The public download matched the accepted local DMG byte-for-byte and passed
  signature, Gatekeeper and staple validation. Its mounted app reports build 13
  and passes the Release developer-recorder exclusion check.
- The live Sparkle feed advertises build 13 with the arm64 requirement; its
  EdDSA signature verifies against the packaged update archive.
- A clean-Mac offline installation was not tested. Local assessments are not
  evidence of that end-user journey.

Machine-readable reports remain under `artifacts/release/reports` and
`artifacts/notarization`; signing credentials are not included.

## Alpha.5 distribution record

Published 2026-11-04 as `0.1.0-alpha.5 (14)` from clean source revision
`633dd3ccf95a1447d5d872830fbdc0b3260db44c`. This fixes the plain Finder layout
in alpha.4: the previous headless packaging omitted `.DS_Store`, despite copying
the background image. Release packaging and publication now reject that case.

- Only submission: DMG `dfe0e989-ef35-4282-a425-43af005b896b`.
- Apple accepted it with no issues. Its ticket log covers the DMG, app and nested
  code. The exported app was stapled using that ticket, without an app submission.
- Final Finder layout reviewed and confirmed by the user before submission.
- Public DMG SHA-256:
  `88ace74d03c7492fafdb00f909d50a0bee3bfbdaa4238bcbe9c8aa1f5a1df4a3`.
- Download: `https://updates.behu.sh/downloads/hush-0.1.0-alpha.5-build.14.dmg`.
- The public file matches the accepted artifact and passes Gatekeeper, stapling
  and layout checks. The downloaded Sparkle archive verifies with EdDSA; the
  feed advertises build 14 for arm64. The stable DMG alias uses `no-store`.
- Release-tool tests: 13 passed. Swift package tests: 27 passed. Swift-to-Hono
  integration passed. Release archive and Developer ID export passed.
- A clean-Mac offline installation remains untested. The app code is unchanged
  from alpha.4; this release changes packaging and version metadata.

Reports are in `artifacts/release-alpha5/reports` and `artifacts/notarization`.

## Alpha.6 distribution record

Published 2026-11-16 as `0.1.0-alpha.6 (15)` from clean source revision
`c1c905a7da0c9fe2364846b562d1772e0b636d81` (identical to `main` after #89). It
makes the persona editor follow Light and Dark mode (#88).

- Only submission: DMG `a5cf77d0-abc9-46ea-8b41-dfc520f49637`, submitted
  17:34 UTC and accepted within minutes: "Ready for distribution", no issues,
  35 files in the ticket. The exported app was stapled from that ticket.
- Final Finder layout reviewed visually before submission.
- Public DMG SHA-256:
  `5238bda433834a8dd7a70e6fa80ce7438e0e7d1ac2f8ac1b8c6848bc6e3e021e`.
- Download: `https://updates.behu.sh/downloads/hush-0.1.0-alpha.6-build.15.dmg`.
- The public file matches the accepted artifact; Gatekeeper reports
  `Notarized Developer ID` and the staple validates. `verify-update-feed.sh`
  passed; the feed offers build 15 with deltas from 14, 13 and 12.
- Pre-release checks: release-tool tests 13 run (1 skipped), Swift package tests
  27 passed, Swift-to-Hono integration passed, assistant-release check passed,
  163 app unit tests passed, Release archive and Developer ID export passed.
- `generate_appcast` warned that build 12 (alpha.3) carries a different code
  signing identity. Alpha.3 was a withdrawn build from before the notarized
  alphas, signed with another certificate. Sparkle still accepts
  updates signed with the unchanged EdDSA key, and a client whose delta fails
  falls back to the full archive. A local `old_updates/` collision was caused
  by a reused staging folder, which the publisher no longer reuses.
- A clean-Mac offline installation remains untested.

Reports are in `artifacts/release-alpha6/reports` and `artifacts/notarization`.

## Alpha.7 distribution record

Published 2026-11-19 as `0.1.0-alpha.7 (16)` from clean source revision
`2bdb3a2fc5a1eac121797a182a621387bb1585ab` (main after #121, no local changes),
built with Xcode 26.6 (17F113). It adds vocabulary taught by voice with an optional
Parakeet recognition boost (#118, #119), Live Write's app list (#117), the optional
ChatGPT plan (#100, #101, #122), speech rounds (#105), recording safety (#102,
#106) and the data protection keychain (#115, #116).

- The first archive stopped at Xcode's interactive package-plugin validation. All 29
  `Package.resolved` pins were compared with alpha.6's revision and found identical
  in version and revision, so the build reran with `CLEMII_TRUST_PINNED_BUILD_TOOLS=1`
  into a fresh `artifacts/release-alpha7-b`.
- Preflight: Developer ID Application (team `3A22UK7C9L`), secure timestamp, hardened
  runtime, `keychain-access-groups` = `3A22UK7C9L.com.decentralfreedom.clemii`, no
  `get-task-allow`; `syspolicy_check` reported only the expected missing ticket.
- Only submission: DMG `2b082548-f1cd-4bdb-8e1a-9fe1995fcab9`, Accepted, "Ready for
  distribution", no issues, 39 files in the ticket. The exported app was stapled
  from that ticket; postflight passed.
- Finder layout reviewed visually on the candidate and on the final DMG.
- Public DMG SHA-256:
  `1fafcd24589617bde3b210e1d307f1a5e583e433bc2801f4b4c4c8eece647abc`.
  The versioned download and `hush-latest.dmg` match the accepted artifact byte for
  byte; the downloaded copy passes Gatekeeper (`Notarized Developer ID`) and staple
  validation. `verify-update-feed.sh` passed; the feed offers build 16 for arm64,
  macOS 15 or later.
- Pre-release checks: 257 app unit tests, the opt-in real-speech vocabulary
  benchmark (earnings22, 100 clips) and the Parakeet integration tests passed on
  the merged branches.
- A clean-Mac offline installation remains untested.

Reports are in `artifacts/release-alpha7-b/reports` and `artifacts/notarization`.

## Alpha.8 distribution record

Published 2026-11-20 as `0.1.0-alpha.8 (17)` from clean source revision
`710558e0a22eb6773edf81928c740b3bada047ae` (main after #130, no local changes),
built with Xcode 26.6. The assistant says it is an AI (#125) and talks in English
(#129), ⌃ Fn starts it with the ChatGPT plan (#128), and the recognition boost
download shows its progress (#127).

- `Package.resolved` is unchanged since alpha.7, so the build used
  `CLEMII_TRUST_PINNED_BUILD_TOOLS=1` into `artifacts/release-alpha8`.
- Preflight: Developer ID Application (team `3A22UK7C9L`), secure timestamp,
  hardened runtime, `keychain-access-groups`, no `get-task-allow`.
- Only submission: DMG `7be0a512-4119-435e-b032-009cdcefa9a9`, Accepted, "Ready
  for distribution", no issues, 39 files in the ticket. The exported app was
  stapled from that ticket; postflight passed.
- Finder layout reviewed visually on the candidate DMG.
- Public DMG SHA-256:
  `0beb2039263b5f4a76c792fceb318d1c5798706eb4abe90f0b7f674634899ff9`.
  The versioned download and `hush-latest.dmg` match the accepted artifact byte
  for byte; the downloaded copy passes Gatekeeper (`Notarized Developer ID`) and
  staple validation. `verify-update-feed.sh` passed; the feed offers build 17 for
  arm64, macOS 15 or later, with release notes.
- Pre-release checks: 278 app unit tests passed on the release revision.
- A clean-Mac offline installation remains untested.

Reports are in `artifacts/release-alpha8/reports` and `artifacts/notarization`.

## Alpha.9 distribution record

Published 2026-11-20 (UTC) as `0.1.0-alpha.9 (18)` from clean source revision
`1c567d57725dcda71c852ff07a23789a4319f92b` (main after #136, no local changes),
built with Xcode 26.6. The assistant switch stops ⌃ Fn and ends a running
conversation, local models leave memory while unused (#133), and the app writes
clemii in lowercase (#134).

- `Package.resolved` is unchanged since alpha.8, so the build used
  `CLEMII_TRUST_PINNED_BUILD_TOOLS=1` into `artifacts/release-alpha9`.
- Preflight and postflight passed.
- Only submission: DMG `bdaa5138-14f3-4e04-8c50-5129d277bf3f`, Accepted, "Ready
  for distribution", no issues, 39 files in the ticket. The DMG and the exported
  app are stapled.
- Finder layout: the screen was locked, so it was compared with alpha.8 instead of
  viewed. The background is byte-identical and the stored icon positions and
  window settings match.
- Public DMG SHA-256:
  `e9b50fbe39da3c6aae9378ba4d6eec39dda567622d2fef03e0eef0f61666afae`.
  The versioned download and `hush-latest.dmg` match the accepted artifact byte
  for byte; the downloaded copy passes Gatekeeper (`Notarized Developer ID`) and
  staple validation. `verify-update-feed.sh` passed; the feed offers build 18 for
  arm64, macOS 15 or later, with release notes and deltas from builds 15 to 17.
- Pre-release checks: 283 app unit tests passed on the release revision. Before
  release, a build of #133 was checked in the running app: with the assistant off,
  ⌃ Fn only showed the notice, and launch memory was 32 MB with Live Write off
  against 3.1 GB with it on (Qwen 3.5 4B).
- A clean-Mac offline installation remains untested.

## Alpha.10 distribution record

Published 2026-11-27 (UTC) as `0.1.0-alpha.10 (19)`, the first clemii build,
bundle identifier `com.decentralfreedom.clemii`. Built from revision
`96e739ff149aecd52c87fcd3f296c43d9f0402c7` (the top of the rebrand stack before
it merged as #189), with Xcode 27.2. `macos/` on main after #189 is identical
except `package-update.sh`, which makes the update informational for hush builds.

- `Package.resolved` differs from alpha.9 only in FluidAudio, pinned to main
  `e2ea498` (#179). Neither revision declares build plugins or macros, so the
  build used `CLEMII_TRUST_PINNED_BUILD_TOOLS=1` into `artifacts/release-alpha10`.
- The first export failed with no Xcode account signed in after the update to
  Xcode 27.2. After the owner signed in, the export and the following steps ran
  with the script's own commands into the same release directory, and Xcode
  created the Developer ID profile for the new identifier.
- Preflight passed for the app and the DMG; Apple's local assessment reported
  only the expected missing ticket.
- Only submission: DMG `f905a2c1-8626-47b0-a7cd-ed088219e2b1`, Accepted, "Ready
  for distribution", no issues, 39 files in the ticket. The DMG and the exported
  app are stapled; the postflight passed.
- Finder layout: the candidate and the final DMG were mounted and their windows
  viewed.
- Public DMG SHA-256 starts `29cdafd66b596217ae06`. The versioned download and
  `hush-latest.dmg` match the accepted artifact byte for byte; a quarantined
  download passes Gatekeeper (`Notarized Developer ID`) and staple validation.
  `verify-update-feed.sh` passed against `updates.clemii.com`; the feed offers
  build 19 for arm64, macOS 15 or later, informational below 19, with release
  notes and deltas from builds 14 to 18. `updates.behu.sh` serves the same feed.
- Pre-release checks: 293 app unit tests passed; the voice, vocabulary boost and
  coworker live tests passed on an M5 with macOS 27.2.1. The owner installed the
  notarized DMG from a quarantined download and ran the onboarding and the
  assistant's voice setup.
- A clean-Mac offline installation remains untested.

## Alpha.12 distribution record

Published 2026-12-02 as `0.1.0-alpha.12 (21)`, built from clean revision
`bfed60f` on main (#242) with Xcode 27.2.

- `Package.resolved` is identical to alpha.11, so the build used
  `CLEMII_TRUST_PINNED_BUILD_TOOLS=1` into `artifacts/release-alpha12`.
- Preflight passed for the app and the DMG.
- Only submission: DMG `77c0db62-ebd2-4241-b5ab-ff9dba6fdc76`, Accepted, "Ready
  for distribution", no issues, 39 files in the ticket. The DMG and the exported
  app are stapled; the postflight passed.
- Finder layout: compared, not viewed, because the screen was locked. The
  background SHA-256 (`910c9831f9767eea`), the icon positions (clemii.app 140,180;
  Applications 400,180) and the window flags match the published alpha.11 DMG.
- Public DMG SHA-256 starts `1283e1909fe722fdbe59`. The versioned download and
  `hush-latest.dmg` match the accepted artifact byte for byte; a quarantined
  download passes Gatekeeper (`Notarized Developer ID`) and staple validation.
  `verify-update-feed.sh` passed against `updates.clemii.com`.
- Pre-release checks: every change in the release passed the merge queue's
  native build, unit tests and journeys; 292 app unit tests passed locally.
- A clean-Mac offline installation remains untested.

## Alpha.13 distribution record

Published 2026-12-03 as `0.1.0-alpha.13 (22)`, built from clean revision
`aa6b865` on main (#247) with Xcode 27.2.

- `Package.resolved` is identical to alpha.12: #245 changed the Yams pin by
  accident and #247 restored it before the build. The build used
  `CLEMII_TRUST_PINNED_BUILD_TOOLS=1` into `artifacts/release-alpha13`.
- Preflight passed for the app and the DMG.
- Only submission: DMG `28c07f3e-8a75-4e7c-88f7-bfeeed164f14`, Accepted, "Ready
  for distribution", no issues, 39 files in the ticket. The DMG and the exported
  app are stapled; the postflight passed.
- Finder layout: compared, not viewed. The background SHA-256, the icon positions
  and the window flags match alpha.12.
- Public DMG SHA-256 starts `94a57ddaaecfc100dff9`. The versioned download and
  `hush-latest.dmg` match the accepted artifact byte for byte; a quarantined
  download passes Gatekeeper (`Notarized Developer ID`) and staple validation.
  `verify-update-feed.sh` passed against `updates.clemii.com`.
- The Compose fix was reproduced on alpha.12 and verified on a local build of the
  fix (Compose in another app opens that app's sheet); the selected-message path
  was verified on alpha.12 in TextEdit.
- A clean-Mac offline installation remains untested.

## Alpha.14 distribution record

Published 2026-12-10 as `0.1.0-alpha.14 (23)`, built from clean revision
`a43f66b` on main (#250) with Xcode 27.2.

- `Package.resolved` is identical to alpha.13. The build used
  `CLEMII_TRUST_PINNED_BUILD_TOOLS=1` into `artifacts/release-alpha14`.
- Preflight passed for the app and the DMG.
- Only submission: DMG `a5fc6703-5258-4456-b8c3-f1caed0009e1`, Accepted after
  about 30 minutes (earlier releases took 1 to 2), so the script's 15-minute wait
  ran out and the unchanged artifact was resumed with `--resume`. The DMG and the
  exported app are stapled; the postflight passed.
- The DMG was built as `hush-…` from an outdated example and renamed to
  `clemii-0.1.0-alpha.14-build.23.dmg` after stapling; the ticket belongs to its
  contents, and the staple validated after the rename.
- Finder layout: compared, not viewed. The background SHA-256, the icon positions,
  the window flags and the view options match alpha.13.
- Public DMG SHA-256 starts `b46b9396d0405ce70e38`. The versioned download and
  `hush-latest.dmg` match the accepted artifact byte for byte; a quarantined
  download passes Gatekeeper (`Notarized Developer ID`) and staple validation.
  `verify-update-feed.sh` passed against `updates.clemii.com`.
- The Dock and menu fixes (#249) were tested by their journeys before merging.
- A clean-Mac offline installation remains untested.
