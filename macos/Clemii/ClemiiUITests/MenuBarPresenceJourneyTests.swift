import AppKit
import XCTest

/// MB-001 to MB-003 from docs/user-journeys/menu-bar-presence.md. clemii lives in the menu bar
/// and shows a Dock icon only while its window is open or minimized.
final class MenuBarPresenceJourneyTests: XCTestCase {
    func testClosingTheWindowRemovesTheDockIcon() throws {
        XCUIApplication(bundleIdentifier: "com.apple.finder").activate()
        let app = launchControlCenter()
        XCTAssertTrue(waitForPolicy(.regular, of: app), "An open clemii window shows a Dock icon")
        XCTAssertTrue(waitUntil { self.runningApplication(for: app)?.isActive == true }, "The window comes to the front")

        app.typeKey("w", modifierFlags: .command)
        XCTAssertTrue(waitForDisappearance(of: app.windows.firstMatch, timeout: 5), "⌘W closes the window")
        XCTAssertTrue(waitForPolicy(.accessory, of: app), "With the window closed, clemii leaves the Dock")
        XCTAssertTrue(
            waitUntil { NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.finder" },
            "Focus returns to the app the user came from"
        )
    }

    func testMinimizedWindowKeepsTheDockIcon() throws {
        let app = launchControlCenter()
        XCTAssertTrue(waitForPolicy(.regular, of: app))

        app.typeKey("m", modifierFlags: .command)
        let window = app.windows.firstMatch
        XCTAssertTrue(waitUntil { !window.isHittable }, "⌘M minimizes the window")
        // A minimized window can only come back from the Dock, so the icon stays.
        XCTAssertFalse(waitForPolicy(.accessory, of: app, timeout: 3), "The minimized window needs its Dock icon")
    }

    func testComposerNeverAddsADockIcon() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--preview-selection-editor"]
        app.launch()
        app.activate()
        XCTAssertTrue(app.textViews["clemii.editor.compose.text"].waitForExistence(timeout: 6))
        XCTAssertFalse(waitForPolicy(.regular, of: app, timeout: 3), "The composer is a panel, not a Dock app")

        // App menu shortcuts belong to the Dock app. In the composer they must not quit clemii.
        app.typeKey("q", modifierFlags: .command)
        XCTAssertFalse(waitUntil(timeout: 2) { self.runningApplication(for: app) == nil }, "⌘Q in the composer keeps clemii running")
        XCTAssertTrue(app.textViews["clemii.editor.compose.text"].exists, "The draft stays on screen")
    }

    private func launchControlCenter() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-didCompleteOnboarding", "YES", "--open-ai-settings"]
        app.launch()
        XCTAssertTrue(app.windows.firstMatch.waitForExistence(timeout: 10), "The control center opens")
        return app
    }

    /// The app under test, not an installed clemii running beside it.
    private func runningApplication(for app: XCUIApplication) -> NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: "com.decentralfreedom.clemii")
            .filter { !$0.isTerminated && $0.bundleURL?.path.hasPrefix("/Applications/") == false }
            .max { ($0.launchDate ?? .distantPast) < ($1.launchDate ?? .distantPast) }
    }

    private func waitForPolicy(
        _ policy: NSApplication.ActivationPolicy,
        of app: XCUIApplication,
        timeout: TimeInterval = 5
    ) -> Bool {
        waitUntil(timeout: timeout) { self.runningApplication(for: app)?.activationPolicy == policy }
    }

    private func waitUntil(timeout: TimeInterval = 5, _ condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if condition() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        } while Date() < deadline
        return false
    }

    private func waitForDisappearance(of element: XCUIElement, timeout: TimeInterval) -> Bool {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element)
        return XCTWaiter().wait(for: [gone], timeout: timeout) == .completed
    }
}
