import XCTest

final class SelectionEditorJourneyTests: XCTestCase {
    func testSheetRemainsLegibleInLightAppearance() throws {
        let app = launchSheet(appearance: "--preview-light-appearance")
        keepScreenshot(named: "Selection Editor Light 01 Sheet")
        speakRequest(in: app, screenshotPrefix: "Selection Editor Light")
    }

    func testSheetRemainsLegibleInDarkAppearance() throws {
        let app = launchSheet(appearance: "--preview-dark-appearance")
        keepScreenshot(named: "Selection Editor Dark 01 Sheet")
        speakRequest(in: app, screenshotPrefix: "Selection Editor Dark")
    }

    func testOneSheetChangesTheMessageInPlace() throws {
        let app = launchSheet(appearance: nil)
        let message = app.textViews["clemii.editor.compose.text"]
        let original = message.value as? String
        XCTAssertFalse(app.buttons["clemii.editor.peek"].exists, "Nothing to compare before a change")
        XCTAssertTrue(app.buttons["clemii.editor.accept"].label.contains("Replace"))

        // Return in the request line asks clemii. The message changes in place, clemii says what it did.
        let request = app.textViews["clemii.editor.ai.prompt"]
        request.click()
        request.typeText("Make it shorter")
        request.typeKey(.return, modifierFlags: [])
        let note = app.staticTexts["clemii.editor.note"]
        XCTAssertTrue(waitForLabel("I made it shorter while keeping the original meaning.", on: note, timeout: 5))
        let shorter = "People can test the microphone during onboarding, making clemii easier to understand."
        XCTAssertTrue(waitForValue(shorter, on: message, timeout: 5))
        XCTAssertTrue(app.buttons["clemii.editor.undo"].exists)
        keepScreenshot(named: "Selection Editor 02 Changed In Place")

        // A click on the half circle shows the text before clemii changed it, a second click returns.
        let peek = app.buttons["clemii.editor.peek"]
        XCTAssertTrue(peek.exists)
        peek.click()
        let before = app.staticTexts["clemii.editor.original"]
        XCTAssertTrue(before.waitForExistence(timeout: 2))
        XCTAssertEqual(before.label, original)
        XCTAssertTrue(waitForLabel(
            "Before clemii changed it. Click ◐ to go back.",
            on: app.staticTexts["clemii.editor.ai.voice.status"],
            timeout: 2
        ))
        keepScreenshot(named: "Selection Editor 02b Before Clemii")
        peek.click()
        XCTAssertTrue(waitForDisappearance(of: before, timeout: 2))
        XCTAssertEqual(message.value as? String, shorter, "Peeking never changes the message")

        // A question gets a one-line answer and leaves the message alone.
        request.click()
        request.typeText("What would you improve?")
        request.typeKey(.return, modifierFlags: [])
        XCTAssertTrue(waitForLabel(
            "I would make the opening more direct, shorten the middle sentence, and end with the user benefit so the idea feels more confident.",
            on: note,
            timeout: 5
        ))
        XCTAssertEqual(message.value as? String, shorter)
        XCTAssertFalse(app.buttons["clemii.editor.undo"].exists)
        keepScreenshot(named: "Selection Editor 03 Answer")

        // A long answer shows two lines and More, which opens the whole answer in place.
        request.click()
        request.typeText("Explain your thinking")
        request.typeKey(.return, modifierFlags: [])
        let more = app.buttons["clemii.editor.more"]
        XCTAssertTrue(more.waitForExistence(timeout: 5))
        more.click()
        let answer = app.textViews["clemii.editor.answer"]
        XCTAssertTrue(answer.waitForExistence(timeout: 2))
        XCTAssertTrue((answer.value as? String)?.hasSuffix("Say the word and I will apply all three.") == true)
        keepScreenshot(named: "Selection Editor 03b Long Answer")
        more.click()
        XCTAssertTrue(waitForDisappearance(of: answer, timeout: 2))
        XCTAssertEqual(message.value as? String, shorter)

        // The request line grows with what is typed, and Shift-Return adds a line.
        request.click()
        let oneLine = request.frame.height
        request.typeText("First line")
        request.typeKey(.return, modifierFlags: .shift)
        request.typeText("Second line")
        XCTAssertGreaterThan(request.frame.height, oneLine + 4)
        request.typeKey("a", modifierFlags: .command)
        request.typeKey(.delete, modifierFlags: [])

        request.click()
        request.typeText("Make it friendly")
        request.typeKey(.return, modifierFlags: [])
        let friendly = "People can try the microphone during onboarding, so clemii feels natural from the very first moment."
        XCTAssertTrue(waitForValue(friendly, on: message, timeout: 5))

        // Undo steps back through the versions, not through keystrokes.
        app.buttons["clemii.editor.undo"].click()
        XCTAssertTrue(waitForValue(shorter, on: message, timeout: 2))
        app.buttons["clemii.editor.undo"].click()
        XCTAssertTrue(waitForValue(original ?? "", on: message, timeout: 2))
        XCTAssertFalse(app.buttons["clemii.editor.undo"].exists)

        // A broken model answer fails closed in clemii's line, and the message stays as it was.
        request.click()
        request.typeText("Translate to English")
        request.typeKey(.return, modifierFlags: [])
        let failed = NSPredicate(format: "label CONTAINS[c] %@", "local AI")
        XCTAssertTrue(XCTWaiter.wait(
            for: [XCTNSPredicateExpectation(predicate: failed, object: note)],
            timeout: 5
        ) == .completed, "An incomplete answer is reported, got: \(note.label)")
        XCTAssertEqual(message.value as? String, original)
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "<output>")).firstMatch.exists)
        keepScreenshot(named: "Selection Editor 04 Failed Closed")

        // Paste works in the request line but never lands in the message itself.
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString("Translate to German", forType: .string)
        request.click()
        request.typeKey("a", modifierFlags: .command)
        request.typeKey(.delete, modifierFlags: [])
        request.typeKey("v", modifierFlags: .command)
        XCTAssertTrue(waitForValue("Translate to German", on: request, timeout: 2))
        message.click()
        message.typeKey("v", modifierFlags: .command)
        XCTAssertTrue(waitForLabel(
            "Your message takes only what you type or say. Paste into the line below to ask clemii.",
            on: note,
            timeout: 2
        ))
        XCTAssertEqual(message.value as? String, original)

        // The Verified light is the per-message switch for the proof.
        let light = app.buttons["clemii.editor.verified"]
        XCTAssertTrue(light.exists)
        XCTAssertEqual(light.value as? String, "On")
        light.click()
        XCTAssertTrue(waitForValue("Off", on: light, timeout: 2))
        keepScreenshot(named: "Selection Editor 05 Verified Off")
    }

    func testClickingElsewherePutsTheSheetAwayAndKeepsTheDraft() throws {
        let app = launchSheet(appearance: nil)
        let message = app.textViews["clemii.editor.compose.text"]
        message.click()
        // Command-Down Arrow is the Mac's move to the end of the text (moveToEndOfDocument: in
        // the standard key bindings). Command-End is not bound and leaves the caret where it is.
        message.typeKey(.downArrow, modifierFlags: .command)
        message.typeText(" Typed before clicking away.")
        let draft = message.value as? String

        XCUIApplication(bundleIdentifier: "com.apple.finder").activate()
        XCTAssertTrue(waitForDisappearance(of: message, timeout: 3), "Clicking elsewhere puts the sheet away")

        // The preview harness asks for the sheet again, as the Compose shortcut does.
        app.activate()
        XCTAssertTrue(message.waitForExistence(timeout: 3), "The sheet comes back")
        XCTAssertEqual(message.value as? String, draft, "The draft is kept")

        message.typeKey(.escape, modifierFlags: [])
        XCTAssertTrue(waitForDisappearance(of: message, timeout: 3), "Escape discards the draft")
    }

    private func launchSheet(appearance: String?) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--preview-selection-editor"] + (appearance.map { [$0] } ?? [])
        app.launch()
        app.activate()
        XCTAssertTrue(app.staticTexts["clemii.editor.destination"].waitForExistence(timeout: 6))
        XCTAssertTrue(app.textViews["clemii.editor.compose.text"].exists)
        XCTAssertTrue(app.textViews["clemii.editor.ai.prompt"].exists)
        XCTAssertFalse(app.segmentedControls["clemii.editor.mode"].exists, "One sheet, no modes")
        let model = app.buttons["clemii.editor.ai.model"]
        XCTAssertTrue(model.exists, "The active AI model stays visible")
        XCTAssertEqual(model.label, "AI model, Apple Intelligence")
        return app
    }

    /// Listening looks the same whether it starts from fn or the microphone: the label, the rule
    /// and the level meter. The preview harness drives the same state the coordinator does.
    private func speakRequest(in app: XCUIApplication, screenshotPrefix: String) {
        let microphone = app.buttons["clemii.editor.ai.microphone"]
        XCTAssertTrue(microphone.exists)
        microphone.click()
        let status = app.staticTexts["clemii.editor.ai.voice.status"]
        XCTAssertTrue(waitForLabel("Listening…", on: status, timeout: 2))
        XCTAssertTrue(waitForLabel("Listening", on: app.staticTexts["clemii.editor.live"], timeout: 2))
        keepScreenshot(named: "\(screenshotPrefix) 02 Listening")
        microphone.click()
        XCTAssertTrue(waitForLabel("Transcribing on this Mac…", on: status, timeout: 2))
        keepScreenshot(named: "\(screenshotPrefix) 03 Transcribing")
        XCTAssertTrue(waitForLabel("Hold fn to talk", on: status, timeout: 4))
    }

    private func keepScreenshot(named name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func waitForLabel(_ label: String, on element: XCUIElement, timeout: TimeInterval) -> Bool {
        let predicate = NSPredicate(format: "label == %@", label)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter.wait(for: [expectation], timeout: timeout) == .completed
    }

    private func waitForDisappearance(of element: XCUIElement, timeout: TimeInterval) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        return XCTWaiter.wait(for: [expectation], timeout: timeout) == .completed
    }

    private func waitForValue(_ value: String, on element: XCUIElement, timeout: TimeInterval) -> Bool {
        let predicate = NSPredicate(format: "value == %@", value)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter.wait(for: [expectation], timeout: timeout) == .completed
    }
}
