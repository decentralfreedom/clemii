import AppKit
import Carbon.HIToolbox
import OSLog

/// System-wide hotkey listener. Uses **Carbon `RegisterEventHotKey`**, the same API
/// other macOS hotkey apps and libraries use (Alfred, Raycast, KeyboardShortcuts,
/// Sindre Sorhus's HotKey). The OS owns the registration and calls our handler, so
/// there is no Input Monitoring or Accessibility permission to grant. A registered hot
/// key is also consumed: the focused app never receives the keystroke.
///
/// Carbon emits both `kEventHotKeyPressed` and `kEventHotKeyReleased`, so push-to-talk
/// (hold to record, release to transcribe) is supported out of the box. A combo that
/// includes fn registers with `kEventKeyModifierFnMask` (CarbonEvents.h: "the Fn key was
/// pressed when this keyboard event was generated"), which is how fn-Space works.
///
/// Modifier-only hotkeys (fn alone, right Option...) aren't representable as Carbon hotkeys,
/// so for those we fall back to a `flagsChanged` event monitor.
@MainActor
final class HotkeyManager {

    private static let log = Logger(subsystem: "com.decentralfreedom.clemii", category: "Hotkey")

    var onPress: (() -> Void)?
    var onRelease: (() -> Void)?
    var onAssistantChord: (() -> Void)?
    var onAssistantRelease: (() -> Void)?
    private var assistantChord = AssistantChordState()

    /// Also fires while fn is held, for a key the user may press with fn still down,
    /// such as Escape during a hold-to-talk dictation on the fn key.
    var alsoWhileFnHeld = false

    private(set) var combo: KeyCombo = .defaultHotkey
    private var hotKeyRefs: [EventHotKeyRef] = []
    private var hotKeyIDs: [UInt32] = []
    private var modifierMonitor: Any?
    private var modifierLocalMonitor: Any?
    private var isHeld = false
    /// Keeps a short fn tap from also opening the macOS emoji picker (DR-006).
    private let globeKeySuppressor = GlobeKeySuppressor()

    /// Registry mapping a Carbon hotkey id to its `HotkeyManager`. Carbon handlers are
    /// `@convention(c)`, so they can't capture `self`; we look it up from the id passed
    /// in the event payload.
    nonisolated(unsafe) private static var registry: [UInt32: WeakBox] = [:]
    nonisolated(unsafe) private static var nextID: UInt32 = 1
    nonisolated(unsafe) private static var sharedHotKeyHandler: EventHandlerRef?
    private final class WeakBox { weak var manager: HotkeyManager?; init(_ m: HotkeyManager) { manager = m } }

    /// Whether the hot key is registered or monitored right now.
    var isActive: Bool { !hotKeyRefs.isEmpty || modifierMonitor != nil }

    init(combo: KeyCombo = .defaultHotkey) {
        self.combo = combo
    }

    func update(combo: KeyCombo) {
        // Bail if nothing changed: `DictationCoordinator.applySettings()` fires on every
        // Settings mutation (including each tick of the creativity slider), so without
        // this guard the hotkey monitor restarts hundreds of times during a slider drag
        // and briefly toggles the Carbon registration off and on under the user.
        guard combo != self.combo else { return }
        self.combo = combo
        isHeld = false
        // Re-install with the new combo if we were already running.
        if isActive {
            stop()
            start()
        }
    }

    func start() {
        stop()
        switch combo.kind {
        case .keyCombo:
            installCarbonHotkey()
            if onAssistantChord != nil { installModifierMonitor() }
        case .modifierOnly:
            installModifierMonitor()
            updateGlobeKeySuppression()
        }
        Self.log.info("HotkeyManager.start kind=\(String(describing: self.combo.kind), privacy: .public) combo=\(self.combo.displayName, privacy: .public)")
    }

    func stop() {
        for ref in hotKeyRefs { UnregisterEventHotKey(ref) }
        hotKeyRefs = []
        for id in hotKeyIDs { Self.registry.removeValue(forKey: id) }
        hotKeyIDs = []
        if let m = modifierMonitor { NSEvent.removeMonitor(m); modifierMonitor = nil }
        if let m = modifierLocalMonitor { NSEvent.removeMonitor(m); modifierLocalMonitor = nil }
        isHeld = false
        assistantChord = AssistantChordState()
        globeKeySuppressor.stop()
    }

    /// While fn alone is this shortcut, a short fn tap belongs to clemii, not to the macOS
    /// Globe key action. Accessibility granted after launch takes effect at the next fn press.
    private func updateGlobeKeySuppression() {
        let granted = PermissionsChecker.isAccessibilityGranted
        if GlobeKeyEcho.shouldSuppress(combo: combo, isListening: modifierMonitor != nil,
                                       accessibilityGranted: granted) {
            globeKeySuppressor.startIfPossible(accessibilityGranted: granted)
        } else {
            globeKeySuppressor.stop()
        }
    }

    deinit {
        for ref in hotKeyRefs { UnregisterEventHotKey(ref) }
        if let m = modifierMonitor { NSEvent.removeMonitor(m) }
        if let m = modifierLocalMonitor { NSEvent.removeMonitor(m) }
    }

    // MARK: - Carbon hotkey path

    /// Carbon's modifier mask for a combo's modifiers, including fn.
    nonisolated static func carbonModifiers(_ modifiers: NSEvent.ModifierFlags) -> UInt32 {
        var carbon: UInt32 = 0
        if modifiers.contains(.command) { carbon |= UInt32(cmdKey) }
        if modifiers.contains(.option) { carbon |= UInt32(optionKey) }
        if modifiers.contains(.control) { carbon |= UInt32(controlKey) }
        if modifiers.contains(.shift) { carbon |= UInt32(shiftKey) }
        if modifiers.contains(.function) { carbon |= UInt32(kEventKeyModifierFnMask) }
        return carbon
    }

    private func installCarbonHotkey() {
        guard let keyCode = combo.keyCode else { return }

        let handlerStatus = Self.installSharedCarbonHandlerIfNeeded()
        guard handlerStatus == noErr else {
            Self.log.error("InstallEventHandler failed with OSStatus \(handlerStatus)")
            return
        }

        let modifiers = NSEvent.ModifierFlags(rawValue: combo.modifierFlags)
        var masks = [Self.carbonModifiers(modifiers)]
        if alsoWhileFnHeld, !modifiers.contains(.function) {
            masks.append(Self.carbonModifiers(modifiers.union(.function)))
        }
        for mask in masks { register(keyCode: keyCode, carbonModifiers: mask) }
    }

    private func register(keyCode: UInt16, carbonModifiers: UInt32) {
        // A unique 32-bit id per registration, with a back-pointer to this manager.
        Self.nextID &+= 1
        let id = Self.nextID
        Self.registry[id] = WeakBox(self)

        // Carbon delivers both press and release events for this unique id.
        let signature: OSType = 0x44_43_54_4C  // "DCTL", an arbitrary 4cc unique to us
        var ref: EventHotKeyRef?
        let regStatus = RegisterEventHotKey(
            UInt32(keyCode),
            carbonModifiers,
            EventHotKeyID(signature: signature, id: id),
            GetApplicationEventTarget(),
            0,
            &ref
        )
        guard regStatus == noErr, let ref else {
            Self.log.error("RegisterEventHotKey failed with OSStatus \(regStatus)")
            Self.registry.removeValue(forKey: id)
            return
        }
        hotKeyRefs.append(ref)
        hotKeyIDs.append(id)
    }

    /// Carbon allows a callback to be installed only once for the same target.
    /// Every clemii shortcut shares this process-wide callback and dispatches by
    /// its unique hotkey id through `registry`.
    private static func installSharedCarbonHandlerIfNeeded() -> OSStatus {
        if sharedHotKeyHandler != nil { return noErr }
        var eventSpecs = [
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard),
                          eventKind: UInt32(kEventHotKeyPressed)),
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard),
                          eventKind: UInt32(kEventHotKeyReleased))
        ]
        var handlerRef: EventHandlerRef?
        let handlerStatus = InstallEventHandler(
            GetApplicationEventTarget(),
            carbonHotKeyHandler,
            eventSpecs.count, &eventSpecs,
            nil,
            &handlerRef
        )
        guard handlerStatus == noErr else {
            return handlerStatus
        }
        sharedHotKeyHandler = handlerRef
        return noErr
    }

    fileprivate func dispatchCarbonEvent(kind: UInt32) {
        if Int(kind) == kEventHotKeyPressed {
            guard !isHeld else { return }
            isHeld = true
            onPress?()
        } else if Int(kind) == kEventHotKeyReleased {
            guard isHeld else { return }
            isHeld = false
            onRelease?()
        }
    }

    // MARK: - Modifier-only path
    //
    // Carbon doesn't know how to register a "modifier alone" as a hotkey, so for fn,
    // right Option or right Shift we keep an `NSEvent` flagsChanged monitor. These don't
    // require Input Monitoring: modifier flag changes are observable by every app.
    // A monitor cannot consume events, so for fn alone `GlobeKeySuppressor` also drops the
    // Globe key event of a short tap, with the Accessibility permission auto-paste uses.

    private func installModifierMonitor() {
        let mask: NSEvent.EventTypeMask = [.flagsChanged]
        modifierMonitor = NSEvent.addGlobalMonitorForEvents(matching: mask) { [weak self] event in
            guard let self else { return }
            MainActor.assumeIsolated { self.handleModifierFlags(event: event) }
        }
        modifierLocalMonitor = NSEvent.addLocalMonitorForEvents(matching: mask) { [weak self] event in
            guard let self else { return event }
            self.handleModifierFlags(event: event)
            return event
        }
    }

    private func handleModifierFlags(event: NSEvent) {
        if onAssistantChord != nil {
            let action = assistantChord.update(flags: event.modifierFlags)
            if action == .activate {
                isHeld = false
                onAssistantChord?()
                return
            }
            if action == .release { onAssistantRelease?(); return }
            if action == .consume { return }
        }
        guard let solo = combo.solo else { return }
        let pressed = solo.isPressed(in: event)
        if pressed && !isHeld {
            isHeld = true
            if solo == .fn, !globeKeySuppressor.isRunning { updateGlobeKeySuppression() }
            onPress?()
        } else if !pressed && isHeld {
            isHeld = false
            onRelease?()
        }
    }

    // MARK: - Carbon to Swift bridge

    fileprivate static func lookup(id: UInt32) -> HotkeyManager? {
        registry[id]?.manager
    }
}

/// Consume the entire chord, including release, so Fn cannot start a second
/// dictation when Control is released first. Either press order is supported.
struct AssistantChordState {
    enum Action { case activate, release, consume, pass }
    private var latched = false
    private var released = false
    mutating func update(flags: NSEvent.ModifierFlags) -> Action {
        let relevant = flags.intersection([.function, .control, .command, .option, .shift])
        if latched {
            let release = !released && !relevant.isSuperset(of: [.function, .control])
            if release { released = true }
            if !flags.contains(.function) && !flags.contains(.control) { latched = false; released = false }
            if release { return .release }
            return .consume
        }
        if relevant == ClemiiShortcuts.assistantModifiers {
            latched = true
            released = false
            return .activate
        }
        return .pass
    }
}

/// C-callable Carbon event handler. Looks up our HotkeyManager via the hotkey id, then
/// dispatches into Swift on the main actor. Carbon already delivers on the main thread
/// (we attach to `GetApplicationEventTarget`), but we hop through `DispatchQueue.main`
/// to satisfy the actor boundary cleanly.
private let carbonHotKeyHandler:
    @convention(c) (EventHandlerCallRef?, EventRef?, UnsafeMutableRawPointer?) -> OSStatus
= { _, event, _ in
    guard let event else { return noErr }
    var hkID = EventHotKeyID()
    let status = GetEventParameter(
        event,
        EventParamName(kEventParamDirectObject),
        EventParamType(typeEventHotKeyID),
        nil,
        MemoryLayout<EventHotKeyID>.size,
        nil,
        &hkID
    )
    guard status == noErr else { return status }
    let kind = GetEventKind(event)
    let id = hkID.id
    DispatchQueue.main.async {
        HotkeyManager.lookup(id: id)?.dispatchCarbonEvent(kind: kind)
    }
    return noErr
}

extension KeyCombo.SoloModifier {
    fileprivate func isPressed(in event: NSEvent) -> Bool {
        let raw = event.modifierFlags.rawValue
        switch self {
        case .fn:           return event.modifierFlags.contains(.function)
        case .leftControl:  return raw & 0x00000001 != 0
        case .rightShift:   return raw & 0x00000004 != 0
        case .rightCommand: return raw & 0x00000010 != 0
        case .leftOption:   return raw & 0x00000020 != 0
        case .rightOption:  return raw & 0x00000040 != 0
        case .rightControl: return raw & 0x00002000 != 0
        }
    }
}
