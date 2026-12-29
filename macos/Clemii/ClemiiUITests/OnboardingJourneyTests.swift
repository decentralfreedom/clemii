import XCTest

final class OnboardingJourneyTests: XCTestCase {
    func testFirstRun() throws {
        let app = launchOnboarding()
        app.launch()
        app.activate()
        let title = app.staticTexts["clemii.onboarding.title"], next = app.buttons["clemii.onboarding.primary"]

        XCTAssertTrue(title.waitForExistence(timeout: 8))
        XCTAssertEqual(title.value as? String, "Hello.")
        XCTAssertFalse(
            app.sheets.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'Documents'")).firstMatch.exists,
            "A fresh install must not ask for access to the user's Documents folder"
        )
        keepScreenshot(named: "First run 1 Hello")
        next.click()
        expect(title, "Let clemii hear you.")
        keepScreenshot(named: "First run 2 Microphone")
        next.click()
        expect(title, "Let clemii type for you.")
        keepScreenshot(named: "First run 3 Typing")
        next.click()

        let message = app.textViews["clemii.onboarding.message"].exists ? app.textViews["clemii.onboarding.message"] : app.textFields["clemii.onboarding.message"]
        XCTAssertTrue(message.waitForExistence(timeout: 3))
        XCTAssertFalse(next.exists, "It goes on when something was written")
        keepScreenshot(named: "First run 4 First try")
        app.buttons["clemii.onboarding.later"].click()
        expect(title, "You\u{2019}re all set.")
        XCTAssertTrue(app.checkBoxes["clemii.onboarding.openAtLogin"].exists)
        keepScreenshot(named: "First run 5 All set")
        app.checkBoxes["clemii.onboarding.openAtLogin"].click()
        next.click()
        XCTAssertTrue(app.staticTexts["Dashboard"].waitForExistence(timeout: 4))
    }

    func testLater() throws {
        let app = launchOnboarding()
        app.launch()
        app.activate()
        let title = app.staticTexts["clemii.onboarding.title"]
        XCTAssertTrue(title.waitForExistence(timeout: 8))
        app.buttons["clemii.onboarding.primary"].click()
        expect(title, "Let clemii hear you.")
        app.buttons["clemii.onboarding.later"].click()
        expect(title, "You\u{2019}re all set.")
        app.buttons["clemii.onboarding.back"].click()
        expect(title, "Let clemii hear you.")
    }

    private func expect(_ element: XCUIElement, _ text: String) {
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: element)
        XCTAssertEqual(XCTWaiter().wait(for: [shown], timeout: 3), .completed)
    }

    private func launchOnboarding() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-didCompleteOnboarding", "NO",
            "-verifiedMessages.enabled.v1", "NO",
            "-postprocess.llmProvider", "off",
            "-postprocess.dictationPersona.enabled.v1", "NO",
            "--use-mock-transcriber",
            "--onboarding-ui-test",
        ]
        return app
    }

    private func keepScreenshot(named name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
