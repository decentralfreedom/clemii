import XCTest

final class AppUpdateJourneyTests: XCTestCase {
    func testTesterCanRequestAnUpdateFromTheMenuBar() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-didCompleteOnboarding", "YES",
            "--update-ui-test",
            "--activate-update-row-for-testing",
        ]
        app.launch()

        XCTAssertTrue(
            app.staticTexts["clemii updates are ready"].waitForExistence(timeout: 5),
            "The menu-bar update action did not reach the native update journey"
        )
        XCTAssertTrue(app.buttons["OK"].exists)
    }

    /// UPDATE-05. Debug builds never start Sparkle, so a launch argument puts the menu bar
    /// into the state Sparkle reports when an update is downloaded and waits for quit.
    func testReadyUpdateShowsInTheMenuBarAndOpensOnRequest() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-didCompleteOnboarding", "YES",
            "--update-ready-ui-test",
            "--update-ui-test",
        ]
        app.launch()

        let icon = app.statusItems["clemii.menuBar"]
        XCTAssertTrue(icon.waitForExistence(timeout: 5), "clemii shows no menu-bar icon")
        XCTAssertTrue(
            (icon.label as String).contains("update ready"),
            "The menu-bar icon does not say that an update is ready"
        )
        XCTAssertFalse(app.dialogs.firstMatch.exists, "clemii opened an update window by itself")

        icon.click()
        let row = app.descendants(matching: .any)["clemii.menu.update"]
        XCTAssertTrue(row.waitForExistence(timeout: 5), "The panel shows no update row")
        XCTAssertEqual(row.label, "Restart to Update")
        row.click()

        XCTAssertTrue(
            app.staticTexts["clemii updates are ready"].waitForExistence(timeout: 5),
            "Restart to Update did not open the native update window"
        )
    }

    /// UPDATE-04. The preview keeps the setting in memory, so the journey never turns
    /// off the automatic checks of a clemii installed on this Mac.
    func testTesterCanTurnOffAutomaticUpdateChecks() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--preview-about"]
        app.launch()

        let toggle = app.switches["automatic-update-checks"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 5), "Settings > About shows no automatic update check switch")
        XCTAssertTrue(app.staticTexts["Check for updates automatically"].exists)
        XCTAssertTrue(app.staticTexts[
            "Updates are checked once a day; we count these checks only as anonymous daily totals."
        ].exists)
        XCTAssertEqual(toggle.value as? Int, 1, "Automatic update checks should start on")

        toggle.click()
        XCTAssertEqual(toggle.value as? Int, 0, "The switch did not turn automatic update checks off")
        toggle.click()
        XCTAssertEqual(toggle.value as? Int, 1, "The switch did not turn automatic update checks back on")
    }
}
