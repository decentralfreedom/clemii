# App updates

## Promise

clemii checks a dedicated HTTPS update origin in the background, once a day while
it runs. A tester can also request a check from the menu-bar panel, or turn the
automatic check off in Settings > About. Every downloaded update must pass
Sparkle's EdDSA verification before it can replace the installed app. A ready
update shows quietly in the menu bar and installs when the tester chooses, or
the next time clemii quits; clemii never opens an update window by itself.

## Journey IDs

### UPDATE-01 - Background beta update

1. A tester installs clemii once.
2. From launch, clemii checks `https://updates.clemii.com/alpha/appcast.xml`
   automatically, once a day while it runs (builds released as hush check
   `updates.behu.sh`). A check identifies the app only by
   `User-Agent: clemii/<version> (<build>) Sparkle/<version>`, for example
   `clemii/0.1.0-alpha.17 (26) Sparkle/2.9.5`.
3. Sparkle downloads the matching update in the background.
4. Sparkle verifies its EdDSA signature before extraction.
5. The update installs the next time clemii quits, including at logout or
   restart. Until then the menu bar shows that it is ready (UPDATE-05), and the
   tester can restart into it from there at a moment they choose.

### UPDATE-02 - Manual update check

1. The tester opens the clemii menu-bar panel.
2. The tester selects **Check for Updates...**.
3. The native Sparkle journey reports an available update or confirms clemii is current.

### UPDATE-03 - Download and install from Finder

1. The tester downloads the versioned, notarized DMG from the website.
2. Finder opens the reviewed layout: clemii on the left, an arrow, Applications on
   the right. The tester drags clemii into Applications and opens the installed app.
3. macOS may request first-launch approval and identify Safari as the download
   source. This is expected Gatekeeper provenance, not the app's developer name.
4. The release pipeline rejects a missing layout, background or Applications
   link, and an app version that differs from the exported release.

### UPDATE-04 - Turn off automatic update checks

1. The tester opens Settings > About.
2. Under **Updates**, **Check for updates automatically** is on by default. The
   line below it says that updates are checked once a day and that these checks
   are counted only as anonymous daily totals.
3. The tester turns the switch off. clemii stops the daily check, so this Mac is
   no longer counted. **Check for Updates...** in the menu bar still works.
4. Turning the switch on again resumes the daily check.

### UPDATE-05 - Restart into a ready update

1. Sparkle downloads and verifies an update in the background (UPDATE-01).
   Within a second a small dot appears on the clemii menu-bar icon. It stays in
   every icon state (idle, listening, processing, error), and the icon's
   accessibility label then ends in "update ready".
2. In the menu-bar panel, **Check for Updates...** reads **Restart to Update**,
   with the new version, such as `0.1.0-alpha.19`, on the right. If the update
   is found but not downloaded yet (automatic downloads turned off in Sparkle's
   window, or the install needs authorization), the row reads
   **Update Available...** instead.
3. Selecting the row opens Sparkle's standard window with the release notes and
   **Install and Relaunch**. Closing it keeps the update for the next quit.
   **Skip This Version** removes the dot and the row.
4. **Install and Relaunch** quits clemii, installs the update and opens the new
   version, which shows no dot.
5. While clemii records, transcribes, polishes or inserts text, or runs an
   onboarding practice or vocabulary sample, the row is disabled and reads
   **Restart after dictation** (**Update after dictation** for an update that is
   not downloaded yet). A relaunch requested anyway waits until the text is
   inserted.
6. If the tester ignores the dot, no update window ever opens by itself, not
   even a week later or for a critical update. The update installs the next time
   clemii quits.
7. With **Check for updates automatically** off (UPDATE-04), scheduled checks do
   not run, so no dot appears from them. **Check for Updates...** still works.

## Identity invariants

- `CFBundleIdentifier` remains `com.decentralfreedom.clemii` across every channel.
- `CFBundleVersion` strictly increases for every published build.
- The Sparkle EdDSA private key never enters source control or the R2 bucket.
- All archives and appcasts are served over HTTPS.
- Public packaging requires Developer ID signing, a validated staple and a
  successful Gatekeeper assessment. Local candidate preparation never submits
  to Apple unless `CLEMII_NOTARIZE=1` is explicitly set.
- Developer ID signing and Apple notarization are additive release stages. They
  must not change the app ID, appcast URL, or Sparkle public key.
- Automatic checks and downloads may run in the background, but clemii never
  forces an active dictation session to restart.
- clemii implements Sparkle's gentle reminders (`SPUStandardUserDriverDelegate`)
  and keeps Sparkle in charge of installing on quit
  (`willInstallUpdateOnQuit` returns false). A scheduled check never opens a
  window or activates clemii. The ready state is kept in memory only; it adds no
  request, header or permission.
- An update check carries nothing but the User-Agent: no system profile
  (`SUEnableSystemProfiling` stays unset), no extra headers or feed parameters.
- The switch is Sparkle's own `automaticallyChecksForUpdates` setting
  (`SUEnableAutomaticChecks` in the app's defaults); clemii keeps no copy of it.
- The update counter in front of the update origin
  (`webapp/apps/updates-counter`) returns the origin's response unchanged and
  fails open: counting can pause, updates never fail because of it.

## Test mapping

| Journey | Automated coverage |
| --- | --- |
| UPDATE-01 | `UpdateUserAgentTests`, `scripts/tests/test_distribution.py`, exported app/DMG preflight and postflight, Sparkle archive signing |
| UPDATE-02 | `AppUpdateJourneyTests.testTesterCanRequestAnUpdateFromTheMenuBar` |
| UPDATE-03 | `InstallerLayoutChecks`, `check_dmg_layout.py` on the real DMG; Finder composition and installed-app launch reviewed manually |
| UPDATE-04 | `AppUpdateJourneyTests.testTesterCanTurnOffAutomaticUpdateChecks`, `AutomaticUpdateChecksSettingTests` |
| UPDATE-05 | `UpdateReadyTests`, `AppUpdateJourneyTests.testReadyUpdateShowsInTheMenuBarAndOpensOnRequest` (Debug `--update-ready-ui-test`); the real download, Sparkle window, install on quit and postponed relaunch are checked by hand with an older signed build |
