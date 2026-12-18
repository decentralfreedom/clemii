# Keyboard shortcuts journey

This document defines where the user finds every keyboard shortcut clemii responds to, and how the list stays true to the keys the app binds.

## Invariants

- One registry, `ClemiiShortcuts` (`Hotkey/ClemiiShortcuts.swift`), names every shortcut. The hot keys, the main menu, the menu bar menu, the composer, the panels and the sheets read their keys from it, and the list is generated from it. A new shortcut added to the registry appears in the list without further work.
- `KeyboardShortcutRegistryTests` fails when code binds a key outside the registry: a literal key equivalent, a literal key code, a Carbon hot key outside `HotkeyManager`, a character comparison, a SwiftUI shortcut other than the default or cancel action, an Escape handler (`cancelOperation`) or a global key monitor that no registry entry owns. Files that touch keys without binding a shortcut are listed in the test with the reason.
- Shortcuts the user recorded (dictation, hands-free, Compose, persona wheel) are listed with the user's keys and marked "Set by you."
- Keys use Apple's glyphs and order: fn, then ⌃ ⌥ ⇧ ⌘, then the key; ↩ for Return; Escape and Space as printed on the keys, "esc" and "Space" (SF Symbols draws ⎋ like a refresh arrow, so clemii does not use it outside AppKit menus).
- Menu shortcuts are listed as the menu answers to them. AppKit adapts menu key equivalents to the keyboard layout (`NSMenuItem.allowsAutomaticKeyEquivalentLocalization`), so ⌘/ is listed as ⌘ß on a German layout, as the Help menu shows it.
- The list is a sheet, not a settings page. Done (Return) or Escape closes it.

## Journeys

### KS-001 - Find every shortcut

Given the control center is open, when the user clicks the keyboard button at the bottom of the sidebar (tooltip and accessibility label "Keyboard shortcuts"), chooses Help > Keyboard Shortcuts, presses ⌘/ in a clemii window, chooses "Keyboard Shortcuts..." in the menu bar menu, or clicks "Show All..." next to Keyboard shortcuts in General, then a sheet lists every shortcut in two columns, grouped as: Anywhere on your Mac; While clemii is listening; In the composer; In clemii panels; In clemii windows; Editing text; Sheets and dialogs. From the menu bar menu with no window open, the control center opens first, then the sheet. Escape or Done closes it.

## Test ownership

| Journey | Coverage |
| --- | --- |
| KS-001 | `KeyboardShortcutsJourneyTests` (sidebar button and Escape, Help menu and Done, ⌘/, menu bar menu), `KeyboardShortcutRegistryTests` (every shortcut listed once, defaults, a customised hotkey, conflicts refused, glyph order, fn in recorded shortcuts, Carbon fn mask, event matching, menu keys built from the registry, the list follows the menu's layout adaptation, no key bound outside the registry); screenshots in light and dark with `--preview-general --preview-keyboard-shortcuts` |
