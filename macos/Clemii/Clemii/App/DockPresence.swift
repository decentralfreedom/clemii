import AppKit

/// The one owner of clemii's Dock icon. clemii is a menu bar app (`LSUIElement`), so it has
/// no Dock icon by default. While a full window is open or minimized (the control center,
/// onboarding) the app becomes `.regular`, so the window can be found in the Dock and with
/// ⌘-Tab. When the last such window is gone it returns to `.accessory` and hands focus back
/// to the app the user came from. Panels (the composer, Hey clemii, the HUD) never add an icon.
/// The main menu comes and goes with the icon.
///
/// The policy is recomputed from the windows themselves after every event, as Stats does,
/// instead of counting open and close events, which miss `orderOut` and minimizing.
@MainActor
final class DockPresence {
    static let shared = DockPresence()

    /// The app to hand focus back to when the last window closes.
    var previousApplication: () -> NSRunningApplication? = { nil }

    private var updateObserver: NSObjectProtocol?

    private init() {}

    func start() {
        guard updateObserver == nil else { return }
        updateObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didUpdateNotification,
            object: NSApp,
            queue: .main
        ) { _ in
            MainActor.assumeIsolated { DockPresence.shared.update() }
        }
        update()
    }

    /// Shows a full window with the Dock icon and brings clemii to the front.
    func present(_ window: NSWindow) {
        setPolicy(.regular)
        window.makeKeyAndOrderFront(nil)
        window.orderFrontRegardless()
        Self.activate()
    }

    /// Since macOS 14 activation is a request the system may decline. Asking on behalf of
    /// the frontmost app is the form it honours from a menu bar app.
    static func activate() {
        let current = NSRunningApplication.current
        if let front = NSWorkspace.shared.frontmostApplication, front != current {
            current.activate(from: front, options: [])
        } else {
            NSApp.activate()
        }
    }

    /// Windows that earn a Dock icon: titled, normal-level windows that are on screen or
    /// minimized. Panels are transient and live without one.
    static func needsDockIcon(_ windows: [NSWindow]) -> Bool {
        windows.contains { window in
            !(window is NSPanel)
                && window.styleMask.contains(.titled)
                && window.level == .normal
                && (window.isVisible || window.isMiniaturized)
        }
    }

    private func update() {
        let needed = Self.needsDockIcon(NSApp.windows)
        guard needed != (NSApp.activationPolicy() == .regular) else { return }
        if needed {
            setPolicy(.regular)
            return
        }
        // Leaving `.regular` deactivates clemii. A panel still on screen keeps focus;
        // otherwise focus goes back to where the user was before opening clemii.
        let remainingPanel = NSApp.windows.first { $0 is NSPanel && $0.isVisible && $0.canBecomeKey }
        if remainingPanel == nil, NSApp.isActive, let previous = previousApplication() {
            NSApp.yieldActivation(to: previous)
        }
        setPolicy(.accessory)
        if let remainingPanel {
            DispatchQueue.main.async {
                remainingPanel.makeKeyAndOrderFront(nil)
                Self.activate()
            }
        }
    }

    private func setPolicy(_ policy: NSApplication.ActivationPolicy) {
        guard NSApp.activationPolicy() != policy else { return }
        if policy == .regular { MainMenu.install() } else { MainMenu.remove() }
        NSApp.setActivationPolicy(policy)
    }
}
