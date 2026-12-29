import XCTest

/// clemii AI as a place of its own: Orbit and Updraft, one setup, and everything that can be set beside its line.
final class PermissionJourneyTests: XCTestCase {
    func testPlaceHasTwoRoomsAndAWayBack() {
        let app = launch("--preview-clemii-ai", "--preview-light-appearance")
        defer { app.terminate() }
        let orbit = app.buttons["clemii.ai.orbit"], updraft = app.buttons["clemii.ai.updraft"]
        XCTAssertTrue(orbit.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["clemii.ai.privacy"].exists)
        orbit.click()
        XCTAssertTrue(app.switches["clemii.assistant.enabled"].waitForExistence(timeout: 3))
        for name in ["Voice", "Model", "Permissions"] { XCTAssertTrue(app.buttons[name].exists, name) }
        attach(app, "Orbit")
        updraft.click()
        XCTAssertTrue(app.switches["clemii.livewrite.enabled"].waitForExistence(timeout: 3))
        for name in ["Personas", "Model", "Quiet Apps"] { XCTAssertTrue(app.buttons[name].exists, name) }
        XCTAssertFalse(app.buttons["Permissions"].exists)
        attach(app, "Updraft")
        app.buttons["clemii.ai.back"].click()
        XCTAssertTrue(app.buttons["Permissions"].waitForExistence(timeout: 4), "Back in clemii's own menu")
        XCTAssertFalse(updraft.exists)
    }

    func testEverySettingOpensBesideItsLine() {
        let app = launch("--preview-assistant-settings", "--preview-dark-appearance", "--preview-compact-window")
        defer { app.terminate() }
        open("Voice", in: app)
        XCTAssertTrue(app.switches["clemii.assistant.voice"].waitForExistence(timeout: 3))
        attach(app, "Voice")
        app.typeKey(.escape, modifierFlags: [])
        open("Model", in: app)
        XCTAssertTrue(app.staticTexts["What clemii thinks with."].waitForExistence(timeout: 3))
        XCTAssertFalse(control("apple", in: app).exists, "Apple Intelligence cannot do what Orbit needs")
        app.typeKey(.escape, modifierFlags: [])
        open("Permissions", in: app)
        XCTAssertTrue(app.descendants(matching: .any)["clemii.assistant.screen.status"].waitForExistence(timeout: 3))
        attach(app, "Permissions")
    }

    func testPersonasCanBeEditedAndQuietAppsAdded() {
        let app = launch("--preview-personas", "--preview-light-appearance")
        defer { app.terminate() }
        open("Personas", in: app)
        XCTAssertTrue(app.buttons["Edit Polish"].waitForExistence(timeout: 3))
        app.buttons["Edit Polish"].click()
        XCTAssertTrue(app.staticTexts["Make this persona yours"].waitForExistence(timeout: 3))
        app.buttons["Cancel"].click()
        open("Quiet Apps", in: app)
        let field = app.textFields["Website where your words stay as you say them"]
        XCTAssertTrue(field.waitForExistence(timeout: 3))
        field.click()
        field.typeText("example.org\r")
        XCTAssertTrue(app.staticTexts["example.org"].waitForExistence(timeout: 3))
        app.buttons["Remove example.org"].click()
        XCTAssertTrue(app.staticTexts["example.org"].waitForNonExistence(timeout: 3))
    }

    func testSetupIsOneWayIntoOrbit() {
        let app = launch("--preview-clemii-ai", "--preview-light-appearance", "--preview-assistant-setup-flow")
        defer { app.terminate() }
        XCTAssertTrue(app.buttons["Set Up clemii AI"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["clemii.ai.orbit"].exists, "No menu before there is something to set")
        app.buttons["Set Up clemii AI"].click()
        XCTAssertTrue(app.staticTexts["Let clemii Help"].waitForExistence(timeout: 3))
        attach(app, "Setup - permissions")
        app.buttons["Not Now"].click()
        XCTAssertTrue(app.staticTexts["Choose a Voice"].waitForExistence(timeout: 3))
        app.buttons["Continue"].click()
        XCTAssertTrue(app.buttons["clemii.ai.orbit"].waitForExistence(timeout: 30))
        attach(app, "Setup - arrived")
    }

    private func open(_ line: String, in app: XCUIApplication) {
        let button = app.buttons[line].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 5), line)
        button.click()
    }

    private func control(_ id: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: "clemii.ai.model.\(id)").firstMatch
    }

    private func launch(_ arguments: String...) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = arguments
        app.launch()
        return app
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
