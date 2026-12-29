# Open at login journey

This document defines when clemii opens by itself after the user logs in.

## Why it matters

clemii is a menu-bar dictation app: if it is not running, fn does nothing and
the user has to remember to start it. Updates depend on it too. A downloaded
update installs when clemii quits, including at logout or restart (UPDATE-01),
but macOS does not start the new version again afterwards, so without a login
item clemii stays closed until the user opens it by hand. Opening at login
brings the updated clemii back after every restart, and keeps it running so the
daily update check (and the anonymous daily count of active Macs it feeds) can
happen at all.

## Invariants

- clemii uses Apple's `SMAppService.mainApp` (ServiceManagement, macOS 13 and
  later). No helper app, no LaunchAgents plist, no deprecated
  `SMLoginItemSetEnabled`.
- clemii never becomes a login item without the user's consent (App Review
  Guideline 2.4.5(iii), Apple's Human Interface Guidelines). It registers only
  when the user finishes onboarding with **Open clemii at login** on, or turns
  the switch on in Settings > General.
- Installs that finished onboarding before this feature are never registered
  silently: they see the switch off in Settings > General.
- The Settings switch shows the status macOS reports, read again whenever the
  page appears or clemii becomes active, because the user can change it in
  System Settings > General > Login Items.
- Debug builds, tests and previews keep the login item in memory, so a
  development build never replaces the installed clemii at login (both share
  the bundle identifier).
- Opening at login sends nothing and stores nothing new. macOS keeps the login
  item; clemii keeps no copy of it.

## Journeys

### LOGIN-001 - Agree in onboarding

Given a new install, when the user reaches the last onboarding step
(`Proof it's really you`), then the footer shows **Open clemii at login**, on
by default. Nothing changes until the user chooses **Start Using clemii**. With the
switch on, clemii registers itself and macOS may show its "Login Item Added"
notification. With the switch off, clemii does not register.

### LOGIN-002 - Change it in Settings

Given clemii is running, when the user opens Settings > General > Startup, then
**Open clemii at login** shows whether clemii is a login item. Turning it on
registers clemii; turning it off removes it. An install that finished
onboarding before this feature sees it off.

### LOGIN-003 - Turned off in System Settings

Given the user turned clemii off in System Settings > General > Login Items
(`requiresApproval`), when they open Settings > General, then the switch is
off, the line below explains that it was turned off in System Settings, and
**Open Login Items** opens that page. Turning the switch on also opens it,
because only the user can allow clemii there again. When they come back, the
switch shows the new status.

## Test ownership

| Journey | Automated coverage |
| --- | --- |
| LOGIN-001 | `LoginItemTests.onboardingDecision`, `LoginItemTests.onboardingFinish`; the real registration and the login after a restart are checked by hand with a signed Release build |
| LOGIN-002 | `LoginItemTests.switchActions`, `LoginItemTests.presentation`, `LoginItemTests.existingInstallIsOff`, `LoginItemTests.settingsSwitch`, `LoginItemTests.sharedIsInMemory` |
| LOGIN-003 | `LoginItemTests.requiresApproval`; System Settings itself is checked by hand |
