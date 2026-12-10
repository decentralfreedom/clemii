import XCTest

final class VerifiedMessageDestinationJourneyTests: XCTestCase {
    func testSmartDestinationExceptionsStayCompactAndManageWebsites() throws {
        let usesLiveWebsiteIcon = ProcessInfo.processInfo.environment["CLEMII_LIVE_FAVICON_E2E"] == "1"
        let websiteHost = usesLiveWebsiteIcon ? "apple.com" : "clemii-destination-test.example"
        let app = XCUIApplication()
        app.launchArguments = [
            "--preview-verified-messages",
            "-verifiedMessages.enabled.v1", "YES",
            "-verifiedMessages.destinationMode.v1", "smart",
        ]
        if !usesLiveWebsiteIcon {
            app.launchArguments.append("--website-icon-test-fixture")
        }
        app.launch()

        XCTAssertTrue(
            app.staticTexts["Where signatures appear"].waitForExistence(timeout: 5),
            "Typed with clemii should expose destination controls in its existing settings page"
        )
        XCTAssertTrue(app.staticTexts["Signature destinations"].exists)
        XCTAssertTrue(app.popUpButtons["clemii.verified.destinationMode"].exists)

        let manage = app.buttons["clemii.verified.destinationExceptions"]
        XCTAssertTrue(manage.exists)
        manage.click()

        XCTAssertTrue(app.staticTexts["Destination Exceptions"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Sensitive destinations"].exists)
        XCTAssertTrue(app.staticTexts["Automatic"].exists)
        XCTAssertTrue(app.staticTexts["Terminal apps and browser address or search fields"].exists)

        let addApps = app.buttons["clemii.verified.addException"]
        XCTAssertEqual(addApps.label, "Add Apps\u{2026}")
        addApps.click()
        XCTAssertTrue(
            app.staticTexts["Select multiple apps with Command-click or Shift-click."].waitForExistence(
                timeout: 2
            ),
            "The native Applications picker should make multi-selection discoverable"
        )
        let picker = app.sheets.containing(
            .staticText,
            identifier: "Select multiple apps with Command-click or Shift-click."
        ).firstMatch
        XCTAssertTrue(picker.exists)
        let appSearch = picker.searchFields.firstMatch
        XCTAssertTrue(appSearch.exists, "The app picker should expose native application search")
        appSearch.click()
        appSearch.typeText("Calculator")
        let calculatorResult = picker.textFields.matching(
            NSPredicate(format: "value == %@", "Calculator.app")
        ).firstMatch
        XCTAssertTrue(
            calculatorResult.waitForExistence(timeout: 5),
            "Searching the app picker should return matching installed applications"
        )
        calculatorResult.click()
        picker.buttons["Add Apps"].click()
        XCTAssertTrue(
            app.staticTexts["Calculator"].waitForExistence(timeout: 2),
            "An application selected through search should be added to the exception list"
        )
        let removeCalculator = app.buttons["Remove Calculator"]
        XCTAssertTrue(removeCalculator.exists)
        removeCalculator.click()

        let website = app.textFields["clemii.verified.websiteField"]
        XCTAssertTrue(website.exists)
        website.click()
        website.typeText(websiteHost)
        app.buttons["clemii.verified.addWebsite"].click()

        XCTAssertTrue(
            app.staticTexts[websiteHost].waitForExistence(timeout: 2),
            "A website exception should be visible immediately after it is added"
        )
        XCTAssertTrue(
            app.descendants(matching: .any)[
                "clemii.verified.websiteIcon.\(websiteHost)"
            ].waitForExistence(timeout: usesLiveWebsiteIcon ? 10 : 2),
            "The website's fetched icon should replace the generic globe"
        )

        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = "Verified Message destination exceptions"
        attachment.lifetime = .keepAlways
        add(attachment)

        let remove = app.buttons["Remove \(websiteHost)"]
        XCTAssertTrue(remove.exists)
        remove.click()
        XCTAssertFalse(app.staticTexts[websiteHost].exists)
    }

    func testDisplayNameIsKeptWithoutPressingReturn() throws {
        let app = launchVerifiedMessages()
        let name = app.textFields["clemii.verified.authorName"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.click()
        name.typeKey("a", modifierFlags: .command)
        name.typeKey(.delete, modifierFlags: [])
        name.typeText("Ada Tester")

        // Changing another setting refreshes the page; the typed name stays.
        let appearance = app.popUpButtons["clemii.verified.linkPresentation"]
        XCTAssertTrue(appearance.exists)
        appearance.click()
        appearance.menuItems.element(boundBy: 1).click()
        XCTAssertEqual(name.value as? String, "Ada Tester")

        app.terminate()
        let relaunched = launchVerifiedMessages()
        let kept = relaunched.textFields["clemii.verified.authorName"]
        XCTAssertTrue(kept.waitForExistence(timeout: 5))
        XCTAssertEqual(kept.value as? String, "Ada Tester", "The name is saved without pressing Return")

        kept.click()
        kept.typeKey("a", modifierFlags: .command)
        kept.typeKey(.delete, modifierFlags: [])
        relaunched.terminate()
    }

    private func launchVerifiedMessages() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--preview-verified-messages", "-verifiedMessages.enabled.v1", "YES"]
        app.launch()
        return app
    }
}
