import AppKit
@testable import ClemiiMeetings
import Testing

@MainActor @Suite("Another way to say it", .serialized) struct RewriteTests {
    private func page() -> Page {
        var document = meeting()
        document.notes = [.init(id: "s", kind: .summary, text: "Eins zwei drei."), .init(id: "a", kind: .bullet, text: "Der Shop startet bald", start: 4), .init(id: "b", kind: .todo(done: true), text: "Fotos machen", start: 9)]
        return Page(document, .page)
    }

    @Test("Words inside a line are replaced there, in one step, and nothing else changes") func words() {
        let page = page()
        page.view.setSelectedRange(page.text.range(of: "zwei drei"))
        let (range, notes) = page.view.passage
        #expect(notes == [.init(id: "s", kind: .summary, text: "zwei drei")])
        page.step { page.view.replace(range, was: "zwei drei", with: MeetingRewrite.apply("vier", to: notes), of: notes) }
        #expect(page.view.document.notes?[0] == .init(id: "s", kind: .summary, text: "Eins vier."))
        #expect(page.text.substring(with: page.view.selectedRange()) == "vier")
        page.view.undoManager!.undo()
        #expect(page.view.document.notes?[0].text == "Eins zwei drei.")
        // Changed in the meantime: then the answer no longer fits.
        page.view.replace(NSRange(location: 0, length: 3), was: "xyz", with: notes, of: notes)
        #expect(page.view.document.notes?[0].text == "Eins zwei drei.")
    }

    @Test("Several blocks keep what they are, with time and tick; a list can come out of a sentence") func blocks() {
        let page = page()
        page.view.setSelectedRange(NSUnionRange(page.text.range(of: "Shop"), page.text.range(of: "Fotos")))
        let (range, notes) = page.view.passage
        #expect(notes.map(\.id) == ["a", "b"] && notes[0].text == "Der Shop startet bald")
        let answer = MeetingRewrite.apply("- Shop startet\n- [x] Fotos", to: notes)
        page.step { page.view.replace(range, was: page.text.substring(with: range), with: answer, of: notes) }
        #expect(page.view.document.notes?.suffix(2) == [.init(id: "a", kind: .bullet, text: "Shop startet", start: 4), .init(id: "b", kind: .todo(done: true), text: "Fotos", start: 9)])
        #expect(MeetingRewrite.apply("- Fotos machen", to: notes) == [.init(id: "b", kind: .todo(done: true), text: "Fotos machen", start: 9)])
        page.view.setSelectedRange(page.text.range(of: "Eins zwei drei."))
        let one = page.view.passage
        page.step { page.view.replace(one.range, was: "Eins zwei drei.", with: MeetingRewrite.apply("- eins\n- zwei", to: one.notes), of: one.notes) }
        #expect(page.view.document.notes?.prefix(2).map(\.text) == ["eins", "zwei"])
        #expect(page.view.document.notes?.count == 4)
        while page.view.undoManager!.canUndo { page.view.undoManager!.undo() }
        #expect(page.view.document.notes?.map(\.id) == ["s", "a", "b"])
    }

    @Test("The model gets the passage, the wish and what was said; of a long meeting what belongs to it") func material() async throws {
        let document = meeting(), sent = Sent()
        let out = try await MeetingRewrite.write([.init(kind: .bullet, text: "alt")], wish: "kürzer", of: document) { instructions, text, _ in
            await sent.keep(instructions + text)
            return #"{"text":" neu "}"#
        }
        #expect(out.map(\.text) == ["neu"])
        let text = await sent.text
        #expect(text.contains("alt") && text.contains("kürzer") && text.contains(document.turns[0].text))
        await #expect(throws: (any Error).self) { try await MeetingRewrite.write([.init(kind: .text, text: "a")], wish: "b", of: document) { _, _, _ in #"{"text":" "}"# } }
        await #expect(throws: MeetingRewrite.NotSaid.self) { try await MeetingRewrite.write([.init(kind: .text, text: "a")], wish: "address", of: document) { _, _, _ in #"{"text":"123 Main Street","missing":"the address"}"# } }
        await #expect(throws: MeetingRewrite.Unchanged.self) { try await MeetingRewrite.write([.init(kind: .text, text: "a")], wish: "b", of: document) { _, _, _ in #"{"text":"a","missing":""}"# } }
        let list = try await MeetingRewrite.write([.init(id: "x", kind: .text, text: "a und b")], wish: MeetingRewrite.list, of: document) { _, text, schema in
            #expect(schema == MeetingRewrite.listSchema && !text.contains("What was said"))
            return #"{"points":["a","b"]}"#
        }
        #expect(list.map(\.text) == ["a", "b"] && list.allSatisfy { $0.kind == .bullet })
        var long = document
        long.blocks = (0..<600).map { index in .turn(.init(id: "\(index)", person: nil, words: (index == 400 ? "Der Fotograf kostet neunhundert Euro" : "Etwas ganz anderes ohne Belang hier").split(separator: " ").enumerated().map { .init(text: String($0.element), start: Double(index * 5) + Double($0.offset) / 10, end: Double(index * 5) + Double($0.offset) / 10 + 0.1) })) }
        let lines = MeetingRewrite.lines(for: [.init(kind: .text, text: "Fotograf", start: 100)], "Was kostet er?", in: long)
        #expect(lines.contains(400) && lines.contains(20) && !lines.contains(300) && lines == lines.sorted())
#expect(MeetingRewrite.apply("- a\n- b", to: [.init(kind: .todo(done: true), text: "x"), .init(kind: .todo(done: false), text: "y")]).map(\.kind) == [.todo(done: true), .todo(done: false)])
    }
    @Test("A whole line taken with its break leaves the next one alone; the title is never changed") func edges() {
        let page = page(), before = page.view.document.notes
        page.view.onRewrite = { notes, _ in notes }
        page.view.setSelectedRange(page.text.paragraphRange(for: page.text.range(of: "Shop")))
        let (range, notes) = page.view.passage
        #expect(page.view.canChange && page.text.substring(with: range) == "Der Shop startet bald")
        page.step { page.view.replace(range, was: "Der Shop startet bald", with: MeetingRewrite.apply("Bald", to: notes), of: notes) }
        #expect(page.view.document.notes?.map(\.id) == ["s", "a", "b"] && page.view.document.notes?[1].text == "Bald")
        page.view.undoManager!.undo()
        #expect(page.view.document.notes == before)
        page.view.selectAll(nil)
        #expect(!page.view.canChange)
        page.view.askForChange()
        #expect(page.view.document.notes == before)
        page.view.setSelectedRange(NSRange(location: NSMaxRange(page.text.range(of: "bald")), length: 1))
        #expect(!page.view.canChange)
    }

    @Test("A list made of clemii's summary is still clemii's, and goes with it") func renewed() {
        var document = meeting()
        document.notes = [.init(id: "ai-s", kind: .summary, text: "Eins zwei. Drei vier."), .init(id: "mine", kind: .text, text: "Von mir")]
        let page = Page(document, .page)
        page.view.setSelectedRange(page.text.range(of: "Eins zwei. Drei vier."))
        let (range, notes) = page.view.passage
        page.view.replace(range, was: "Eins zwei. Drei vier.", with: MeetingRewrite.apply("- Eins zwei\n- Drei vier", to: notes), of: notes)
        #expect(page.view.document.notes?.count == 3)
        let new = MeetingSummary.renew(page.view.document.notes, with: [.init(id: "ai-new", kind: .summary, text: "Neu")])
        #expect(new.map(\.id) == ["mine", "ai-new"])
        #expect(MeetingSummary.short(String(repeating: "wort ", count: 40)).count < 50 && MeetingSummary.short("Preise") == "Preise")
    }

    @Test("Escape closes in every state and takes nothing") func escape() async throws {
        for isWorking in [false, true] {
            var taken = 0, closed = 0
            let change = ChangeController(hint: "Wie?", wishes: [], write: { _ in try await Task.sleep(for: .seconds(5)); return "x" }, take: { taken += 1 }, close: { closed += 1 })
            let window = NSWindow(contentViewController: change)
            window.isReleasedWhenClosed = false
            if isWorking {
                change.ask("a")
                let key = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
                #expect(window.performKeyEquivalent(with: key))
            } else { #expect(change.control(change.field, textView: NSTextView(), doCommandBy: #selector(NSResponder.cancelOperation(_:)))) }
            #expect(closed == 1 && taken == 0)
        }
    }
    private actor Sent { var text = ""; func keep(_ text: String) { self.text = text } }

    @Test("The button stands over a selection only, the answer is shown before it is taken") func controller() async throws {
        let page = page()
        page.view.setSelectedRange(page.text.range(of: "Shop"))
        #expect(page.view.askButton.superview == nil)
        page.view.onRewrite = { notes, _ in notes }
        page.view.setSelectedRange(page.text.range(of: "Shop"))
        #expect(!page.view.askButton.isHidden && page.view.bounds.contains(page.view.askButton.frame))
        if let folder = ProcessInfo.processInfo.environment["CLEMII_PICTURES"], !folder.isEmpty {
            for (name, look) in [("change-light", NSAppearance.Name.aqua), ("change-dark", .darkAqua)] {
                page.view.window?.appearance = NSAppearance(named: look)
                page.view.displayIfNeeded()
                let image = try #require(page.view.bitmapImageRepForCachingDisplay(in: page.view.bounds))
                page.view.cacheDisplay(in: page.view.bounds, to: image)
                try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: folder).appending(path: name + ".png"))
            }
            page.view.window?.appearance = nil
        }
        page.view.setSelectedRange(NSRange(location: 0, length: 3))
        #expect(page.view.askButton.isHidden)
        var taken = 0, closed = 0, fails = true
        let change = ChangeController(hint: "Wie?", wishes: ["Shorter"], write: { wish in if fails { throw MeetingSummary.Failure.unusable }; return wish + "!" }, take: { taken += 1 }, close: { closed += 1 })
        _ = change.view
        change.ask("  ")
        #expect(change.state == .asking)
        change.ask("kurz")
        #expect(change.state == .working)
        while change.state == .working { await Task.yield() }
        guard case .failed = change.state else { Issue.record("no failure"); return }
        fails = false
        change.ask("kurz")
        while change.state == .working { await Task.yield() }
        #expect(change.state == .answered("kurz!") && taken == 0 && closed == 0)
        if let folder = ProcessInfo.processInfo.environment["CLEMII_PICTURES"], !folder.isEmpty {
            for (name, view) in [("change-answer", change.view), ("change-ask", ChangeController(hint: "How should it be different?", wishes: ["Shorter", "Simpler", "As a list"], write: { _ in nil }, take: {}, close: {}).view), ("change-button", page.view.askButton)] {
                let window = NSWindow(contentRect: NSRect(origin: .zero, size: view.fittingSize), styleMask: [.titled], backing: .buffered, defer: false)
                window.isReleasedWhenClosed = false
                window.appearance = NSAppearance(named: .aqua)
                view.removeFromSuperview()
                window.contentView = view
                window.layoutIfNeeded()
                let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
                view.cacheDisplay(in: view.bounds, to: image)
                try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: folder).appending(path: name + ".png"))
            }
        }
    }
}
