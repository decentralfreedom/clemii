// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 clemii contributors

import AppKit
import CoreGraphics
import OSLog

/// What macOS does with a short tap on fn alone, and whether clemii keeps that tap (DR-006).
///
/// A keyboard with a Globe key follows a short lone fn tap with a key-down and key-up of
/// key code 179. macOS runs the System Settings > Keyboard "Press 🌐 key to" action (Show
/// Emoji & Symbols by default) from that key event, not from fn's own modifier change, so
/// a hold, or fn used with another key, never runs it. While fn alone is a clemii shortcut,
/// clemii drops that one event and macOS sees no Globe press; fn's modifier changes and every
/// other key pass untouched.
nonisolated enum GlobeKeyEcho {
    /// The key code a Globe keyboard sends after a short lone fn tap.
    static let keyCode: Int64 = 179

    /// `AppleFnUsageType` in `com.apple.HIToolbox`: 0 is "Do Nothing". A missing value means
    /// the macOS default, which is an action (Show Emoji & Symbols or Change Input Source).
    static let doNothingUsageType = 0

    static func shouldDrop(type: CGEventType, keyCode: Int64) -> Bool {
        (type == .keyDown || type == .keyUp) && keyCode == Self.keyCode
    }

    /// Whether the shortcut is fn alone, the only shortcut a Globe tap can come from.
    static func isFnAlone(_ combo: KeyCombo) -> Bool {
        combo.kind == .modifierOnly && combo.solo == .fn
    }

    /// The tap needs Accessibility; without it clemii cannot keep the Globe press.
    static func shouldSuppress(combo: KeyCombo, isListening: Bool, accessibilityGranted: Bool) -> Bool {
        isListening && accessibilityGranted && isFnAlone(combo)
    }

    /// Settings explains the Globe action only when fn alone is a clemii shortcut, clemii
    /// cannot keep the tap, and the Globe key is not already set to Do Nothing.
    static func needsSettingsNotice(shortcuts: [KeyCombo], accessibilityGranted: Bool, fnUsageType: Int?) -> Bool {
        guard !accessibilityGranted, shortcuts.contains(where: isFnAlone) else { return false }
        return fnUsageType != doNothingUsageType
    }

    /// The user's "Press 🌐 key to" choice, nil when it was never changed from the default.
    static func currentFnUsageType() -> Int? {
        let domain = "com.apple.HIToolbox" as CFString
        // Preferences of another domain are cached for the life of the process.
        CFPreferencesAppSynchronize(domain)
        return CFPreferencesCopyAppValue("AppleFnUsageType" as CFString, domain) as? Int
    }
}

/// An active session event tap that drops only the Globe key event that follows a short
/// lone fn tap (`GlobeKeyEcho`). It sees every key-down and key-up on the system, so it runs
/// on its own thread: a busy main thread must never delay the user's typing.
final class GlobeKeySuppressor {
    private let tap = GlobeKeyTap()
    private(set) var isRunning = false

    /// Starts the tap when Accessibility allows it; safe to call on every fn press.
    func startIfPossible(accessibilityGranted: Bool) {
        guard !isRunning, accessibilityGranted else { return }
        isRunning = true
        let tap = self.tap
        GlobeKeyTapThread.shared.perform { tap.install() }
    }

    func stop() {
        guard isRunning else { return }
        isRunning = false
        let tap = self.tap
        GlobeKeyTapThread.shared.perform { tap.remove() }
    }

    deinit {
        let tap = self.tap
        GlobeKeyTapThread.shared.perform { tap.remove() }
    }
}

/// The tap itself. Every member is used only on `GlobeKeyTapThread`, which also runs its
/// callback, so no callback can be in flight while the tap is installed or removed.
nonisolated private final class GlobeKeyTap: @unchecked Sendable {
    private static let log = Logger(subsystem: "com.decentralfreedom.clemii", category: "Hotkey")
    private var port: CFMachPort?
    private var source: CFRunLoopSource?

    func install() {
        guard port == nil else { return }
        let mask = CGEventMask(1 << CGEventType.keyDown.rawValue) | CGEventMask(1 << CGEventType.keyUp.rawValue)
        guard let port = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: mask,
            callback: { _, type, event, userInfo in
                if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                    if let userInfo {
                        Unmanaged<GlobeKeyTap>.fromOpaque(userInfo).takeUnretainedValue().reenable()
                    }
                    return Unmanaged.passUnretained(event)
                }
                let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
                return GlobeKeyEcho.shouldDrop(type: type, keyCode: keyCode) ? nil : Unmanaged.passUnretained(event)
            },
            userInfo: Unmanaged.passUnretained(self).toOpaque()
        ) else {
            Self.log.error("Globe key tap could not be created")
            return
        }
        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0)
        CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
        CGEvent.tapEnable(tap: port, enable: true)
        self.port = port
        self.source = source
        Self.log.info("Globe key tap installed")
    }

    func remove() {
        guard let port else { return }
        CGEvent.tapEnable(tap: port, enable: false)
        if let source { CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source, .commonModes) }
        CFMachPortInvalidate(port)
        self.port = nil
        source = nil
    }

    private func reenable() {
        guard let port else { return }
        CGEvent.tapEnable(tap: port, enable: true)
    }
}

/// One long-lived thread with its own run loop for the Globe key tap.
nonisolated private final class GlobeKeyTapThread: Thread, @unchecked Sendable {
    static let shared: GlobeKeyTapThread = {
        let thread = GlobeKeyTapThread()
        thread.name = "clemii.globe-key-tap"
        thread.qualityOfService = .userInteractive
        thread.start()
        thread.ready.wait()
        return thread
    }()

    private let ready = DispatchSemaphore(value: 0)
    private var runLoop: CFRunLoop?

    override func main() {
        runLoop = CFRunLoopGetCurrent()
        // A run loop without a source returns at once; this timer keeps it waiting.
        let keepAlive = CFRunLoopTimerCreateWithHandler(nil, .greatestFiniteMagnitude, 0, 0, 0) { _ in }
        CFRunLoopAddTimer(runLoop, keepAlive, .commonModes)
        ready.signal()
        while true { CFRunLoopRun() }
    }

    func perform(_ block: @escaping @Sendable () -> Void) {
        guard let runLoop else { return }
        CFRunLoopPerformBlock(runLoop, CFRunLoopMode.commonModes.rawValue, block)
        CFRunLoopWakeUp(runLoop)
    }
}
