// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 clemii contributors

import AppKit
import Carbon.HIToolbox
import CoreGraphics
import Testing
@testable import Clemii

/// DR-006: a short fn tap starts or finishes a dictation and never also runs the macOS
/// Globe key action, such as opening the emoji picker.
@Suite("Globe key echo")
struct GlobeKeyEchoTests {
    private let fn = KeyCombo(kind: .modifierOnly, solo: .fn, keyCode: nil, modifierFlags: 0)
    private let rightOption = KeyCombo(kind: .modifierOnly, solo: .rightOption, keyCode: nil, modifierFlags: 0)
    private let fnSpace = KeyCombo(kind: .keyCombo, solo: nil, keyCode: UInt16(kVK_Space),
                                   modifierFlags: NSEvent.ModifierFlags.function.rawValue)

    @Test("Only the Globe key event of a short tap is dropped")
    func dropsOnlyTheGlobeEcho() {
        #expect(GlobeKeyEcho.shouldDrop(type: .keyDown, keyCode: 179))
        #expect(GlobeKeyEcho.shouldDrop(type: .keyUp, keyCode: 179))
    }

    @Test("fn itself, Escape, Space, E and every other key pass")
    func passesEverythingElse() {
        // fn's own modifier change drives hold to talk, the assistant chord and fn combos.
        #expect(!GlobeKeyEcho.shouldDrop(type: .flagsChanged, keyCode: Int64(kVK_Function)))
        #expect(!GlobeKeyEcho.shouldDrop(type: .flagsChanged, keyCode: 179))
        for keyCode in [kVK_Escape, kVK_Space, kVK_ANSI_E, kVK_Function, kVK_Control] {
            #expect(!GlobeKeyEcho.shouldDrop(type: .keyDown, keyCode: Int64(keyCode)))
            #expect(!GlobeKeyEcho.shouldDrop(type: .keyUp, keyCode: Int64(keyCode)))
        }
    }

    @Test("Only fn alone, while listening and with Accessibility, keeps the tap")
    func suppressesOnlyForFnAlone() {
        #expect(GlobeKeyEcho.shouldSuppress(combo: fn, isListening: true, accessibilityGranted: true))
        #expect(!GlobeKeyEcho.shouldSuppress(combo: fn, isListening: false, accessibilityGranted: true))
        #expect(!GlobeKeyEcho.shouldSuppress(combo: fn, isListening: true, accessibilityGranted: false))
        #expect(!GlobeKeyEcho.shouldSuppress(combo: rightOption, isListening: true, accessibilityGranted: true))
        #expect(!GlobeKeyEcho.shouldSuppress(combo: fnSpace, isListening: true, accessibilityGranted: true))
    }

    @Test("Settings explains the Globe key only when clemii cannot keep the tap")
    func settingsNotice() {
        // No Accessibility and the macOS default (no stored value) or an explicit action.
        #expect(GlobeKeyEcho.needsSettingsNotice(shortcuts: [fn], accessibilityGranted: false, fnUsageType: nil))
        #expect(GlobeKeyEcho.needsSettingsNotice(shortcuts: [rightOption, fn], accessibilityGranted: false, fnUsageType: 2))
        // Globe already set to Do Nothing, Accessibility granted, or fn not used alone.
        #expect(!GlobeKeyEcho.needsSettingsNotice(shortcuts: [fn], accessibilityGranted: false, fnUsageType: 0))
        #expect(!GlobeKeyEcho.needsSettingsNotice(shortcuts: [fn], accessibilityGranted: true, fnUsageType: 2))
        #expect(!GlobeKeyEcho.needsSettingsNotice(shortcuts: [fnSpace, rightOption], accessibilityGranted: false, fnUsageType: 2))
    }
}
