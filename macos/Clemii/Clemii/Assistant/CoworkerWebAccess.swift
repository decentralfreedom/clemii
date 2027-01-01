import AppKit
import ApplicationServices

/// Chrome, its relatives and apps built on them show what is inside their pages only after they were asked to.
/// Safari and Mac apps always do. Without this Orbit sees their buttons and an empty page.
nonisolated enum CoworkerWebAccess {
    /// The engine inside counts, not the name of the app: every app built on Chromium carries this file of it.
    static func isNeeded(in bundle: URL?) -> Bool {
        guard let folder = bundle?.appendingPathComponent("Contents/Frameworks"), let inside = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) else { return false }
        return inside.contains { $0.pathExtension == "framework" && FileManager.default.fileExists(atPath: $0.appendingPathComponent("Resources/icudtl.dat").path) }
    }

    /// True when it was asked just now: the page follows about two seconds later. Asking again would start that wait anew.
    static func ask(_ pid: pid_t) -> Bool {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.5)
        return ask(isOn: { CoworkerAX.attribute($0, app) as? Bool == true }, turnOn: { AXUIElementSetAttributeValue(app, $0 as CFString, kCFBooleanTrue) == .success })
    }
    static func ask(isOn: (String) -> Bool, turnOn: (String) -> Bool) -> Bool {
        let gentle = "AXManualAccessibility", general = "AXEnhancedUserInterface"
        if isOn(gentle) || isOn(general) { return false }
        if turnOn(gentle) { return true }
        // Chrome answers with an error and does it all the same, so what counts is what it says afterwards.
        return turnOn(general) || isOn(general)
    }
}
