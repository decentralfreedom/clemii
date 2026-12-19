# PRD: App update flow for a menu-bar app

**Status:** Implemented (UPDATE-05), see Implementation notes  
**Date:** 2026-12-19  
**Platform:** macOS 15+, Sparkle 2.9.5  
**Journey:** [App updates](user-journeys/app-updates.md) (UPDATE-01, UPDATE-02, UPDATE-04, UPDATE-05)

## Summary

clemii already downloads and verifies updates on its own. The weak part is the
moment the update is ready: clemii lives in the menu bar and is rarely quit, so
a ready update can wait for days, and then Sparkle shows a surprise update
window. This PRD keeps everything that works and adds one quiet signal:

- a small dot on the menu-bar icon, and
- a **Restart to Update** row in the menu-bar panel.

The user restarts when it suits them. clemii never restarts during a
dictation, never pops up an update window on its own, needs no new permission
and sends no new data. If the user ignores the dot, the update still installs
the next time clemii quits, exactly as today.

## Problem

### What clemii does today (verified in code)

Settings: `Info.plist` sets `SUEnableAutomaticChecks`, `SUAutomaticallyUpdate`
and `SUAllowsAutomaticUpdates` to true and no interval keys.
`ClemiiUpdateManager` creates `SPUStandardUpdaterController` with
`updaterDelegate: nil` and `userDriverDelegate: nil`, and starts it only in
Release builds.

1. **Check:** once a day while clemii runs (Sparkle's default
   `SUScheduledCheckInterval` of 1 day,
   [SPUUpdaterSettings.m#L403-L414](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUUpdaterSettings.m#L403-L414)).
   No permission prompt, because `SUEnableAutomaticChecks` is predefined.
2. **Download:** silent, in the background. Sparkle verifies the EdDSA
   signature and prepares the installer
   ([SPUAutomaticUpdateDriver.m#L104-L128](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUAutomaticUpdateDriver.m#L104-L128)).
3. **Wait:** nothing visible happens. While a prepared update waits, Sparkle
   checks again only after `MAX(1 day, SUScheduledImpatientCheckInterval)`,
   that is 1 week
   ([SPUUpdater.m#L524-L536](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUUpdater.m#L524-L536),
   [SPUUpdaterSettings.m#L416-L429](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUUpdaterSettings.m#L416-L429)).
4. **Install:** when clemii quits, including logout and restart. Sparkle does
   not relaunch clemii after a normal quit, and clemii has no login item, so
   the user starts the new version by hand.
5. **Surprise window:** if clemii has not quit for a week, the next check
   resumes the prepared update and Sparkle's standard window ("Install and
   Relaunch") appears
   ([SPUUpdater.m#L903-L909](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUUpdater.m#L903-L909)).
   For a background (`LSUIElement`) app Sparkle shows it at once but behind
   other apps; within about 3 seconds of launch it activates clemii and makes
   the window key
   ([SPUStandardUserDriver.m#L193-L285](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUStandardUserDriver.m#L193-L285)).

### Why that is a problem for clemii

- **Updates arrive late.** A Mac that is put to sleep instead of restarted can
  run an old build for weeks. Bug fixes, such as the quick fn tap fix in
  0.1.0-alpha.18, reach users late.
- **The window comes without context.** A week later, an update window sits
  behind other apps, or appears in front just after launch. It is easy to
  miss and has nothing to do with what the user is doing.
- **Focus risk in a dictation app.** clemii types into the frontmost app. Any
  window that takes keyboard focus while the user dictates can send the text
  to the wrong place.
- **Sparkle itself flags it.** For a background app that schedules checks
  without gentle reminders, Sparkle logs an error once per run: "Background
  app automatically schedules for update checks but does not implement gentle
  reminders"
  ([SPUStandardUserDriver.m#L161-L171](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUStandardUserDriver.m#L161-L171)).
  Sparkle's guide recommends gentle reminders for exactly this kind of app
  ([gentle reminders](https://sparkle-project.org/documentation/gentle-reminders/)).

## Goals

1. The user can see within a day of a release that an update is ready.
2. The user installs it with two clicks, at a moment they choose.
3. clemii never restarts, and never opens an update window on its own, during
   a dictation or at any other time.
4. A user who ignores the signal still gets the update the next time clemii
   quits.
5. No new permission, no new network request, no new data.
6. Stay on Sparkle's documented APIs and standard window. No custom updater.

## Non-goals

- **No automatic restart while idle.** Wispr Flow does this (see below). It is
  a larger change with real risks for a dictation app: the user may press fn
  just as clemii restarts. It is recorded as an open question, not built now.
- **No system notifications.** They need notification permission, which
  clemii does not ask for today.
- **No Dock icon or Dock badge.** Sparkle's own sample moves a menu-bar app
  into the Dock while an update is shown. clemii stays a menu-bar app.
- **No beta channel switch.** clemii publishes one alpha feed. Channels are a
  later decision (see open questions).
- **No custom "What's new" window.** Sparkle's window already shows the
  release notes.
- **No change to the release pipeline, the appcast or the update counter.**

## How other apps do it

Studied from source at the named tag or commit, plus official docs. "Gentle"
means Sparkle's `SPUStandardUserDriverDelegate` gentle-reminder API.

| App | Kind | Updater | Downloads and installs by itself? | How the user learns an update is ready | Guard against interrupting work | Channels |
| --- | --- | --- | --- | --- | --- | --- |
| [Rectangle](https://github.com/rxhanson/Rectangle/blob/v2.0.6/Rectangle/AppDelegate.swift#L690-L709) v2.0.6 | menu bar | Sparkle 2 | No, checks only (off by default) | Gentle: menu item becomes "Update Available..." | None | None |
| [Ice](https://github.com/jordanbaird/Ice/blob/0.11.12/Ice/Updates/UpdatesManager.swift#L96-L141) 0.11.12 | menu bar | Sparkle 2.6.4 | Optional toggle | Gentle: system notification (asks permission) | None | None |
| [Stats](https://github.com/exelban/stats/blob/v3.1.4/Kit/plugins/Updater.swift) v3.1.4 | menu bar | Own updater | Yes by default, then exits and relaunches | Notification in non-silent modes | None | None |
| [MonitorControl](https://github.com/MonitorControl/MonitorControl/blob/v4.4.0/MonitorControl/Support/AppDelegate.swift#L129-L135) v4.4.0 | menu bar | Sparkle 2 | No | Standard alert, menu item | None | Beta flag, no UI |
| [Maccy](https://github.com/p0deje/Maccy/blob/2.8.0/Maccy/Settings/GeneralSettingsPane.swift#L26-L31) 2.8.0 | menu bar | Sparkle 2.10.0 | No | Standard alert | None | None |
| [AltTab](https://github.com/lwouis/alt-tab-macos/blob/v11.12.0/src/preferences/MacroPreferences.swift#L381-L392) v11.12.0 | background | Sparkle 2.9.1 | Optional ("Auto-install updates periodically") | Standard alert, menu item | None | Server-side by feed parameters |
| [Itsycal](https://github.com/sfsam/Itsycal/blob/0f01e13a47b5d948c2eb1100cdad1d995f9fd145/Itsycal/Info.plist#L58-L67) | menu bar | Sparkle 1.27 | Never (`SUAllowsAutomaticUpdates` false) | Standard alert, menu item | None | None |
| [Hammerspoon](https://github.com/Hammerspoon/hammerspoon/blob/1.1.1/Hammerspoon/Hammerspoon-Info.plist#L271-L276) 1.1.1 | menu bar | Sparkle 2.6.4 | No | Standard alert, menu item | None | None |
| [Loop](https://github.com/MrKai77/Loop/blob/1.4.2/Loop/Updater/Updater.swift#L84-L113) 1.4.2 | menu bar | Own updater | Optional, only while Loop is in the background | Own window after a window action, menu item becomes "Update...", dot in Settings | Installs only when inactive | Stable or prereleases |
| [VoiceInk](https://github.com/Beingpax/VoiceInk/blob/v2.30/VoiceInk/App/Updates/UpdaterViewModel.swift#L18-L22) v2.30 | dictation | Sparkle 2.10.1 | Opt-in via Sparkle's checkbox | Standard alert, menu item | None found, no recording check | None |
| [iTerm2](https://github.com/gnachman/iTerm2/blob/c60cd016feb1ad1a676f6fa9305d8440358e6920/sources/AppLaunch/iTermSoftwareUpdater.swift) | regular app | Sparkle 2 (fork) | User's choice in Sparkle's alert | Standard alert; `willInstallUpdateOnQuit` returns false to keep Sparkle in charge | Saves window state before relaunch | Separate test and nightly feeds |
| [AeroSpace](https://github.com/nikitabobko/AeroSpace/blob/1bca9751bc9ba24da7b7e068231ef4a54f89965f/README.md) | background | Homebrew only | `brew upgrade` | None in app | n/a | n/a |
| [Sparkle sample](https://sparkle-project.org/documentation/gentle-reminders/) | menu bar | Sparkle 2 | Developer's choice | Gentle: Dock badge plus notification | n/a | n/a |
| [Wispr Flow](https://docs.wisprflow.ai/articles/2363354003-why-wispr-flow-waits-to-install-updates-while-you-re-using-it) (docs) | dictation, closed | Own | Yes, always on | Menu-bar item "Update ready, restart now?"; dialog after about 3 hours of waiting | Never during dictation; waits about 20 minutes after the last dictation and for idle | Not documented |
| [superwhisper](https://superwhisper.com/docs/enterprise/updates) (docs) | dictation, closed | Sparkle (keys documented) | Yes by default | "Remind you from the menu bar when one is waiting" ([update error](https://superwhisper.com/docs/common-issues/update-error)) | macOS: not documented. Windows: waits until not recording and about 10 minutes idle | None |

What this shows:

- **Silent download is common; when to install varies.** iTerm2 users who opt
  in, and probably superwhisper (its macOS timing is not documented), install on
  quit. Wispr Flow restarts itself once the user is idle; Stats exits and
  relaunches at once. clemii already downloads silently and installs on quit.
- **The well-kept menu-bar apps tell the user in the menu bar**, not with a
  window: Rectangle changes its menu item, Loop changes its menu item and adds a
  dot, superwhisper and Wispr Flow remind from the menu bar. Ice uses a
  notification, which needs permission.
- **Only the closed-source dictation apps document a recording guard**:
  Wispr Flow in detail, superwhisper for Windows. VoiceInk, the open-source
  dictation app, has none. Among the open-source apps only Loop limits
  installs to an idle moment.
- **Nobody needs a first-launch prompt.** Most apps predefine
  `SUEnableAutomaticChecks`, as clemii does. Sparkle would otherwise ask on the
  second launch
  ([Sparkle docs](https://sparkle-project.org/documentation/customization/)).
- **Channels** are rare. iTerm2 uses separate feeds; Sparkle's own test app uses
  `allowedChannelsForUpdater:` on one feed.

Unverified items: Rectangle's exact Sparkle version (no `Package.resolved`
committed) and its "off by default" automatic checks (read from code, not
observed in a running app); superwhisper's macOS install timing; MonitorControl's beta channel
at runtime (its delegate may be released because Sparkle holds it weakly).

## Recommended flow

### User journey

1. **Nothing to do.** clemii checks once a day, downloads the update in the
   background and verifies its signature. Unchanged.
2. **Update ready.** As soon as the update is prepared, a small dot appears on
   the clemii menu-bar icon. It stays visible in every icon state (idle,
   listening, transcribing, error).
3. **The user looks.** In the menu-bar panel, **Check for Updates...** is
   replaced by **Restart to Update** with the new version, for example
   "0.1.0-alpha.19". If the update is not downloaded yet (a tester turned off
   automatic downloads in Sparkle's window, or installing needs
   authorization), the row reads **Update Available...** instead.
4. **The user chooses the moment.** Clicking the row opens Sparkle's standard
   window with the release notes and **Install and Relaunch**. The user can
   also close it and carry on.
5. **Install.** **Install and Relaunch** quits clemii, installs the update and
   starts the new version. The dot is gone.
6. **During a dictation.** While clemii is listening, transcribing, polishing
   or inserting, the row is disabled ("Restart after dictation"). If an
   install was requested anyway, the relaunch waits until the dictation has
   finished and text is inserted.
7. **If the user ignores the dot.** No window ever appears on its own. The
   update installs the next time clemii quits, at logout or restart, as today.
8. **Manual check still works.** With no update waiting, **Check for
   Updates...** behaves as in UPDATE-02.

### How it maps onto Sparkle (for developers)

All APIs below are public Sparkle 2 delegate methods.

- **Update ready signal:** implement `SPUUpdaterDelegate`
  `updater(_:willInstallUpdateOnQuit:immediateInstallationBlock:)` and return
  **false**, as iTerm2 does. Sparkle stays in charge and still installs on quit
  ([SPUUpdaterDelegate.h#L425-L440](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUUpdaterDelegate.h#L425-L440)).
  Use the call only to set "update ready" and the version. Returning true
  would hand clemii an install handler but stop all later update cycles.
- **Gentle reminders:** implement `SPUStandardUserDriverDelegate`:
  - `supportsGentleScheduledUpdateReminders` returns true.
  - `standardUserDriverShouldHandleShowingScheduledUpdate(_:andInImmediateFocus:)`
    returns false, so Sparkle never shows a scheduled window on its own. This
    covers the week-later case and critical updates.
  - `standardUserDriverWillHandleShowingUpdate(_:forUpdate:state:)` sets the
    same "update ready" state when the check was not user-initiated.
  - `standardUserDriverWillFinishUpdateSession` clears it if the user skips or
    an error ends the session.
  ([SPUStandardUserDriverDelegate.h#L92-L189](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUStandardUserDriverDelegate.h#L92-L189))
- **Restart to Update:** calls the existing `checkForUpdates()`. With an
  update prepared, Sparkle's user-initiated check resumes it and shows the
  standard window at the "installing" stage with **Install and Relaunch**
  ([SPUUIBasedUpdateDriver.m#L203-L244](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUUIBasedUpdateDriver.m#L203-L244)).
- **Dictation guard:** implement
  `updater(_:shouldPostponeRelaunchForUpdate:untilInvokingBlock:)`. If the
  dictation pipeline is not idle, return true and call the block once it is
  ([SPUUpdaterDelegate.h#L343-L356](https://github.com/sparkle-project/Sparkle/blob/2.9.5/Sparkle/SPUUpdaterDelegate.h#L343-L356)).
  Sparkle does not call this in every case, so the disabled row is the first
  line of defence.
- **Ownership:** `ClemiiUpdateManager` is both delegates and keeps a strong
  reference to everything it passes to Sparkle (Sparkle holds delegates
  weakly).
- **Dot on the icon:** `MenuBarController.applyAsset` replaces the button image
  on every state change, so the dot must be drawn as part of that step, not set
  once.

## Requirements

Each requirement is testable. "Pipeline idle" means no recording, transcribing,
polishing, inserting, onboarding practice or vocabulary sample is in progress
(broader than `DictationCoordinator.isDictationRecording`, which covers
recording only).

1. **R1 - Checks unchanged.** clemii checks once a day while running, with
   `SUEnableAutomaticChecks`, `SUAutomaticallyUpdate` and
   `SUAllowsAutomaticUpdates` still true and no permission prompt on first or
   second launch.
2. **R2 - Ready signal.** When Sparkle prepares an update to install on quit,
   clemii shows a dot on the menu-bar icon within one second.
3. **R3 - Dot in every state.** The dot is visible in every menu-bar icon state
   and in Light and Dark menu bars, and has an accessibility label that
   includes "update ready". The menu-bar assets are template images, so the
   dot is composited into the image (or drawn as a separate layer) to keep
   its colour.
4. **R4 - Panel row.** While a downloaded update waits (Sparkle stage
   downloaded or installing), the panel row reads **Restart to Update** with
   the version. While a found update is not downloaded yet (stage not
   downloaded), it reads **Update Available...**. Otherwise it reads **Check
   for Updates...**.
5. **R5 - Standard window on request only.** Clicking **Restart to Update**
   opens Sparkle's standard window with release notes and **Install and
   Relaunch**.
6. **R6 - No unrequested windows.** A scheduled check, including after a week
   without quitting and for a critical update, never opens an update window or
   activates clemii. It sets the ready signal instead.
7. **R7 - Dictation guard in the panel.** While the pipeline is not idle, the
   row is disabled and reads "Restart after dictation".
8. **R8 - Dictation guard in Sparkle.** If a relaunch is requested while the
   pipeline is not idle, clemii postpones it until the pipeline is idle. The
   dictated text is inserted before clemii quits.
9. **R9 - Install on quit kept.** If the user never clicks the row, the update
   installs when clemii quits, as today.
10. **R10 - Signal cleared.** After the new version launches, or after the user
    skips the update, the dot and the row are gone.
11. **R11 - Manual check unchanged.** With no update ready, **Check for
    Updates...** behaves as UPDATE-02.
12. **R12 - Automatic checks off.** With **Check for updates automatically**
    off (UPDATE-04), no ready signal appears from scheduled checks; a manual
    check still works.
13. **R13 - No Sparkle warning.** The gentle-reminder warning from
    `SPUStandardUserDriver.m#L167` no longer appears in the log.
14. **R14 - Testable in Debug.** Debug builds do not start Sparkle, so a
    launch argument (like the existing `--update-ui-test`) puts the menu bar
    into the "update ready" state for a UI journey test.
15. **R15 - Journey updated.** `user-journeys/app-updates.md` gains a journey
    for the ready signal and the dictation guard, with test mapping, in the
    same change as the code.

## Privacy

- No new network request. The ready signal comes from Sparkle's existing
  check and download.
- Update checks still carry only the User-Agent
  `clemii/<version> (<build>) Sparkle/<version>`. No system profile, no feed
  parameters, no new headers.
- No notification permission, no Dock presence, no new entitlement.
- The ready state is kept in memory. Sparkle's own defaults stay the single
  source for settings.

## Gap analysis

| Best practice | clemii today | Gap |
| --- | --- | --- |
| Daily background check, HTTPS feed, EdDSA verification | Done | None |
| No first-launch permission prompt, automatic checks predefined | Done (`SUEnableAutomaticChecks` true) | None |
| User can turn automatic checks off | Done (UPDATE-04, Sparkle's own setting) | None |
| Manual **Check for Updates...** in the menu bar | Done (UPDATE-02) | None |
| Silent download, install on quit | Done | None |
| Minimal update check data | Done (User-Agent only) | None |
| Gentle reminders for a background app | Missing; Sparkle logs a warning | R2 to R6, R13 |
| Ready signal in the menu bar (Rectangle, Loop, superwhisper, Wispr Flow) | Missing | R2 to R4 |
| No surprise update window | Missing; Sparkle shows one after a week | R6 |
| Never interrupt a dictation (Wispr Flow) | Missing; nothing checks dictation state before a relaunch | R7, R8 |
| User-chosen restart moment | Only by quitting or via the week-later window | R5 |
| Testable update UI | Only the manual check journey has a seam | R14 |

Documentation that already disagrees with the code (fix together with the
implementation, not in this PR):

- `operations/app-updates.md`, Tester experience: "Updates download in the
  background after the tester opts into automatic updates." Automatic
  downloads are on by default (`SUAutomaticallyUpdate` true); there is no
  opt-in.
- `user-journeys/app-updates.md`, UPDATE-01 step 5: "The tester controls when
  clemii relaunches into the update." Today this is only true by quitting or
  through the week-later window.

## Risks

- **Users ignore the dot.** They then update on the next quit, as today. No
  worse than now.
- **A newer release while one waits.** While a prepared update waits, Sparkle
  resumes that update instead of downloading a newer one; the newer one
  follows after the next launch. Acceptable for alpha; verify during
  implementation.
- **Postpone hook not always called.** Sparkle documents that
  `shouldPostponeRelaunch` may be skipped. The disabled row (R7) covers the
  common path.
- **Critical updates become quiet.** R6 also hides critical updates. clemii
  does not mark updates critical today. If it ever does, revisit.
- **Delegate lifetime.** A delegate released early silently restores the old
  behaviour (seen in MonitorControl). Covered by the ownership rule and R13.

## Implementation notes

Where the implementation fills in details the requirements left open:

- **Version shown.** Every alpha carries the plain marketing version
  (`0.1.0`) as `sparkle:shortVersionString`, so the row reads the release name
  from the archive name the pipeline gives it
  (`clemii-<release>-build.<build>.zip`) and falls back to the display version.
  The appcast and the pipeline are unchanged.
- **Row layout.** The version sits on the right of the row, where the other
  rows show their shortcut or status, in the same accent as the dot.
- **Not yet downloaded during a dictation.** The disabled row reads
  **Update after dictation**, since no restart is due yet.
- **Clearing the signal.** Skipping clears it. Closing Sparkle's window keeps a
  downloaded update (it still installs on quit) and clears one that is not
  downloaded (the next scheduled check brings it back). An error clears only
  an update that was never downloaded. `standardUserDriverWillFinishUpdateSession`
  is not used, because Sparkle also calls it when the user closes the window of
  an update that still installs on quit.
- **Pipeline idle.** `DictationCoordinator.pipelineIsIdle` turns true only after
  the transcription task has ended, that is after the text is inserted. Both
  the disabled row and the postponed relaunch use it.
- **Debug seam.** `--update-ready-ui-test` shows the ready state with version
  `0.1.0-alpha.19`; with `--update-ui-test` the row opens the existing stand-in
  alert.

## Open questions for the owner

1. **Install while idle?** Should clemii later install and relaunch by itself
   when it has been idle for a while (Wispr Flow waits about 20 minutes after
   the last dictation)? Recommended: not now; revisit after the menu-bar
   signal ships.
2. **Start at login.** clemii has no login item, so after a quit the user
   starts the new version by hand. Should clemii offer "Open at login"? This
   is separate from updates but affects them.
   **Decided:** yes, with consent. New installs agree in onboarding (switch on
   by default), existing installs can turn it on in Settings > General, and
   clemii uses `SMAppService.mainApp`. An update installed at logout or restart
   then comes back as the new version on the next login, and a running clemii
   keeps its daily update check. See [Open at login](user-journeys/open-at-login.md).
3. **Beta channel.** Keep one alpha feed, or add a stable feed plus an opt-in
   "Include test releases" switch when clemii leaves alpha?
4. **Dot wording and look.** Is a small accent dot on the icon enough, or
   should the panel show a short line such as "Update ready" at the top?
