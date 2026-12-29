// SPDX-License-Identifier: AGPL-3.0-only

import AppKit
import SwiftUI
import Carbon.HIToolbox

/// One key chord, as the user presses it.
struct ShortcutChord: Equatable, Sendable {
    enum Key: Equatable, Sendable {
        /// A key with a character, as a menu key equivalent: "q", ",", "[".
        case character(String)
        /// A key without a printable character: Return, Escape, Space.
        case keyCode(UInt16)
        /// A modifier key held on its own, such as fn.
        case solo(KeyCombo.SoloModifier)
        /// Only the modifiers, held together, such as fn and ⌃ for the assistant.
        case modifiersOnly
    }

    var modifiers: NSEvent.ModifierFlags
    var key: Key

    init(_ modifiers: NSEvent.ModifierFlags = [], _ key: Key) {
        self.modifiers = modifiers.intersection([.function, .control, .option, .shift, .command])
        self.key = key
    }

    init(_ combo: KeyCombo) {
        switch combo.kind {
        case .modifierOnly:
            self.init([], .solo(combo.solo ?? .fn))
        case .keyCombo:
            self.init(NSEvent.ModifierFlags(rawValue: combo.modifierFlags), .keyCode(combo.keyCode ?? 0))
        }
    }

    static let returnKey = UInt16(kVK_Return)
    static let keypadEnter = UInt16(kVK_ANSI_KeypadEnter)
    static let escapeKey = UInt16(kVK_Escape)

    /// The keys one by one, in Apple's order: fn, ⌃, ⌥, ⇧, ⌘, then the key.
    var keyCaps: [String] {
        let glyphs = KeyCombo.modifierGlyphs(modifiers)
        switch key {
        case .character(let character):
            // "q" reads as Q, but "ß" must not become "SS".
            let upper = character.uppercased()
            return glyphs + [upper.count == character.count ? upper : character]
        case .keyCode(let code): return glyphs + [KeyCombo.keyName(for: code)]
        case .solo(let solo): return glyphs + [solo.displayName]
        case .modifiersOnly: return glyphs
        }
    }

    /// As a menu shows it: "⌘Q", "⇧⌘Z", "⌥⇧Space", "fn Space", "fn ⌃". Symbols run
    /// together; fn is a word and keeps a space, as `KeyCombo.displayName` writes it.
    var displayName: String {
        let caps = keyCaps
        guard caps.first == "fn", caps.count > 1 else { return caps.joined() }
        return "fn " + caps.dropFirst().joined()
    }

    /// For `NSMenuItem` and `NSButton`.
    var keyEquivalent: String {
        switch key {
        case .character(let character): return character
        case .keyCode(let code):
            switch Int(code) {
            case kVK_Return: return "\r"
            case kVK_Escape: return "\u{1b}"
            case kVK_Space: return " "
            default: return ""
            }
        case .solo, .modifiersOnly: return ""
        }
    }

    var keyEquivalentModifierMask: NSEvent.ModifierFlags { modifiers.subtracting(.function) }

    /// The virtual key code of a key without a character, such as Escape.
    var keyCode: UInt16? {
        if case .keyCode(let code) = key { return code }
        return nil
    }

    /// Whether a key-down event is this chord.
    func matches(_ event: NSEvent) -> Bool {
        guard event.type == .keyDown else { return false }
        var pressed = event.modifierFlags.intersection([.control, .option, .shift, .command])
        if event.modifierFlags.contains(.function), !KeyCombo.reportsFunctionFlagByItself(event.keyCode) {
            pressed.insert(.function)
        }
        switch key {
        case .character(let character):
            return pressed == modifiers && event.charactersIgnoringModifiers?.lowercased() == character
        case .keyCode(let code):
            let codes = code == Self.returnKey ? [Self.returnKey, Self.keypadEnter] : [code]
            return pressed == modifiers && codes.contains(event.keyCode)
        case .solo, .modifiersOnly:
            return false
        }
    }
}

/// Every keyboard shortcut clemii responds to. The single source of truth: the hot keys,
/// the menus and the panels read their keys from here, and the Keyboard Shortcuts page
/// lists exactly these entries, with the user's own keys where they changed them.
/// `KeyboardShortcutRegistryTests` fails when code binds a key that is not listed here.
enum ShortcutID: String, CaseIterable, Sendable {
    // Anywhere on the Mac
    case dictate, handsFree, assistant, compose, personaWheel
    // While a dictation records
    case cancelDictation
    // In the composer
    case composerAsk, composerNewLine, composerInsert, composerClose
    // In clemii's panels
    case closePanel
    // In clemii's windows
    case settings, keyboardShortcuts, back, closeWindow, minimize, hide, hideOthers, quit
    // Editing text in clemii
    case undo, redo, cut, copy, paste, selectAll, find
    // On the page of a meeting (`MeetingTextView` in ClemiiMeetings answers to them)
    case blockUp, blockDown, blockTick, blockDuplicate, blockText, blockHeading, blockChange
    // Sheets and dialogs
    case confirmDialog, cancelDialog
}

struct ShortcutEntry: Equatable, Identifiable, Sendable {
    let id: ShortcutID
    let title: String
    let detail: String
    /// Alternatives: any one of them works.
    let chords: [ShortcutChord]
    /// The user changed these keys in Settings.
    let isCustomised: Bool
}

struct ShortcutSection: Equatable, Identifiable, Sendable {
    let title: String
    let entries: [ShortcutEntry]
    var id: String { title }
}

@MainActor
enum ClemiiShortcuts {
    /// Held together, these open the assistant (`AssistantChordState`).
    nonisolated static let assistantModifiers: NSEvent.ModifierFlags = [.function, .control]

    /// The keys of a shortcut that does not depend on Settings.
    nonisolated static func chord(_ id: ShortcutID) -> ShortcutChord {
        switch id {
        case .assistant: return ShortcutChord(assistantModifiers, .modifiersOnly)
        case .cancelDictation: return ShortcutChord(KeyCombo.cancelDictation)
        case .composerAsk: return ShortcutChord([], .keyCode(ShortcutChord.returnKey))
        case .composerNewLine: return ShortcutChord([.shift], .keyCode(ShortcutChord.returnKey))
        case .composerInsert: return ShortcutChord([.command], .keyCode(ShortcutChord.returnKey))
        case .composerClose, .closePanel, .cancelDialog: return ShortcutChord([], .keyCode(ShortcutChord.escapeKey))
        case .confirmDialog: return ShortcutChord([], .keyCode(ShortcutChord.returnKey))
        case .settings: return ShortcutChord([.command], .character(","))
        case .keyboardShortcuts: return ShortcutChord([.command], .character("/"))
        case .back: return ShortcutChord([.command], .character("["))
        case .closeWindow: return ShortcutChord([.command], .character("w"))
        case .minimize: return ShortcutChord([.command], .character("m"))
        case .hide: return ShortcutChord([.command], .character("h"))
        case .hideOthers: return ShortcutChord([.option, .command], .character("h"))
        case .quit: return ShortcutChord([.command], .character("q"))
        case .undo: return ShortcutChord([.command], .character("z"))
        case .redo: return ShortcutChord([.shift, .command], .character("z"))
        case .cut: return ShortcutChord([.command], .character("x"))
        case .copy: return ShortcutChord([.command], .character("c"))
        case .paste: return ShortcutChord([.command], .character("v"))
        case .selectAll: return ShortcutChord([.command], .character("a"))
        case .find: return ShortcutChord([.command], .character("f"))
        case .blockUp: return ShortcutChord([.control, .command], .keyCode(UInt16(kVK_UpArrow)))
        case .blockDown: return ShortcutChord([.control, .command], .keyCode(UInt16(kVK_DownArrow)))
        case .blockTick: return ShortcutChord([.command], .keyCode(ShortcutChord.returnKey))
        case .blockDuplicate: return ShortcutChord([.command], .character("d"))
        case .blockChange: return ShortcutChord([.command], .character("j"))
        case .blockText: return ShortcutChord([.option, .command], .character("0"))
        case .blockHeading: return ShortcutChord([.option, .command], .character("1"))
        case .dictate: return ShortcutChord(KeyCombo.defaultHotkey)
        case .handsFree: return ShortcutChord(KeyCombo.defaultHandsFreeHotkey)
        case .compose: return ShortcutChord(KeyCombo.defaultComposeHotkey)
        case .personaWheel: return ShortcutChord(KeyCombo.defaultPersonaHotkey)
        }
    }

    /// The keys in use now, with the user's own where they changed them.
    static func chords(_ id: ShortcutID, settings: Settings = .shared) -> [ShortcutChord] {
        switch id {
        case .dictate: return [ShortcutChord(settings.hotkey)]
        case .handsFree: return [ShortcutChord(settings.handsFreeHotkey)]
        case .compose: return [ShortcutChord(settings.composeHotkey)]
        case .personaWheel: return [ShortcutChord(settings.personaHotkey)]
        case .composerNewLine:
            return [chord(id), ShortcutChord([.option], .keyCode(ShortcutChord.returnKey))]
        default: return [menuChord(id) ?? chord(id)]
        }
    }

    /// The keys a menu item really answers to. AppKit adapts key equivalents to the
    /// keyboard layout (`NSMenuItem.allowsAutomaticKeyEquivalentLocalization`), so ⌘/ can
    /// become ⌘ß on a German layout; the list shows what the menu shows.
    private static func menuChord(_ id: ShortcutID) -> ShortcutChord? {
        guard let item = MainMenu.item(for: id), !item.keyEquivalent.isEmpty else { return nil }
        let mask = item.keyEquivalentModifierMask.intersection([.control, .option, .shift, .command])
        return ShortcutChord(mask, .character(item.keyEquivalent.lowercased()))
    }

    static func menuItemIdentifier(_ id: ShortcutID) -> NSUserInterfaceItemIdentifier {
        NSUserInterfaceItemIdentifier("clemii.shortcut.\(id.rawValue)")
    }

    static func isCustomised(_ id: ShortcutID, settings: Settings = .shared) -> Bool {
        switch id {
        case .dictate: return settings.hotkey != .defaultHotkey
        case .handsFree: return settings.handsFreeHotkey != .defaultHandsFreeHotkey
        case .compose: return settings.composeHotkey != .defaultComposeHotkey
        case .personaWheel: return settings.personaHotkey != .defaultPersonaHotkey
        default: return false
        }
    }

    static func entry(_ id: ShortcutID, settings: Settings = .shared) -> ShortcutEntry {
        let (title, detail) = text(id, settings: settings)
        return ShortcutEntry(id: id, title: title, detail: detail,
                             chords: chords(id, settings: settings),
                             isCustomised: isCustomised(id, settings: settings))
    }

    /// The list the Keyboard Shortcuts page shows. Every `ShortcutID` appears exactly once.
    static func sections(settings: Settings = .shared) -> [ShortcutSection] {
        let groups: [(String, [ShortcutID])] = [
            ("Anywhere on your Mac", [.dictate, .handsFree, .assistant, .compose, .personaWheel]),
            ("While clemii is listening", [.cancelDictation]),
            ("In the composer", [.composerAsk, .composerNewLine, .composerInsert, .composerClose]),
            ("In clemii panels", [.closePanel]),
            ("In clemii windows", [.settings, .keyboardShortcuts, .back, .closeWindow, .minimize, .hide, .hideOthers, .quit]),
            ("Editing text", [.undo, .redo, .cut, .copy, .paste, .selectAll, .find]),
            ("In a meeting", [.blockUp, .blockDown, .blockTick, .blockDuplicate, .blockText, .blockHeading, .blockChange]),
            ("Sheets and dialogs", [.confirmDialog, .cancelDialog]),
        ]
        return groups.map { title, ids in
            ShortcutSection(title: title, entries: ids.map { entry($0, settings: settings) })
        }
    }

    /// A menu item whose keys come from the registry.
    static func menuItem(_ id: ShortcutID, title: String, action: Selector?) -> NSMenuItem {
        let chord = chord(id)
        let item = NSMenuItem(title: title, action: action, keyEquivalent: chord.keyEquivalent)
        item.keyEquivalentModifierMask = chord.keyEquivalentModifierMask
        item.identifier = menuItemIdentifier(id)
        return item
    }

    /// Gives a button the keys of a shortcut.
    static func bind(_ button: NSButton, to id: ShortcutID) {
        let chord = chord(id)
        button.keyEquivalent = chord.keyEquivalent
        button.keyEquivalentModifierMask = chord.keyEquivalentModifierMask
    }

    private static func text(_ id: ShortcutID, settings: Settings) -> (String, String) {
        switch id {
        case .dictate:
            switch settings.hotkeyMode {
            case .pushToTalk: return ("Dictate", "Hold to talk: hold while you speak, release to insert.")
            case .toggle: return ("Dictate", "Press to start, press again to insert.")
            }
        case .handsFree:
            return ("Dictate hands-free", "Starts a recording you don't hold, for up to \(AudioRecorder.describe(limit: AudioRecorder.handsFreeMaxDuration)). Press it or the dictation shortcut again to insert.")
        case .assistant: return ("Talk to the assistant", "Hold while you speak, release to send.")
        case .compose: return ("Compose with clemii", "Edit the selection, or start a new message.")
        case .personaWheel: return ("Persona wheel", "Choose how clemii writes your next dictation.")
        case .cancelDictation: return ("Cancel dictation", "Stops listening and throws the recording away. Nothing is inserted.")
        case .composerAsk: return ("Ask clemii", "Sends your request.")
        case .composerNewLine: return ("New line", "Adds a line to your request.")
        case .composerInsert: return ("Insert", "Puts the message into the app you came from.")
        case .composerClose: return ("Close the composer", "Stops a running request first.")
        case .closePanel: return ("Close a panel", "Closes the persona wheel, or stops the assistant.")
        case .settings: return ("Settings", "Also in the clemii menu bar menu.")
        case .keyboardShortcuts: return ("Keyboard shortcuts", "Shows this list. Also in the Help menu and in General.")
        case .back: return ("Back", "Returns to the previous settings page.")
        case .closeWindow: return ("Close window", "")
        case .minimize: return ("Minimize", "")
        case .hide: return ("Hide clemii", "")
        case .hideOthers: return ("Hide others", "")
        case .quit: return ("Quit clemii", "Also in the clemii menu bar menu.")
        case .undo: return ("Undo", "")
        case .redo: return ("Redo", "")
        case .cut: return ("Cut", "")
        case .copy: return ("Copy", "")
        case .paste: return ("Paste", "")
        case .selectAll: return ("Select all", "")
        case .find: return ("Find", "In the notes or the transcript of a meeting.")
        case .blockUp: return ("Move up", "The line, or all that are selected.")
        case .blockDown: return ("Move down", "The line, or all that are selected.")
        case .blockTick: return ("Tick a task", "")
        case .blockDuplicate: return ("Duplicate", "")
        case .blockChange: return ("Change with clemii AI", "What is selected, or the line.")
        case .blockText: return ("Turn into text", "")
        case .blockHeading: return ("Turn into a heading", "")
        case .confirmDialog: return ("Confirm", "The highlighted button, such as Done or Save.")
        case .cancelDialog: return ("Cancel", "Closes the sheet without changes.")
        }
    }
}

extension View {
    /// The registry's shortcut for a SwiftUI button. Only shortcuts with a letter or a sign fit here.
    @ViewBuilder func shortcut(_ id: ShortcutID) -> some View {
        let chord = ClemiiShortcuts.chord(id)
        if let key = chord.keyEquivalent.first {
            keyboardShortcut(KeyEquivalent(key), modifiers: SwiftUI.EventModifiers(chord.keyEquivalentModifierMask))
        } else { self }
    }
}

private extension SwiftUI.EventModifiers {
    init(_ flags: NSEvent.ModifierFlags) {
        self = []
        for (flag, own) in [(NSEvent.ModifierFlags.command, SwiftUI.EventModifiers.command), (.option, .option), (.control, .control), (.shift, .shift)] where flags.contains(flag) { insert(own) }
    }
}
