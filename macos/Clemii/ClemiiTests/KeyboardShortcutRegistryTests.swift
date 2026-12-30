// SPDX-License-Identifier: AGPL-3.0-only

import AppKit
import Carbon.HIToolbox
import Foundation
import Testing
@testable import Clemii

/// KS-001: the Keyboard Shortcuts list is generated from `ClemiiShortcuts`, the registry
/// the hot keys, menus and panels read. These tests fail when a binding exists in code
/// that the registry does not know, or when the list and the menus disagree.
@MainActor
@Suite("Keyboard shortcut registry")
struct KeyboardShortcutRegistryTests {
    private func isolatedSettings() -> Settings {
        let suite = "clemii.tests.shortcuts.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return Settings(defaults: defaults)
    }

    // MARK: The generated list

    @Test("Every shortcut appears exactly once in the list")
    func everyShortcutListedOnce() {
        let listed = ClemiiShortcuts.sections(settings: isolatedSettings()).flatMap(\.entries).map(\.id)
        #expect(listed.count == ShortcutID.allCases.count)
        #expect(Set(listed) == Set(ShortcutID.allCases))
        for entry in ClemiiShortcuts.sections(settings: isolatedSettings()).flatMap(\.entries) {
            #expect(!entry.title.isEmpty)
            #expect(!entry.chords.isEmpty)
            #expect(entry.chords.allSatisfy { !$0.displayName.isEmpty }, "\(entry.id) shows its keys")
        }
    }

    @Test("Defaults: fn to dictate, fn Space hands-free, fn ⌃ for the assistant, esc to cancel")
    func defaultKeys() {
        let settings = isolatedSettings()
        func keys(_ id: ShortcutID) -> String {
            ClemiiShortcuts.entry(id, settings: settings).chords.map(\.displayName).joined(separator: " | ")
        }
        #expect(keys(.dictate) == KeyCombo.defaultHotkey.displayName)
        #expect(keys(.handsFree) == "fn Space")
        #expect(keys(.assistant) == "fn ⌃")
        #expect(keys(.cancelDictation) == "esc")
        #expect(keys(.compose) == "⌥⇧Space")
        #expect(keys(.personaWheel) == "⌥P")
        #expect(keys(.composerInsert) == "⌘↩")
        #expect(keys(.composerNewLine) == "⇧↩ | ⌥↩")
        #expect(!ClemiiShortcuts.entry(.dictate, settings: settings).isCustomised)
        // The menus' keys as defined; the list shows them as the keyboard layout adapts them.
        #expect(ClemiiShortcuts.chord(.settings).displayName == "⌘,")
        #expect(ClemiiShortcuts.chord(.keyboardShortcuts).displayName == "⌘/")
        #expect(ClemiiShortcuts.chord(.quit).displayName == "⌘Q")
        #expect(ClemiiShortcuts.chord(.redo).displayName == "⇧⌘Z")
        #expect(ClemiiShortcuts.chord(.hideOthers).displayName == "⌥⌘H")
    }

    @Test("Menu shortcuts are listed as the menu answers to them on this keyboard layout")
    func listFollowsMenuLocalization() throws {
        for id in [ShortcutID.settings, .keyboardShortcuts, .quit, .closeWindow, .undo, .redo] {
            let item = try #require(MainMenu.item(for: id), "\(id) has a menu item built from the registry")
            let listed = try #require(ClemiiShortcuts.chords(id).first)
            #expect(listed.keyEquivalent == item.keyEquivalent.lowercased())
            #expect(listed.keyEquivalentModifierMask == item.keyEquivalentModifierMask.intersection([.control, .option, .shift, .command]))
        }
    }

    @Test("A customised shortcut is listed as the user set it")
    func customisedHotkey() {
        let settings = isolatedSettings()
        settings.hotkey = .combo(keyCode: UInt16(kVK_ANSI_D), modifiers: [.command, .control, .option])
        settings.handsFreeHotkey = .combo(keyCode: UInt16(kVK_ANSI_H), modifiers: [.control, .option])
        settings.hotkeyMode = .toggle

        let dictate = ClemiiShortcuts.entry(.dictate, settings: settings)
        #expect(dictate.chords.map(\.displayName) == ["⌃⌥⌘D"], "Apple's order: ⌃ ⌥ ⇧ ⌘")
        #expect(dictate.isCustomised)
        #expect(dictate.detail == "Press to start, press again to insert.", "The text follows the recording mode")
        let handsFree = ClemiiShortcuts.entry(.handsFree, settings: settings)
        #expect(handsFree.chords.map(\.displayName) == ["⌃⌥H"])
        #expect(handsFree.isCustomised)
        #expect(!ClemiiShortcuts.entry(.compose, settings: settings).isCustomised)
    }

    @Test("A recorded shortcut cannot take another global shortcut's keys")
    func conflictsAreRefused() {
        let settings = isolatedSettings()
        #expect(settings.isTaken(.defaultComposeHotkey, byAnotherThan: .handsFree))
        #expect(settings.isTaken(.defaultHandsFreeHotkey, byAnotherThan: .dictation))
        #expect(!settings.isTaken(.defaultHandsFreeHotkey, byAnotherThan: .handsFree))
    }

    // MARK: Glyphs

    @Test("Modifiers follow Apple's order: fn, ⌃, ⌥, ⇧, ⌘")
    func glyphOrder() {
        let chord = ShortcutChord([.command, .shift, .option, .control, .function], .character("k"))
        #expect(chord.keyCaps == ["fn", "⌃", "⌥", "⇧", "⌘", "K"])
        #expect(chord.displayName == "fn ⌃⌥⇧⌘K")
        let combo = KeyCombo.combo(keyCode: UInt16(kVK_Space), modifiers: [.shift, .function, .option])
        #expect(combo.displayName == "fn ⌥⇧Space", "Space is spelled out")
        #expect(combo.keyCaps == ["fn", "⌥", "⇧", "Space"])
        #expect(ShortcutChord(KeyCombo.cancelDictation).displayName == "esc", "Mac keyboards print esc; SF draws ⎋ like a refresh arrow")
        #expect(KeyCombo(kind: .modifierOnly, solo: .fn, keyCode: nil, modifierFlags: 0).displayName == "fn")
    }

    @Test("fn counts in a recorded shortcut only where the user holds it")
    func recordedFunctionFlag() {
        let flags: NSEvent.ModifierFlags = [.function, .option]
        #expect(KeyCombo.recordedModifiers(of: flags, keyCode: UInt16(kVK_Space)) == [.function, .option])
        #expect(KeyCombo.recordedModifiers(of: flags, keyCode: UInt16(kVK_F5)) == [.option], "F-row keys set fn themselves")
        #expect(KeyCombo.recordedModifiers(of: [.function], keyCode: UInt16(kVK_LeftArrow)) == [])
    }

    @Test("fn registers with Carbon's fn modifier, so fn Space is a no-permission hot key")
    func carbonFunctionMask() {
        #expect(HotkeyManager.carbonModifiers([.function]) == UInt32(kEventKeyModifierFnMask))
        #expect(HotkeyManager.carbonModifiers([.option, .shift]) == UInt32(optionKey | shiftKey))
        #expect(HotkeyManager.carbonModifiers([]) == 0, "Escape alone while a dictation records")
    }

    @Test("Key events match their chord and nothing else")
    func eventMatching() throws {
        func key(_ characters: String, _ code: Int, _ flags: NSEvent.ModifierFlags) throws -> NSEvent {
            try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0,
                                          windowNumber: 0, context: nil, characters: characters,
                                          charactersIgnoringModifiers: characters, isARepeat: false,
                                          keyCode: UInt16(code)))
        }
        let quit = try key("q", kVK_ANSI_Q, [.command])
        #expect(ClemiiShortcuts.chord(.quit).matches(quit))
        #expect(!ClemiiShortcuts.chord(.settings).matches(quit))
        #expect(!ClemiiShortcuts.chord(.quit).matches(try key("q", kVK_ANSI_Q, [.command, .shift])))
        let redo = try key("Z", kVK_ANSI_Z, [.command, .shift])
        #expect(ClemiiShortcuts.chord(.redo).matches(redo))
        #expect(!ClemiiShortcuts.chord(.undo).matches(redo))
        #expect(ClemiiShortcuts.chord(.composerAsk).matches(try key("\r", kVK_ANSI_KeypadEnter, [])), "Enter asks too")
        #expect(!ClemiiShortcuts.chord(.composerAsk).matches(try key("\r", kVK_Return, [.shift])), "⇧↩ adds a line")
    }

    // MARK: Drift between code and registry

    @Test("Every key equivalent in clemii's menus is a registered shortcut")
    func mainMenuUsesRegistry() {
        var unregistered: [String] = []
        var found = 0
        func walk(_ menu: NSMenu) {
            for item in menu.items {
                if let submenu = item.submenu { walk(submenu) }
                guard !item.keyEquivalent.isEmpty else { continue }
                // macOS adds these to every app's menus; clemii binds none of them.
                if item.isAlternate || Self.systemMenuActions.contains(item.action.map(NSStringFromSelector) ?? "") { continue }
                // Window tiling items macOS 26 adds to the Window menu (seen in the merge-queue
                // runner's log); clemii builds none of them. The source scan below still catches
                // any key equivalent written in clemii's own code.
                if item.identifier == nil, Self.systemWindowTilingTitles.contains(item.title) { continue }
                found += 1
                // Built by `ClemiiShortcuts.menuItem`, so its keys came from the registry.
                let known = ShortcutID.allCases.contains { item.identifier == ClemiiShortcuts.menuItemIdentifier($0) }
                if !known { unregistered.append("\(item.title) [\(item.keyEquivalent)]") }
            }
        }
        // A menu that was never installed: AppKit adds window tiling items (Fill, Center,
        // Return to Previous Size) with keys to the installed Window menu on macOS 26, and
        // those are not clemii's.
        let menu = MainMenu.build().menu
        walk(menu)
        #expect(found >= 12, "The app, Edit and Window menus carry their standard shortcuts")
        #expect(unregistered.isEmpty, "Menu items with keys missing from ClemiiShortcuts: \(unregistered)")
        let titles = menu.items.flatMap { $0.submenu?.items ?? [] }.map(\.title)
        #expect(titles.contains("Settings…"))
        #expect(titles.contains("Keyboard Shortcuts"))
    }

    /// Items AppKit inserts into the Edit menu of every app (Start Dictation, Emoji & Symbols).
    private static let systemMenuActions: Set<String> = ["startDictation:", "orderFrontCharacterPalette:"]

    /// Titles of the window tiling items macOS 26 inserts into an app's Window menu.
    private static let systemWindowTilingTitles: Set<String> = ["Fill", "Center", "Return to Previous Size"]

    /// Files that touch keys without binding a clemii shortcut, and why.
    private static let exclusions: [String: String] = [
        "Hotkey/ClemiiShortcuts.swift": "the registry itself",
        "Hotkey/KeyCombo.swift": "names keys for display and recording",
        "Activity/TypingActivityMonitor.swift": "counts typing speed in other apps; binds no key",
        "TextInsertion/TextInserter.swift": "posts ⌘V into the destination app; receives no key",
        "Design/BrandSwitch.swift": "Space toggles a focused switch, the standard control behaviour",
        "Settings/SettingsViewController.swift": "legacy window that nothing instantiates (checked below)",
    ]

    /// Key handlers that bind no literal key but react to keys, per kind and file, with the
    /// registry entry that lists what they react to. A new handler fails until it is listed.
    private static let handlerOwners: [(name: String, pattern: String, owners: [String: ShortcutID])] = [
        ("Escape via cancelOperation", #"func cancelOperation"#, [
            "Meetings/MeetingNotes.swift": .cancelDialog,
            "VerifiedMessages/ClemiiSelectionEditor.swift": .composerClose,
            "ControlCenter/KeyboardShortcutsSheet.swift": .cancelDialog,
            "HUD/PersonaWheelController.swift": .closePanel,
            "Assistant/AssistantCompanionController.swift": .closePanel,
            "Assistant/AssistantWindowController.swift": .closePanel,
        ]),
        ("keyDown override", #"override func keyDown"#, [
            "VerifiedMessages/ClemiiSelectionEditor.swift": .composerAsk,
            "ControlCenter/KeyboardShortcutsSheet.swift": .cancelDialog,
        ]),
        ("key equivalent override", #"override func performKeyEquivalent"#, [
            "MenuBar/MenuBarPanelView.swift": .settings,
            "VerifiedMessages/ClemiiSelectionEditor.swift": .copy,
        ]),
        ("global key monitor", #"addGlobalMonitorForEvents.*(keyDown|flagsChanged|mask)"#, [
            "Hotkey/HotkeyManager.swift": .dictate,
            "Assistant/AssistantCompanionController.swift": .closePanel,
            "Assistant/AssistantWindowController.swift": .closePanel,
        ]),
        ("local key monitor", #"addLocalMonitorForEvents.*(keyDown|flagsChanged|mask)"#, [
            "Hotkey/HotkeyManager.swift": .dictate,
            "Assistant/AssistantCompanionController.swift": .closePanel,
            // Records the user's shortcuts; Escape cancels recording, as in a sheet.
            "Settings/HotkeyRecorderControl.swift": .cancelDialog,
        ]),
    ]

    /// Watches whether the person did the step Show Me points at. No key does anything there, so there is none to list.
    private static let observers = ["global key monitor": "Assistant/CoworkerDesktopControl.swift"]

    @Test("No key is bound in code outside the registry")
    func noUnregisteredBindings() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Clemii")
        let files = try #require(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
        #expect(files.count > 100, "The app's sources were found")

        let rules: [(name: String, pattern: String)] = [
            ("literal key equivalent", #"keyEquivalent(:| =) "[^"]"#),
            ("literal key code", #"keyCode == [0-9]"#),
            ("virtual key constant", #"kVK_"#),
            ("Carbon hot key outside HotkeyManager", #"RegisterEventHotKey\("#),
            ("character comparison", #"charactersIgnoringModifiers"#),
            ("SwiftUI shortcut other than default or cancel", #"\.keyboardShortcut\((?!\.defaultAction|\.cancelAction)"#),
        ]
        var violations: [String] = []
        var scanned = 0
        for file in files {
            let relative = String(file.path.dropFirst(root.path.count + 1))
            let source = try String(contentsOf: file, encoding: .utf8)
            if Self.exclusions[relative] != nil { continue }
            scanned += 1
            for (number, line) in source.components(separatedBy: .newlines).enumerated() {
                for rule in rules where line.range(of: rule.pattern, options: .regularExpression) != nil {
                    if rule.name.hasPrefix("Carbon"), relative == "Hotkey/HotkeyManager.swift" { continue }
                    violations.append("\(relative):\(number + 1) \(rule.name)")
                }
                for handler in Self.handlerOwners
                where line.range(of: handler.pattern, options: .regularExpression) != nil && handler.owners[relative] == nil && Self.observers[handler.name] != relative {
                    violations.append("\(relative):\(number + 1) \(handler.name), not in the registry")
                }
            }
        }
        #expect(scanned > 100)
        #expect(violations.isEmpty, "Bind keys through ClemiiShortcuts and list them: \(violations)")

        // Every file named above still exists, so a stale entry cannot hide a new one.
        let relativePaths = Set(files.map { String($0.path.dropFirst(root.path.count + 1)) })
        let named = Set(Self.exclusions.keys).union(Self.handlerOwners.flatMap { $0.owners.keys })
        #expect(named.subtracting(relativePaths).isEmpty, "Stale entries: \(named.subtracting(relativePaths))")

        // The legacy settings window stays excluded only while nothing can open it.
        let instantiations = try files.filter { file in
            guard file.lastPathComponent != "SettingsViewController.swift" else { return false }
            return try String(contentsOf: file, encoding: .utf8).contains("SettingsViewController(")
        }
        #expect(instantiations.isEmpty, "SettingsViewController is reachable again: register its keys")
    }
}
