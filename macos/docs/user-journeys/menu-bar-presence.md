# Menu bar presence journey

This document defines where clemii appears on the Mac: in the menu bar always, in the Dock only while one of its windows needs a way back.

## Invariants

- clemii is a menu bar app (`LSUIElement`). With no window open it has no Dock icon and no ⌘-Tab entry.
- Opening the control center or onboarding adds the Dock icon and ⌘-Tab entry, so the window can be found again behind other apps.
- While the Dock icon shows, the menu bar has the standard clemii, Edit, Window and Help menus, so ⌘, (Settings…), ⌘W, ⌘M, ⌘Q, ⌘H, ⌘/ (Help > Keyboard Shortcuts) and the Edit shortcuts work in clemii's windows. Their keys come from the shortcut registry; see [Keyboard shortcuts](keyboard-shortcuts.md). The menus come and go with the Dock icon, so ⌘Q in a panel never quits clemii.
- A minimized window keeps the Dock icon, because the Dock is the only way to restore it.
- When the last window closes, the Dock icon goes away and focus returns to the app the user came from. A clemii panel still on screen keeps focus instead.
- Panels never add a Dock icon: the composer, Hey clemii, the persona wheel and the HUD.
- One owner, `DockPresence`, decides the activation policy from the windows on screen. No other code calls `setActivationPolicy` outside debug journeys.

## Journeys

### MB-001 - The window brings the Dock icon and takes it away

Given clemii is running with no window open, when the user opens the control center from the menu bar, then clemii shows the window in front with a Dock icon. When the user closes it, the Dock icon disappears.

### MB-002 - A minimized window can come back

Given the control center is open, when the user minimizes it, then the Dock icon stays until the window is restored and closed.

### MB-003 - The composer stays a panel

Given no clemii window is open, when the composer appears, then clemii takes the keyboard without adding a Dock icon, and ⌘Q keeps clemii and the draft.

## Test ownership

| Journey | Automated coverage |
| --- | --- |
| MB-001 | `MenuBarPresenceJourneyTests.testClosingTheWindowRemovesTheDockIcon` |
| MB-002 | `MenuBarPresenceJourneyTests.testMinimizedWindowKeepsTheDockIcon` |
| MB-003 | `MenuBarPresenceJourneyTests.testComposerNeverAddsADockIcon` |
