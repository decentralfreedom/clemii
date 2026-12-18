// SPDX-License-Identifier: AGPL-3.0-only

import AppKit
import XCTest

/// KS-001 and DR-005 from docs/user-journeys/keyboard-shortcuts.md and dictation-recording.md:
/// the shortcut list opens from the control center, the Help menu, ⌘/ and the menu bar menu,
/// and the recording mode reads as an explicit choice.
final class KeyboardShortcutsJourneyTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testSidebarButtonOpensTheListAndEscapeClosesIt() throws {
        let app = launchGeneralSettings()
        let button = app.buttons["clemii.sidebar.keyboardShortcuts"]
        XCTAssertTrue(button.waitForExistence(timeout: 5), "The sidebar has a keyboard button")
        button.click()
        assertListIsShown(in: app)

        app.typeKey(XCUIKeyboardKey.escape, modifierFlags: [])
        XCTAssertTrue(waitForDisappearance(of: app.sheets.firstMatch), "Escape closes the sheet")
    }

    func testHelpMenuOpensTheList() throws {
        let app = launchGeneralSettings()
        let help = app.menuBars.menuBarItems["Help"]
        XCTAssertTrue(help.waitForExistence(timeout: 5))
        revealMenuBar(of: app)
        help.click()
        app.menuBars.menuItems["Keyboard Shortcuts"].click()
        assertListIsShown(in: app)
        app.buttons["clemii.shortcuts.done"].click()
        XCTAssertTrue(waitForDisappearance(of: app.sheets.firstMatch), "Done closes the sheet")
    }

    func testCommandSlashOpensTheList() throws {
        let app = launchGeneralSettings()
        // ⌘/ on a US layout; AppKit adapts menu keys to the layout (⌘ß on German). Read the
        // key the list names for this shortcut, then press it.
        app.buttons["clemii.sidebar.keyboardShortcuts"].click()
        let listed = app.staticTexts["clemii.shortcuts.keys.keyboardShortcuts"]
        XCTAssertTrue(listed.waitForExistence(timeout: 5))
        let key = String((listed.value as? String ?? "⌘/").dropFirst())
        app.buttons["clemii.shortcuts.done"].click()
        XCTAssertTrue(waitForDisappearance(of: app.sheets.firstMatch))
        app.typeKey(key, modifierFlags: .command)
        assertListIsShown(in: app)
    }

    func testMenuBarMenuOpensTheList() throws {
        let app = launchGeneralSettings()
        revealMenuBar(of: app)
        let statusItem = app.statusItems.firstMatch
        if !statusItem.waitForExistence(timeout: 10) {
            print("STATUS-DUMP", app.menuBars.debugDescription.prefix(3000))
        }
        XCTAssertTrue(statusItem.exists, "clemii is in the menu bar")
        revealMenuBar(of: app)
        statusItem.click()
        let row = app.descendants(matching: .any)["clemii.menu.shortcuts"]
        XCTAssertTrue(row.waitForExistence(timeout: 5), "The menu bar menu offers the shortcut list")
        row.click()
        assertListIsShown(in: app)
    }

    func testRecordingModeIsAnExplicitChoice() throws {
        let app = launchGeneralSettings()
        let mode = app.popUpButtons["clemii.general.recordingMode"]
        XCTAssertTrue(mode.waitForExistence(timeout: 5))
        let original = mode.value as? String ?? ""
        XCTAssertTrue(["Hold to talk", "Press to start, press to stop"].contains(original), "Current mode: \(original)")
        XCTAssertTrue(app.staticTexts["Hands-free shortcut"].exists)

        mode.click()
        XCTAssertTrue(app.menuItems["Hold to talk"].exists)
        XCTAssertTrue(app.menuItems["Press to start, press to stop"].exists)
        let other = original == "Hold to talk" ? "Press to start, press to stop" : "Hold to talk"
        app.menuItems[other].click()
        let explanation = other == "Hold to talk"
            ? "Hold the shortcut while you speak. Release it to insert the text."
            : "Press the shortcut once to start. Press it again to insert the text."
        XCTAssertTrue(app.staticTexts[explanation].waitForExistence(timeout: 3), "The row explains the chosen mode")

        // Leave the user's choice as it was.
        mode.click()
        app.menuItems[original].click()
        XCTAssertEqual(mode.value as? String, original)
    }

    // MARK: Helpers

    private func launchGeneralSettings() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-didCompleteOnboarding", "YES", "--open-general-settings"]
        app.launch()
        XCTAssertTrue(app.windows.firstMatch.waitForExistence(timeout: 10), "The control center opens")
        app.activate()
        return app
    }

    private func assertListIsShown(in app: XCUIApplication) {
        let sheet = app.sheets.firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout: 5), "The shortcut list opens as a sheet")
        let expected = ["dictate", "handsFree", "cancelDictation", "assistant", "compose", "personaWheel",
                        "settings", "keyboardShortcuts", "quit", "closeWindow", "undo"]
        for id in expected {
            XCTAssertTrue(app.staticTexts["clemii.shortcuts.keys.\(id)"].exists, "The list shows \(id)")
        }
        // ⌘/ on a US layout; AppKit adapts it to others, such as ⌘ß on German.
        let listKeys = app.staticTexts["clemii.shortcuts.keys.keyboardShortcuts"].value as? String ?? ""
        XCTAssertTrue(listKeys.hasPrefix("⌘") && listKeys.count == 2, "Listed as \(listKeys)")
        XCTAssertEqual(app.staticTexts["clemii.shortcuts.keys.cancelDictation"].value as? String, "esc")
        XCTAssertEqual(app.staticTexts["clemii.shortcuts.keys.assistant"].value as? String, "fn ⌃")
    }

    /// With "Automatically hide and show the menu bar" on, the menu bar only appears while
    /// the pointer rests at the top of the screen.
    private func revealMenuBar(of app: XCUIApplication) {
        let window = app.windows.firstMatch
        window.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: 120, dy: -window.frame.minY))
            .hover()
        RunLoop.current.run(until: Date().addingTimeInterval(1.2))
    }

    private func waitForDisappearance(of element: XCUIElement, timeout: TimeInterval = 5) -> Bool {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element)
        return XCTWaiter().wait(for: [gone], timeout: timeout) == .completed
    }
}
