import AppKit
@testable import ClemiiMeetings
import Testing

/// One word every half second.
func say(_ text: String, from: Double = 0) -> [MeetingDocument.Word] {
    text.split(separator: " ").enumerated().map { .init(text: String($1), start: from + Double($0) / 2, end: from + Double($0) / 2 + 0.4) }
}

@MainActor func meeting() -> MeetingDocument {
    MeetingDocument(id: "m", title: "Montag", created: "2026-12-27T09:30:00.000Z", seconds: 20, people: ["a": "Jana", "b": "Emre"], blocks: [
        .turn(.init(id: "t1", person: "a", words: say("Wir treffen uns am Doners tag um neun."))),
        .turn(.init(id: "t2", person: "b", words: say("Der Text fehlt noch.", from: 6))),
        .note(.init(id: "n1", kind: .todo(done: false), text: "Text schreiben")),
        .turn(.init(id: "t3", person: "a", words: say("Gut, bis dann.", from: 12))),
    ])
}

/// The page in a window that is never shown, driven through the same calls the keyboard makes.
@MainActor final class Page {
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 800, height: 700), styleMask: [.titled], backing: .buffered, defer: false)
    let view: MeetingTextView
    init(_ document: MeetingDocument = meeting(), _ form: MeetingText.Form = .transcript) {
        view = MeetingTextView(document, form: form, subtitle: "Today")
        window.isReleasedWhenClosed = false
        window.contentView!.addSubview(view)
        window.makeFirstResponder(view)
    }
    var text: NSString { view.string as NSString }
    /// One step a person would undo at once.
    func step(_ body: () -> Void) {
        view.breakUndoCoalescing()
        view.undoManager!.groupsByEvent = false
        view.undoManager!.beginUndoGrouping()
        body()
        view.undoManager!.endUndoGrouping()
    }
    func caret(after words: String) { let range = text.range(of: words); view.setSelectedRange(NSRange(location: NSMaxRange(range), length: 0)) }
    func caret(before words: String) { view.setSelectedRange(NSRange(location: text.range(of: words).location, length: 0)) }
    func type(_ string: String) { for character in string { view.insertText(String(character), replacementRange: NSRange(location: NSNotFound, length: 0)) } }
    var kinds: [String] {
        view.document.blocks.map {
            switch $0 {
            case .turn(let turn): "\(turn.person ?? "-"): \(turn.text)"
            case .note(let note): "\(note.kind): \(note.text)"
            }
        }
    }
}

@MainActor @Suite("The page", .serialized) struct EditorTests {
    @Test("Opening changes nothing") func opening() {
        #expect(Page().view.document == meeting())
    }

    @Test("A corrected word takes the place of what it replaces, all others keep their time") func correcting() throws {
        let page = Page()
        page.view.setSelectedRange(page.text.range(of: "Doners tag"))
        page.view.insertText("Donnerstag", replacementRange: NSRange(location: NSNotFound, length: 0))
        let words = try #require(page.view.document.turns.first).words, before = meeting().turns[0].words
        #expect(words.map(\.text).joined(separator: " ") == "Wir treffen uns am Donnerstag um neun.")
        #expect(words[4] == .init(text: "Donnerstag", start: before[4].start, end: before[5].end))
        #expect(words.last == before.last)
        #expect(page.view.document.turns[1] == meeting().turns[1])
    }

    @Test("Return inside a turn splits it, backspace joins it again, and no time moves") func splitting() {
        let page = Page()
        page.caret(before: "am Doners")
        page.view.insertNewline(nil)
        let split = page.view.document.turns
        #expect(split.map(\.text).prefix(2) == ["Wir treffen uns", "am Doners tag um neun."])
        #expect(split[0].id == "t1" && split[1].id != "t1" && split[1].person == "a")
        #expect(split[0].words + split[1].words == meeting().turns[0].words)
        page.view.deleteBackward(nil)
        #expect(page.view.document == meeting())
    }

    @Test("Forward delete never pulls what was said into a note") func forward() {
        let page = Page()
        page.caret(after: "Text schreiben")
        page.view.deleteForward(nil)
        #expect(page.view.document == meeting())
        // Inside a line it deletes as ever.
        page.caret(before: "schreiben")
        page.view.deleteForward(nil)
        #expect(page.kinds[2].hasSuffix("Text chreiben"))
    }

    @Test("Joining two people's turns keeps every word and its time") func joining() {
        let page = Page()
        page.caret(before: "Der Text")
        page.view.deleteBackward(nil)
        page.type(" ")
        let turns = page.view.document.turns
        #expect(turns[0].words == meeting().turns[0].words + meeting().turns[1].words)
        #expect(turns[0].person == "a")
    }

    @Test("Return after a turn starts a note; what was said never slips into a note or the title") func notes() {
        let page = Page()
        page.caret(after: "um neun.")
        page.view.insertNewline(nil)
        page.type("# Termin")
        page.view.insertNewline(nil)
        page.type("[] Raum buchen")
        page.view.insertNewline(nil)
        page.view.insertNewline(nil)
        page.type("Klar")
        #expect(page.kinds == ["a: Wir treffen uns am Doners tag um neun.", "heading: Termin", "todo(done: false): Raum buchen", "text: Klar",
                               "b: Der Text fehlt noch.", "todo(done: false): Text schreiben", "a: Gut, bis dann."])
        page.caret(before: "Gut, bis")
        page.view.deleteBackward(nil)
        page.caret(before: "Wir treffen")
        page.view.deleteBackward(nil)
        #expect(page.view.document.turns == meeting().turns)
    }

    @Test("A note can follow the last word") func lastLine() {
        let page = Page()
        page.view.setSelectedRange(NSRange(location: page.text.length, length: 0))
        page.view.insertNewline(nil)
        page.type("- eins")
        page.view.insertNewline(nil)
        page.type("zwei")
        #expect(page.kinds.suffix(3) == ["a: Gut, bis dann.", "bullet: eins", "bullet: zwei"])
    }

    @Test("Tasks tick, names change everywhere and join, and each is one step back") func margin() {
        let page = Page()
        page.step { page.view.toggle(at: page.text.range(of: "Text schreiben").location) }
        #expect(page.kinds[2] == "todo(done: true): Text schreiben")
        page.step { page.view.rename("b", to: "Sofia") }
        #expect(page.view.document.people == ["a": "Jana", "b": "Sofia"])
        page.step { page.view.rename("b", to: " Jana ") }
        #expect(page.view.document.people == ["a": "Jana"])
        #expect(page.view.document.turns.allSatisfy { $0.person == "a" })
        page.view.undoManager!.undo()
        #expect(page.view.document.people == ["a": "Jana", "b": "Sofia"])
        #expect(page.view.document.turns[1].person == "b")
        page.view.undoManager!.undo()
        page.view.undoManager!.undo()
        #expect(page.view.document == meeting())
        page.view.undoManager!.redo()
        #expect(page.kinds[2] == "todo(done: true): Text schreiben")
    }

    @Test("Text being composed, as in Japanese, stays untouched until it is confirmed") func composing() {
        let page = Page()
        page.caret(after: "Der Text")
        let here = NSRange(location: NSNotFound, length: 0)
        page.view.setMarkedText("か", selectedRange: NSRange(location: 1, length: 0), replacementRange: here)
        page.view.setMarkedText("かい", selectedRange: NSRange(location: 2, length: 0), replacementRange: here)
        #expect(page.view.hasMarkedText())
        page.view.insertText("会議", replacementRange: here)
        #expect(!page.view.hasMarkedText())
        #expect(page.view.document.turns[1].text == "Der Text会議 fehlt noch.")
    }

    @Test("Pasting brings text only, also several lines at once") func pasting() {
        let page = Page()
        let board = NSPasteboard.withUniqueName()
        board.clearContents()
        board.setData(Data("<b>fett</b>".utf8), forType: .html)
        board.setString("eins\nzwei", forType: .string)
        page.caret(after: "Text schreiben")
        #expect(page.view.readSelection(from: board))
        #expect(page.kinds[2...3] == ["todo(done: false): Text schreibeneins", "todo(done: false): zwei"])
        board.releaseGlobally()
    }

    @Test("Whatever is done, no word is lost, ids stay single, and undo leads all the way back", arguments: 1...40) func anything(seed: UInt64) throws {
        var state = seed
        func random(_ count: Int) -> Int { state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407; return Int((state >> 33) % UInt64(max(1, count))) }
        let page = Page(), start = page.view.document
        var steps = 0
        for _ in 0..<40 {
            page.step {
                let at = random(page.text.length + 1)
                page.view.setSelectedRange(NSRange(location: at, length: random(3) == 0 ? random(min(30, page.text.length - at) + 1) : 0))
                switch random(8) {
                case 0, 1: page.view.insertNewline(nil)
                case 2, 3: page.view.deleteBackward(nil)
                case 4: page.type(["neu ", "- ", "# ", "[] ", "👩‍💻"][random(5)])
                case 5: page.view.deleteForward(nil)
                case 6: page.view.insertText("eins\nzwei drei", replacementRange: NSRange(location: NSNotFound, length: 0))
                default: page.view.rename(["a", "b"][random(2)], to: ["Jana", "Emre", "Sofia"][random(3)])
                }
            }
            steps += 1
            let document = page.view.document
            let shown = page.view.string.split(whereSeparator: \.isWhitespace).map(String.init)
            let kept = (document.blocks.map { switch $0 { case .turn(let turn): turn.text; case .note(let note): note.text } })
                .joined(separator: " ").split(whereSeparator: \.isWhitespace).map(String.init)
            try #require(shown == kept)
            let ids = document.blocks.map { switch $0 { case .turn(let turn): turn.id; case .note(let note): note.id } }
            try #require(Set(ids).count == ids.count)
            let words = document.turns.flatMap(\.words)
            try #require(zip(words, words.dropFirst()).allSatisfy { $0.start <= $1.start + 1e-9 })
        }
        while page.view.undoManager!.canUndo { page.view.undoManager!.undo(); steps -= 1 }
        #expect(page.view.document == start)
    }

    private static func noted() -> MeetingDocument {
        var document = meeting()
        document.notes = [
            .init(id: "s", kind: .summary, text: "Donnerstag um neun.", start: 2),
            .init(id: "h", kind: .heading, text: "To do"),
            .init(id: "d1", kind: .todo(done: false), text: "Emre: Text schreiben", start: 6),
            .init(id: "d2", kind: .todo(done: false), text: "Jana: Raum buchen", start: 12),
        ]
        return document
    }
    private func notes(_ page: Page) -> [String] { (page.view.document.notes ?? []).map { "\($0.kind): \($0.text)" } }

    @Test("The page changes the title and the notes, never what was said") func pageSide() {
        let page = Page(Self.noted(), .page)
        #expect(page.view.document == Self.noted())
        page.caret(after: "Montag")
        page.type("!")
        page.view.insertNewline(nil)
        page.type("- Punkt")
        page.caret(before: "Donnerstag")
        page.view.deleteBackward(nil)
        #expect(page.view.document.title == "Montag!")
        #expect(notes(page).prefix(2) == ["bullet: Punkt", "text: Donnerstag um neun."])
        #expect(page.view.document.blocks == Self.noted().blocks)
        #expect(Page().view.document.notes == nil)
    }

    @Test("A block keeps its moment when it changes; a new line below it has none") func moments() {
        let page = Page(Self.noted(), .page)
        page.caret(after: "Text schreiben")
        page.type(" heute")
        page.view.insertNewline(nil)
        page.type("Neu")
        let notes = page.view.document.notes!
        #expect(notes[2].text == "Emre: Text schreiben heute" && notes[2].start == 6)
        #expect(notes[3].text == "Neu" && notes[3].start == nil && notes[3].kind == .todo(done: false))
    }

    @Test("Blocks move, change and go, and each is one step back") func blocks() {
        let page = Page(Self.noted(), .page), start = page.view.document
        func at(_ words: String) -> Int { page.text.paragraphRange(for: page.text.range(of: words)).location }
        page.step { page.view.move(at("Jana: Raum"), before: at("Emre: Text")) }
        #expect(page.view.document.notes?.map(\.id) == ["s", "h", "d2", "d1"])
        page.step { page.view.move(at("Donnerstag"), before: page.text.length) }
        #expect(page.view.document.notes?.map(\.id) == ["h", "d2", "d1", "s"])
        #expect(page.view.document.notes?.last?.start == 2)
        page.step { page.view.delete(at("Donnerstag")) }
        page.step { page.view.delete(at("To do")) }
        #expect(page.view.document.notes?.map(\.id) == ["d2", "d1"])
        #expect(page.view.document.title == "Montag")
        while page.view.undoManager!.canUndo { page.view.undoManager!.undo() }
        #expect(page.view.document == start)
    }

    @Test("Everything can be deleted, and an empty page can be opened and written on") func nothing() {
        let page = Page(meeting(), .page), before = page.view.document
        page.step { page.view.selectAll(nil); page.view.deleteBackward(nil) }
        _ = page.view.typingAttributes
        page.step { page.type("New") }
        #expect(page.view.document.title == "New")
        page.view.undoManager!.undo()
        page.view.undoManager!.undo()
        #expect(page.view.document == before)
        let blank = Page(MeetingDocument(title: "", created: "", seconds: 0, blocks: []), .page)
        _ = blank.view.typingAttributes
        blank.step { blank.type("Hello") }
        #expect(blank.view.document.title == "Hello")
    }

    @Test("What clemii writes stands below what was there, and goes in one step") func adding() {
        let page = Page(meeting(), .page)
        page.step {
            page.caret(after: "Montag")
            page.view.insertNewline(nil)
            page.type("Meins")
        }
        let before = page.view.document
        page.step { page.view.add([.init(kind: .summary, text: "Kurz.", start: 1), .init(kind: .bullet, text: "Eins")], title: "Termin") }
        #expect(page.view.document.title == "Termin")
        #expect(notes(page) == ["text: Meins", "summary: Kurz.", "bullet: Eins"])
        #expect(page.view.document.notes?[1].start == 1)
        page.view.undoManager!.undo()
        #expect(page.view.document.notes == before.notes)
        #expect(page.view.document == before)
    }

    @Test("A name is replaced only where it is one") func names() {
        #expect(MeetingDocument.replacing("Speaker 1", with: "Jana", in: "Speaker 1 asks Speaker 12. (Speaker 1)") == "Jana asks Speaker 12. (Jana)")
        let document = MeetingDocument(title: "", created: "", seconds: 1, people: ["1": "Speaker 1", "2": "Speaker 2"], blocks: [], notes: [.init(kind: .todo(done: false), text: "Speaker 1: call Speaker 2")])
        #expect(document.renaming("1", to: "Emre").notes?.first?.text == "Emre: call Speaker 2")
    }
}
