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

    @Test("The model gets the passage and the wish, and what was said only for a missing fact; of a long meeting what belongs to it") func material() async throws {
        let document = meeting(), sent = Sent()
        let out = try await MeetingRewrite.write([.init(kind: .bullet, text: "alt")], wish: "kürzer", of: document) { instructions, text, _, _ in
            await sent.keep(instructions + text)
            return #"{"text":" neu "}"#
        }
        #expect(out.map(\.text) == ["neu"])
        let text = await sent.text
        #expect(text.contains("alt") && text.contains("kürzer") && !text.contains(document.turns[0].text))
        let found = try await MeetingRewrite.write([.init(kind: .text, text: "a")], wish: "wann?", of: document) { _, text, _, _ in text.contains(document.turns[0].text) ? #"{"text":"am Donnerstag","missing":""}"# : #"{"text":"a","missing":"the day"}"# }
        #expect(found.map(\.text) == ["am Donnerstag"])
        await #expect(throws: (any Error).self) { try await MeetingRewrite.write([.init(kind: .text, text: "a")], wish: "b", of: document) { _, _, _, _ in #"{"text":" "}"# } }
        await #expect(throws: MeetingRewrite.NotSaid.self) { try await MeetingRewrite.write([.init(kind: .text, text: "a")], wish: "address", of: document) { _, _, _, _ in #"{"text":"123 Main Street","missing":"the address"}"# } }
        await #expect(throws: MeetingRewrite.Unchanged.self) { try await MeetingRewrite.write([.init(kind: .text, text: "a")], wish: "b", of: document) { _, _, _, _ in #"{"text":"a","missing":""}"# } }
        let list = try await MeetingRewrite.write([.init(id: "x", kind: .text, text: "a und b")], wish: MeetingRewrite.list, of: document) { _, text, schema, _ in
            #expect(schema == MeetingRewrite.listSchema && !text.contains("What was said"))
            return #"{"points":["a","b"]}"#
        }
        #expect(list.map(\.text) == ["a", "b"] && list.allSatisfy { $0.kind == .bullet })
        // Another try may choose its words more freely, until it says something else.
        let again = try await MeetingRewrite.write([.init(kind: .text, text: "a")], wish: "Shorter", instead: [.init(kind: .text, text: "b")], of: document) { _, _, _, freedom in freedom > 0.7 ? #"{"text":"c"}"# : #"{"text":"b"}"# }
        #expect(again.map(\.text) == ["c"])
        var long = document
        long.blocks = (0..<600).map { index in .turn(.init(id: "\(index)", person: nil, words: (index == 400 ? "Der Fotograf kostet neunhundert Euro" : "Etwas ganz anderes ohne Belang hier").split(separator: " ").enumerated().map { .init(text: String($0.element), start: Double(index * 5) + Double($0.offset) / 10, end: Double(index * 5) + Double($0.offset) / 10 + 0.1) })) }
        let lines = MeetingRewrite.lines(for: [.init(kind: .text, text: "Fotograf", start: 100)], "Was kostet er?", in: long)
        #expect(lines.contains(400) && lines.contains(20) && !lines.contains(300) && lines == lines.sorted())
#expect(MeetingRewrite.apply("- a\n- b", to: [.init(kind: .todo(done: true), text: "x"), .init(kind: .todo(done: false), text: "y")]).map(\.kind) == [.todo(done: true), .todo(done: false)])
    }
    @Test("A whole line taken with its break leaves the next one alone; the title is never changed") func edges() {
        let page = page(), before = page.view.document.notes
        page.view.onRewrite = { notes, _, _ in notes }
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

    private actor Sent { var text = ""; func keep(_ text: String) { self.text = text } }

    @Test("The button stands over a selection only") func button() {
        let page = page()
        page.view.setSelectedRange(page.text.range(of: "Shop"))
        #expect(page.view.askButton.superview == nil)
        page.view.onRewrite = { notes, _, _ in notes }
        page.view.setSelectedRange(page.text.range(of: "Shop"))
        #expect(!page.view.askButton.isHidden && page.view.bounds.contains(page.view.askButton.frame))
        page.view.setSelectedRange(NSRange(location: 0, length: 3))
        #expect(page.view.askButton.isHidden)
    }

    /// Answers "neu 1", "neu 2" and so on, and remembers what it was asked.
    @MainActor private final class Writer {
        var asked: [(words: String, wish: String, refused: [MeetingDocument.Note]?)] = [], fails = false
        func write(_ notes: [MeetingDocument.Note], _ wish: String, _ refused: [MeetingDocument.Note]?) async throws -> [MeetingDocument.Note] {
            asked.append((notes.map(\.text).joined(separator: "|"), wish, refused))
            if fails { throw MeetingRewrite.NotSaid() }
            return MeetingRewrite.apply(wish == MeetingRewrite.list ? "- neu \(asked.count)\n- noch" : "neu \(asked.count)", to: notes)
        }
    }
    private func until(_ view: MeetingTextView, _ state: AskBar.State) async throws {
        for _ in 0..<400 where view.askBar?.state != state { try await Task.sleep(for: .milliseconds(5)) }
        #expect(view.askBar?.state == state)
    }

    @Test("The answer stands in the page at once, and is kept, tried again, changed further or taken back") func inPlace() async throws {
        let page = page(), writer = Writer(), view = page.view, before = view.document.notes
        view.onRewrite = { try await writer.write($0, $1, $2) }
        func ask() { view.setSelectedRange(page.text.range(of: "zwei drei")); view.askForChange() }
        ask()
        let bar = try #require(view.askBar)
        #expect(bar.state == .asking && bar.superview === view && view.askButton.isHidden)
        // Return takes the row that is lit, the arrows move it.
        _ = bar.control(bar.field, textView: NSTextView(), doCommandBy: #selector(NSResponder.moveDown(_:)))
        _ = bar.control(bar.field, textView: NSTextView(), doCommandBy: #selector(NSResponder.insertNewline(_:)))
        #expect(bar.state == .writing)
        try await until(view, .written)
        #expect(writer.asked[0].wish == "Simpler" && view.isTrying && view.document.notes?[0].text == "Eins neu 1.")
        // Try Again starts from the old words and says what was not wanted.
        bar.onAnswer?(.again)
        try await until(view, .written)
        #expect(writer.asked[1].words == "zwei drei" && writer.asked[1].wish == "Simpler" && writer.asked[1].refused?.map(\.text) == ["neu 1"])
        #expect(view.document.notes?[0].text == "Eins neu 2.")
        // A further wish goes on from the answer.
        bar.field.stringValue = "kürzer"
        bar.choose()
        try await until(view, .written)
        #expect(writer.asked[2].words == "neu 2" && writer.asked[2].wish == "kürzer" && view.document.notes?[0].text == "Eins neu 3.")
        bar.escape()
        #expect(view.askBar == nil && view.document.notes == before && page.text.substring(with: view.selectedRange()) == "zwei drei")
        ask()
        view.askBar?.onWish?(MeetingRewrite.list)
        try await until(view, .written)
        view.askBar?.choose()
        #expect(view.askBar == nil && !view.isTrying && view.document.notes!.count > before!.count)
        try await Task.sleep(for: .milliseconds(20))
        view.undoManager!.undo()
        #expect(view.document.notes == before)
    }

    @Test("What failed is said in the bar; stopping and going on elsewhere leave a clean page") func ends() async throws {
        let page = page(), writer = Writer(), view = page.view, before = view.document.notes
        view.onRewrite = { try await writer.write($0, $1, $2) }
        writer.fails = true
        view.setSelectedRange(page.text.range(of: "Shop"))
        view.askForChange()
        view.askBar?.onWish?("Adresse")
        try await until(view, .failed("Nobody said that in the meeting."))
        #expect(view.document.notes == before)
        view.askBar?.escape()
        #expect(view.askBar == nil)
        // Stopped while it writes.
        view.onRewrite = { _, _, _ in try await Task.sleep(for: .seconds(5)); return [] }
        view.setSelectedRange(page.text.range(of: "Shop"))
        view.askForChange()
        view.askBar?.onWish?("x")
        view.askBar?.escape()
        #expect(view.askBar?.state == .asking)
        // Typing elsewhere ends it.
        view.setSelectedRange(NSRange(location: 0, length: 0))
        view.insertText("A", replacementRange: NSRange(location: NSNotFound, length: 0))
        #expect(view.askBar == nil && view.document.notes == before)
        // At the very end of the page it still has room.
        view.setFrameSize(NSSize(width: view.frame.width, height: 420))
        view.setSelectedRange(page.text.range(of: "Fotos"))
        view.askForChange()
        #expect(view.bounds.contains(try #require(view.askBar).frame))
    }

    private func shown(_ notes: [MeetingDocument.Note], _ save: @escaping (MeetingDocument) -> Void) -> (MeetingPageController, NSWindow) {
        var document = meeting()
        document.notes = notes
        let page = MeetingPageController(document, sound: []) { save($0) }, window = NSWindow(contentViewController: page)
        window.isReleasedWhenClosed = false
        window.setContentSize(NSSize(width: 1100, height: 700))
        window.layoutIfNeeded()
        return (page, window)
    }

    @Test("Real keys in the bar never come between an answer and taking it back") func keys() async throws {
        var saved: [MeetingDocument] = []
        let (page, window) = shown([.init(id: "s", kind: .summary, text: "Eins zwei drei.")]) { saved.append($0) }, view = page.page!, writer = Writer()
        view.onRewrite = { try await writer.write($0, $1, $2) }
        func press(_ characters: String, _ code: UInt16 = 0) {
            for type in [NSEvent.EventType.keyDown, .keyUp] {
                window.sendEvent(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code)!)
            }
        }
        // Typed a moment ago, and the bar at once: it stays open, and what was typed is saved later.
        window.makeFirstResponder(view)
        view.setSelectedRange(NSRange(location: NSMaxRange((view.string as NSString).range(of: "drei.")), length: 0))
        view.insertText(" Vier.", replacementRange: NSRange(location: NSNotFound, length: 0))
        view.setSelectedRange((view.string as NSString).range(of: "Eins zwei drei. Vier."))
        view.askForChange()
        try await Task.sleep(for: .milliseconds(400))
        #expect(view.askBar?.state == .asking && saved.isEmpty)
        view.askBar?.onWish?("Shorter")
        try await until(view, .written)
        for letter in "kurz" { press(String(letter)); try await Task.sleep(for: .milliseconds(5)) }
        #expect(view.askBar?.field.stringValue == "kurz")
        // It fails: the answer in the page can still be kept.
        writer.fails = true
        press("\r", 36)
        try await until(view, .failed("Nobody said that in the meeting."))
        #expect(view.askBar?.hasAnswer == true && view.isTrying)
        writer.fails = false
        for letter in "neu" { press(String(letter)); try await Task.sleep(for: .milliseconds(5)) }
        press("\u{1b}", 53)
        try await Task.sleep(for: .milliseconds(30))
        #expect(view.askBar == nil && view.document.notes?.map(\.text) == ["Eins zwei drei. Vier."])
        page.flush()
        #expect(saved.last?.notes?.map(\.text) == ["Eins zwei drei. Vier."])
        // Left with an answer nobody kept.
        view.setSelectedRange((view.string as NSString).range(of: "zwei"))
        view.askForChange()
        view.askBar?.onWish?("Shorter")
        try await until(view, .written)
        page.flush()
        #expect(view.askBar == nil && saved.last?.notes?.map(\.text) == ["Eins zwei drei. Vier."] && view.document.notes?.map(\.text) == ["Eins zwei drei. Vier."])
        // Something else on the pile of undo in between.
        view.setSelectedRange((view.string as NSString).range(of: "zwei"))
        view.askForChange()
        view.askBar?.onWish?("Shorter")
        try await until(view, .written)
        page.transcript.undoManager?.registerUndo(withTarget: page) { _ in }
        try await Task.sleep(for: .milliseconds(20))
        view.askBar?.escape()
        #expect(view.document.notes?.map(\.text) == ["Eins zwei drei. Vier."])
    }

    @Test("Nothing is saved that nobody has kept") func saving() async throws {
        var saved: [MeetingDocument] = [], document = meeting()
        document.notes = [.init(id: "s", kind: .summary, text: "Eins zwei drei.")]
        let page = MeetingPageController(document, sound: []) { saved.append($0) }
        let window = NSWindow(contentViewController: page)
        window.isReleasedWhenClosed = false
        window.setContentSize(NSSize(width: 1100, height: 700))
        window.layoutIfNeeded()
        page.onAsk = { _, _, _, _ in #"{"text":"Neu"}"# }
        page.page.setSelectedRange((page.page.string as NSString).range(of: "Eins zwei drei."))
        page.page.askForChange()
        page.page.askBar?.onWish?("Shorter")
        try await until(page.page, .written)
        try await Task.sleep(for: .milliseconds(400))
        #expect(saved.isEmpty)
        page.page.askBar?.onAnswer?(.keep)
        page.flush()
        #expect(saved.last?.notes?.map(\.text) == ["Neu"])
    }

    @Test("How it looks", .enabled(if: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]?.isEmpty == false)) func pictures() async throws {
        var document = meeting()
        document.title = "Eröffnung des Cafés"
        document.notes = [.init(kind: .summary, text: "Das Café öffnet am Samstag, den 18. Das Menü, das Türschild und der neue Kaffeepreis werden noch geregelt. Die Live-Musik ist auf nächste Woche verschoben."), .init(kind: .heading, text: "Aufgaben"), .init(kind: .todo(done: false), text: "Sofia: Das Menü bis Mittwoch schreiben", start: 38), .init(kind: .todo(done: false), text: "Emre: Das Türschild morgen bestellen", start: 46), .init(kind: .heading, text: "Entscheidungen"), .init(kind: .bullet, text: "Ein Kaffee kostet künftig 3,50 Euro.", start: 80)]
        for (name, look) in [("light", NSAppearance.Name.aqua), ("dark", .darkAqua)] {
            let page = MeetingPageController(document, sound: []) { _ in }
            let window = NSWindow(contentViewController: page)
            window.isReleasedWhenClosed = false
            window.appearance = NSAppearance(named: look)
            window.setContentSize(NSSize(width: 860, height: 640))
            window.layoutIfNeeded()
            page.page.onRewrite = { notes, _, _ in try await Task.sleep(for: .milliseconds(150)); return MeetingRewrite.apply("Das Café öffnet am Samstag, den 18. Die Live-Musik kommt später.", to: notes) }
            func picture(_ step: String) throws {
                window.layoutIfNeeded()
                page.view.displayIfNeeded()
                let image = try #require(page.view.bitmapImageRepForCachingDisplay(in: page.view.bounds))
                page.view.cacheDisplay(in: page.view.bounds, to: image)
                try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!).appending(path: "ask-\(name)-\(step).png"))
            }
            let layout = page.page.layoutManager as! MeetingLayoutManager, words = page.page.string as NSString
            try picture("calm")
            layout.pointed = (words.range(of: "Emre: Das").location, true)
            page.page.needsDisplay = true
            try picture("pointed")
            layout.pointed = nil
            page.page.setSelectedRange((page.page.string as NSString).range(of: document.notes![0].text))
            try picture("0")
            page.page.askForChange()
            try picture("1")
            page.page.askBar?.onWish?("Shorter")
            try picture("2")
            // The light is a layer that moves, so it is drawn from the layers and halfway through.
            let light = try #require(page.page.subviews.compactMap { $0 as? Shimmer }.first)
            #expect(light.frame.size == page.page.bounds.size && light.layer?.sublayers?.isEmpty == false)
            // In the window it lies on the very lines, not mirrored.
            let whole = try #require(window.contentView?.layer), shape = try #require((light.layer?.sublayers?.first?.mask as? CAShapeLayer)?.path?.boundingBox)
            let there = try #require(light.layer).convert(shape, to: whole), first = page.page.firstRect(forCharacterRange: page.page.selectedRange(), actualRange: nil)
            let line = window.convertFromScreen(first), top = whole.isGeometryFlipped ? whole.bounds.height - line.maxY : line.maxY
            print("LIGHT", there, line, whole.isGeometryFlipped)
            #expect(abs((whole.isGeometryFlipped ? there.minY : there.maxY) - top) < 3)
            (light.layer?.sublayers?.first as? CAGradientLayer)?.removeAllAnimations()
            (light.layer?.sublayers?.first as? CAGradientLayer)?.locations = [0.2, 0.5, 0.8]
            let size = page.page.visibleRect.size, context = try #require(CGContext(data: nil, width: Int(size.width) * 2, height: Int(size.height) * 2, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            context.scaleBy(x: 2, y: 2)
            light.layer?.render(in: context)
            try NSBitmapImageRep(cgImage: #require(context.makeImage())).representation(using: .png, properties: [:])!.write(to: URL(filePath: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!).appending(path: "ask-\(name)-light.png"))
            try await until(page.page, .written)
            try picture("3")
        }
    }
}
