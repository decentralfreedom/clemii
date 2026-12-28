import AppKit
import Testing
@testable import ClemiiMeetings

/// Counts as the window in front, so the caret shows without taking the screen.
private final class FrontWindow: NSWindow { override var isKeyWindow: Bool { true } }

@Suite("Searching meetings") @MainActor struct SearchTests {
    private func said(_ id: String, _ text: String, at start: Double = 0) -> MeetingDocument.Block {
        .turn(.init(id: id, person: "a", words: text.split(separator: " ").enumerated().map { .init(text: String($1), start: start + Double($0), end: start + Double($0) + 0.5) }))
    }
    private var meeting: MeetingDocument {
        MeetingDocument(id: "m1", title: "Büro", created: "2026-12-22T13:18:00Z", seconds: 600, people: ["a": "Jana"],
                        blocks: [said("t1", "Guten Morgen zusammen")] + (0..<60).map { said("f\($0)", "Das ist Satz Nummer \($0)", at: Double($0 + 1) * 5) } + [said("t2", "Der Mietvertrag für die Räume läuft aus", at: 400)],
                        notes: [.init(id: "n1", kind: .summary, text: "Der Umzug kostet 9000 Euro"), .init(id: "n2", kind: .text, text: "")])
    }

    @Test("Finds what stands in the title, the summary, the names, the date or was said; every word counts") func finds() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MeetingStore(root: root)
        try await store.save(meeting)
        try await store.save(MeetingDocument(id: "m2", title: "Other", created: "2026-12-23T10:00:00Z", seconds: 5, people: [:], blocks: [said("x", "Guten Tag")]))
        _ = await store.list()
        for wanted in ["buro", "umzug 9000", "JANA", "raume vertrag", "2026 mietvertrag"] { #expect(await store.find(wanted).keys.sorted() == ["m1"], "\(wanted)") }
        #expect(await store.find("guten").count == 2)
        #expect(await store.find("mietvertrag april").isEmpty)
        #expect(await store.find("umzug")["m1"]?.block == "n1")
        #expect(await store.find("buro")["m1"] == MeetingSearch.Found())
        #expect(await store.find("vertrag")["m1"] == MeetingSearch.Found(block: "t2", before: "…Miet", hit: "vertrag", after: " für die Räume läuft aus"))
        #expect(await store.find("aus")["m1"] == MeetingSearch.Found(block: "t2", before: "…Mietvertrag für die Räume läuft ", hit: "aus"))
        // A correction is found at the next look at the list, the old word no longer.
        var changed = meeting
        changed.notes![0].text = "Der Umzug entfällt"
        try await store.save(changed)
        _ = await store.list()
        #expect(await store.find("9000").isEmpty)
        #expect(await store.find("entfallt").count == 1)
    }

    @Test("Marks are places in the text as it is written") func places() {
        let text = "Ko\u{0308}ln und Köln 👍 KÖLN" as NSString
        #expect(MeetingSearch.places(["koln"], in: text).map(text.substring) == ["Ko\u{0308}ln", "Köln", "KÖLN"])
    }

    private func open(_ defaults: UserDefaults) -> (MeetingPageController, NSWindow) {
        let page = MeetingPageController(meeting, sound: []) { _ in }
        page.defaults = defaults
        let window = FrontWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 600), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = page.view
        window.layoutIfNeeded()
        return (page, window)
    }
    private func isSeen(_ range: NSRange, in view: MeetingTextView) -> Bool {
        let rect = view.layoutManager!.boundingRect(forGlyphRange: view.layoutManager!.glyphRange(forCharacterRange: range, actualCharacterRange: nil), in: view.textContainer!)
        return view.visibleRect.contains(rect.offsetBy(dx: view.textContainerOrigin.x, dy: view.textContainerOrigin.y))
    }

    @Test("A result opens a transcript that is away, goes to the words, and leaves the choice alone") func reveals() throws {
        let name = UUID().uuidString, defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        defaults.set(false, forKey: MeetingPageController.shown)
        let (page, window) = open(defaults)
        let before = page.document, words = MeetingSearch.words("vertrag")
        // Typing only marks.
        page.find(words)
        #expect(!page.isTranscriptShown && page.transcript.found.count == 1)
        page.find(words, goTo: "t2")
        window.layoutIfNeeded()
        #expect(page.isTranscriptShown && isSeen(page.transcript.found[0], in: page.transcript))
        #expect(defaults.object(forKey: MeetingPageController.shown) as? Bool == false)
        page.find(MeetingSearch.words("umzug"), goTo: "n1")
        #expect(page.transcript.found.isEmpty && page.page.found.count == 1 && isSeen(page.page.found[0], in: page.page))
        #expect(page.document == before && page.page.undoManager?.canUndo != true)
        page.find([])
        #expect(page.page.found.isEmpty)
    }

    @Test("Marks move with the words while one types") func moves() {
        let (page, window) = open(UserDefaults())
        page.find(["umzug"])
        let view = page.page!, at = view.found[0]
        view.insertText("Ja. ", replacementRange: NSRange(location: at.location - 4, length: 0))
        #expect((view.string as NSString).substring(with: view.found[0]) == "Umzug" && view.found[0].location == at.location + 4)
        _ = window
    }

    @Test("The list shows the passage; Return opens the first, Escape brings all back") func list() async throws {
        let entries = (1...3).map { MeetingStore.Entry(id: "\($0)", title: "M\($0)", created: .now, seconds: 60, people: [], folder: URL(filePath: "/tmp"), isUnwritten: false) }
        var opened: [String] = [], blocks: [String] = [], words: [[String]] = []
        let list = MeetingListController(open: { opened.append($0.id) }, delete: { _ in })
        list.onSearch = { $0 == "none" ? [:] : ["2": .init(block: "b", before: "…Miet", hit: "vertrag", after: " läuft")] }
        list.onWords = { words.append($0) }
        list.onResult = { blocks.append($1) }
        list.show(entries)
        func all(_ view: NSView) -> [NSView] { [view] + view.subviews.flatMap(all) }
        let table = try #require(all(list.view).lazy.compactMap { $0 as? MeetingTable }.first), field = try #require(all(list.view).lazy.compactMap { $0 as? NSSearchField }.first)
        func type(_ text: String, until count: Int) async throws {
            field.stringValue = text
            list.controlTextDidChange(Notification(name: NSControl.textDidChangeNotification))
            for _ in 0..<200 where table.numberOfRows != count { try await Task.sleep(for: .milliseconds(10)) }
            #expect(table.numberOfRows == count)
        }
        try await type("vertrag", until: 1)
        let row = try #require(list.tableView(table, viewFor: nil, row: 0)), text = NSTextView()
        #expect(row.subviews.compactMap { ($0 as? NSTextField)?.stringValue } == ["M2", "Today  …Mietvertrag läuft"])
        #expect(list.control(field, textView: text, doCommandBy: #selector(NSResponder.insertNewline)))
        #expect(opened == ["2"] && blocks == ["b"])
        try await type("none", until: 0)
        #expect(list.control(field, textView: text, doCommandBy: #selector(NSResponder.cancelOperation)))
        #expect(table.numberOfRows == 3 && field.stringValue.isEmpty && words == [["vertrag"], ["none"], []])
        #expect(!list.control(field, textView: text, doCommandBy: #selector(NSResponder.cancelOperation)))
    }

    @Test("The caret is as tall as the letters, also in an empty line and beside a title") func caret() throws {
        let (page, window) = open(UserDefaults())
        let view = page.page!, string = view.string as NSString
        window.makeFirstResponder(view)
        func look(_ index: Int) throws -> (caret: NSRect, base: CGFloat, font: NSFont) {
            view.setSelectedRange(NSRange(location: index, length: 0))
            view.updateInsertionPointStateAndRestartTimer(true)
            // One caret: the text view's own does not stand there as well.
            #expect(view.isCaretShown && view.subviews.filter { $0 is NSTextInsertionIndicator } == [view.caret])
            let layout = view.layoutManager!, glyph = layout.glyphIndexForCharacter(at: index)
            let base = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil).minY + layout.location(forGlyphAt: glyph).y + view.textContainerOrigin.y
            return (view.caret.frame, base, view.textStorage!.attribute(.font, at: index, effectiveRange: nil) as! NSFont)
        }
        let empty = string.length - 1
        for index in [2, string.range(of: "Umzug").location + 2, empty] {
            let (caret, base, font) = try look(index)
            #expect(abs(caret.minY - (base - font.ascender)) < 0.6 && abs(caret.maxY - (base - font.descender)) < 0.6, "\(index)")
        }
        #expect(try look(string.range(of: "Umzug").location + 3).caret.minX > look(string.range(of: "Umzug").location + 2).caret.minX)
        view.setSelectedRange(NSRange(location: 0, length: 3))
        view.updateInsertionPointStateAndRestartTimer(true)
        #expect(!view.isCaretShown)
    }
}
