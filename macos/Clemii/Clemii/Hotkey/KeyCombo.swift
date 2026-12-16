import AppKit
import Carbon.HIToolbox

/// Persisted representation of the user-chosen activation hotkey.
///
/// Two flavors are supported:
/// - `.modifierOnly`: a single modifier key held alone (Fn, right Option, etc.). This is
///   how Wispr-style "hold-to-talk" works without colliding with system shortcuts.
/// - `.keyCombo`: a regular keyDown combination (`⌘⇧Space` etc.). Note that under sandbox
///   we cannot intercept these, only observe — so they will still trigger any system action
///   bound to the same combo. This is a hard macOS constraint outside Accessibility-tap mode.
struct KeyCombo: Codable, Equatable, Sendable {

    enum Kind: String, Codable, Sendable {
        case modifierOnly
        case keyCombo
    }

    enum SoloModifier: String, Codable, Sendable, CaseIterable {
        case fn
        case rightOption
        case leftOption
        case rightControl
        case leftControl
        case rightCommand
        case rightShift

        var displayName: String {
            switch self {
            case .fn: return "fn"
            case .rightOption: return "Right ⌥"
            case .leftOption: return "Left ⌥"
            case .rightControl: return "Right ⌃"
            case .leftControl: return "Left ⌃"
            case .rightCommand: return "Right ⌘"
            case .rightShift: return "Right ⇧"
            }
        }
    }

    let kind: Kind

    // For .modifierOnly:
    let solo: SoloModifier?

    // For .keyCombo:
    let keyCode: UInt16?
    let modifierFlags: UInt    // raw NSEvent.ModifierFlags value (deviceIndependentFlagsMask only)

    /// Default hotkey on first launch.
    ///
    /// Two different defaults depending on distribution:
    /// * **Direct builds** → `Fn` (modifier-only push-to-talk). Wispr-style UX,
    ///   feels great on Apple keyboards. NSEvent global monitor may need
    ///   Input Monitoring on some macOS versions, but on Direct distribution
    ///   users are already comfortable granting extra permissions.
    /// * **App Store builds** → `⌥Space` (Option + Space). Two-key combo
    ///   registered via the Carbon `RegisterEventHotKey` API — works inside
    ///   the App Sandbox with zero permission prompts. Chosen because it's
    ///   memorable ("Option to talk, Space for speech"), free in virtually
    ///   every productivity app, and works on every macOS keyboard layout.
    ///   Plain `⌘D` was rejected (conflicts with Safari/Finder/Mail),
    ///   `⌘⌥D` was rejected (three keys = awkward), `⌃Space` was rejected
    ///   (conflicts with input-source cycling on multilingual setups, and
    ///   clemii is by definition multilingual). Alfred power-users who have
    ///   already claimed `⌥Space` can rebind in Settings → Hotkey.
    static let defaultHotkey: KeyCombo = {
        #if APP_STORE
        return KeyCombo(
            kind: .keyCombo,
            solo: nil,
            keyCode: UInt16(kVK_Space),
            modifierFlags: NSEvent.ModifierFlags([.option]).rawValue
        )
        #else
        return KeyCombo(kind: .modifierOnly, solo: .fn, keyCode: nil, modifierFlags: 0)
        #endif
    }()

    /// Opens the contextual clemii editor without changing the dictation gesture.
    /// Option-Shift-Space is consistent across keyboard layouts and avoids the
    /// standard macOS shortcuts that use Command-Space or Control-Space.
    static let defaultComposeHotkey = KeyCombo.combo(
        keyCode: UInt16(kVK_Space),
        modifiers: [.option, .shift]
    )

    /// Opens the persona wheel without changing recording state. Option-P is
    /// mnemonic, keyboard-layout independent at the key-code level, and does
    /// not collide with the dictation or Compose defaults.
    static let defaultPersonaHotkey = KeyCombo.combo(
        keyCode: UInt16(kVK_ANSI_P),
        modifiers: [.option]
    )

    /// Starts a hands-free dictation from any app (DR-003). fn-Space is unused by macOS out
    /// of the box. It is a Carbon hot key like the others, so it needs no permission, and
    /// the hot key keeps its Space from reaching the focused app.
    static let defaultHandsFreeHotkey = KeyCombo.combo(
        keyCode: UInt16(kVK_Space),
        modifiers: [.function]
    )

    /// Cancels a running dictation. Registered only while one records.
    static let cancelDictation = KeyCombo.combo(keyCode: UInt16(kVK_Escape), modifiers: [])

    static func combo(keyCode: UInt16, modifiers: NSEvent.ModifierFlags) -> KeyCombo {
        KeyCombo(
            kind: .keyCombo,
            solo: nil,
            keyCode: keyCode,
            modifierFlags: modifiers.intersection(.deviceIndependentFlagsMask).rawValue
        )
    }

    var displayName: String {
        switch kind {
        case .modifierOnly:
            return solo?.displayName ?? "-"
        case .keyCombo:
            return Self.string(forKeyCode: keyCode ?? 0,
                               modifiers: NSEvent.ModifierFlags(rawValue: modifierFlags))
        }
    }

    /// The keys one by one, in the order Apple writes them: fn, then ⌃ ⌥ ⇧ ⌘, then the key
    /// ("Fn-Control-F2", "Option-Shift-Command-Q" in Apple's Mac keyboard shortcuts).
    var keyCaps: [String] {
        switch kind {
        case .modifierOnly:
            return [solo?.displayName ?? "-"]
        case .keyCombo:
            return Self.modifierGlyphs(NSEvent.ModifierFlags(rawValue: modifierFlags))
                + [Self.keyName(for: keyCode ?? 0)]
        }
    }

    nonisolated static func modifierGlyphs(_ modifiers: NSEvent.ModifierFlags) -> [String] {
        var glyphs: [String] = []
        if modifiers.contains(.function) { glyphs.append("fn") }
        if modifiers.contains(.control) { glyphs.append("⌃") }
        if modifiers.contains(.option) { glyphs.append("⌥") }
        if modifiers.contains(.shift) { glyphs.append("⇧") }
        if modifiers.contains(.command) { glyphs.append("⌘") }
        return glyphs
    }

    /// Symbols run together as in a menu ("⌥⇧Space"); fn is a word and keeps its space.
    nonisolated static func string(forKeyCode keyCode: UInt16, modifiers: NSEvent.ModifierFlags) -> String {
        let symbols = modifierGlyphs(modifiers.subtracting(.function)).joined()
        let combo = symbols + keyName(for: keyCode)
        return modifiers.contains(.function) ? "fn " + combo : combo
    }

    /// Keys that macOS reports with the fn flag although fn is not held: the F-row and the
    /// navigation keys. Only for other keys does the flag mean that the user holds fn.
    nonisolated static func reportsFunctionFlagByItself(_ keyCode: UInt16) -> Bool {
        let keys: Set<Int> = [
            kVK_F1, kVK_F2, kVK_F3, kVK_F4, kVK_F5, kVK_F6, kVK_F7, kVK_F8, kVK_F9, kVK_F10,
            kVK_F11, kVK_F12, kVK_F13, kVK_F14, kVK_F15, kVK_F16, kVK_F17, kVK_F18, kVK_F19, kVK_F20,
            kVK_LeftArrow, kVK_RightArrow, kVK_UpArrow, kVK_DownArrow,
            kVK_Home, kVK_End, kVK_PageUp, kVK_PageDown, kVK_ForwardDelete, kVK_Help,
        ]
        return keys.contains(Int(keyCode))
    }

    /// The modifiers of a recorded key press. fn counts only where the user holds it.
    nonisolated static func recordedModifiers(of flags: NSEvent.ModifierFlags, keyCode: UInt16) -> NSEvent.ModifierFlags {
        var modifiers = flags.intersection([.command, .option, .control, .shift])
        if flags.contains(.function), !reportsFunctionFlagByItself(keyCode) { modifiers.insert(.function) }
        return modifiers
    }

    nonisolated static func keyName(for keyCode: UInt16) -> String {
        switch Int(keyCode) {
        case kVK_Space: return "Space"
        case kVK_Return: return "Return"
        case kVK_Escape: return "⎋"
        case kVK_Tab: return "Tab"
        case kVK_Delete: return "⌫"
        case kVK_ForwardDelete: return "⌦"
        case kVK_LeftArrow: return "←"
        case kVK_RightArrow: return "→"
        case kVK_UpArrow: return "↑"
        case kVK_DownArrow: return "↓"
        case kVK_Home: return "Home"
        case kVK_End: return "End"
        case kVK_PageUp: return "Page Up"
        case kVK_PageDown: return "Page Down"
        case kVK_Help: return "Help"
        case kVK_F1: return "F1"; case kVK_F2: return "F2"; case kVK_F3: return "F3"
        case kVK_F4: return "F4"; case kVK_F5: return "F5"; case kVK_F6: return "F6"
        case kVK_F7: return "F7"; case kVK_F8: return "F8"; case kVK_F9: return "F9"
        case kVK_F10: return "F10"; case kVK_F11: return "F11"; case kVK_F12: return "F12"
        case kVK_F13: return "F13"; case kVK_F14: return "F14"; case kVK_F15: return "F15"
        case kVK_F16: return "F16"; case kVK_F17: return "F17"; case kVK_F18: return "F18"
        case kVK_F19: return "F19"; case kVK_F20: return "F20"
        default:
            if let layout = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
               let ptr = TISGetInputSourceProperty(layout, kTISPropertyUnicodeKeyLayoutData) {
                let data = unsafeBitCast(ptr, to: CFData.self) as Data
                return data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> String in
                    let layoutPtr = raw.baseAddress!.assumingMemoryBound(to: UCKeyboardLayout.self)
                    var deadKeys: UInt32 = 0
                    var length = 0
                    var chars = [UniChar](repeating: 0, count: 4)
                    let err = UCKeyTranslate(
                        layoutPtr,
                        keyCode,
                        UInt16(kUCKeyActionDisplay),
                        0,
                        UInt32(LMGetKbdType()),
                        UInt32(kUCKeyTranslateNoDeadKeysBit),
                        &deadKeys,
                        chars.count,
                        &length,
                        &chars
                    )
                    if err == noErr, length > 0 {
                        return String(utf16CodeUnits: chars, count: length).uppercased()
                    }
                    return "Key\(keyCode)"
                }
            }
            return "Key\(keyCode)"
        }
    }
}
