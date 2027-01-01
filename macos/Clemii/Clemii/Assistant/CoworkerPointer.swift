import AppKit
import ApplicationServices

/// The mouse itself, for a menu that takes no notice of anything else. It works the same in every browser and app.
/// The pointer goes back to where the person had it.
@MainActor
enum CoworkerPointer {
    static func click(_ target: AXUIElement, in application: NSRunningApplication, window: AXUIElement) async -> Bool {
        AXUIElementPerformAction(target, "AXScrollToVisible" as CFString)
        try? await Task.sleep(for: .milliseconds(80))
        guard !Task.isCancelled, application.isActive, let frame = CoworkerAX.frame(target), let around = CoworkerAX.frame(window),
              frame.width > 2, frame.height > 2, let old = CGEvent(source: nil)?.location,
              // Never into the middle of what the person is doing with the mouse.
              !CGEventSource.buttonState(.combinedSessionState, button: .left) else { return false }
        let point = CGPoint(x: frame.midX, y: frame.midY)
        guard around.contains(point), isFree(target, at: point, in: application),
              let source = CGEventSource(stateID: .privateState),
              let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
              let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else { return false }
        for event in [down, up] {
            event.setIntegerValueField(.eventSourceUserData, value: MailAssistantDestination.pasteEventMarker)
            event.post(tap: .cghidEventTap)
        }
        try? await Task.sleep(for: .milliseconds(60))
        CGWarpMouseCursorPosition(old)
        return true
    }

    /// A cookie banner over the menu would get the click instead. What lies there has to be the menu or a part of it.
    private static func isFree(_ target: AXUIElement, at point: CGPoint, in application: NSRunningApplication) -> Bool {
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateApplication(application.processIdentifier), Float(point.x), Float(point.y), &hit) == .success else { return false }
        return covers(target, hit)
    }
    static func covers(_ target: AXUIElement, _ hit: AXUIElement?, depth: Int = 12) -> Bool {
        var node = hit
        for _ in 0..<depth {
            guard let now = node else { return false }
            if CFEqual(now, target) { return true }
            node = CoworkerAX.element(kAXParentAttribute, now)
        }
        return false
    }
}
