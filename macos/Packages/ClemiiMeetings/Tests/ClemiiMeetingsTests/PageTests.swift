import AppKit
import Testing
@testable import ClemiiMeetings

private func meeting(_ id: String, title: String = "Montag", created: String = "2026-12-27T09:30:00.000Z", turns: Int = 2) -> MeetingDocument {
    let blocks = (0..<turns).map { number -> [String: Any] in
        let words = (0..<16).map { ["text": "word\($0)", "start": Double(number * 6) + Double($0) * 0.3, "end": Double(number * 6) + Double($0) * 0.3 + 0.25] as [String: Any] }
        return ["id": "t\(number)", "type": "turn", "person": number % 2 == 0 ? "a" : "b", "words": words]
    }
    let json: [String: Any] = ["version": 1, "id": id, "title": title, "created": created, "seconds": Double(turns * 6), "people": ["a": "Jana", "b": "Emre"], "blocks": blocks]
    return try! JSONDecoder().decode(MeetingDocument.self, from: JSONSerialization.data(withJSONObject: json))
}

@Suite("Meetings on disk")
struct StoreTests {
    private func folder() -> URL { FileManager.default.temporaryDirectory.appending(path: "clemii-meetings-\(UUID().uuidString)") }

    @Test("Saved, listed newest first and opened again, also by a fresh start of the app")
    func roundTrip() async throws {
        let root = folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MeetingStore(root: root)
        #expect(await store.list().isEmpty)
        try await store.save(meeting("old", created: "2026-12-01T09:30:00.000Z"))
        let place = try await store.save(meeting("new"))
        let fresh = MeetingStore(root: root)
        #expect(await fresh.list().map(\.id) == ["new", "old"])
        #expect(await fresh.list().first?.people == ["Jana", "Emre"])
        #expect(try await fresh.open("old") == meeting("old", created: "2026-12-01T09:30:00.000Z"))
        // A new title changes the page, not the place.
        #expect(try await fresh.save(meeting("new", title: "Dienstag")).standardizedFileURL == place.standardizedFileURL)
        #expect(await fresh.list().first?.title == "Dienstag")
        #expect(try String(contentsOf: place.appending(path: "Meeting.md"), encoding: .utf8).contains("Dienstag"))
    }

    @Test("A broken folder hides no other meeting and is left as it is")
    func broken() async throws {
        let root = folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let bad = root.appending(path: "bad")
        try FileManager.default.createDirectory(at: bad, withIntermediateDirectories: true)
        try Data("{".utf8).write(to: bad.appending(path: "meeting.json"))
        let store = MeetingStore(root: root)
        try await store.save(meeting("good"))
        #expect(await store.list().map(\.id) == ["good"])
        #expect(try Data(contentsOf: bad.appending(path: "meeting.json")) == Data("{".utf8))
    }

    @Test("An id cannot lead out of the folder, and two meetings of one minute stay apart")
    func places() async throws {
        let root = folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MeetingStore(root: root)
        let escape = try await store.save(meeting("../../escape"))
        #expect(escape.deletingLastPathComponent().standardizedFileURL.path == root.standardizedFileURL.path)
        let one = try await store.save(meeting("12345678-a")), two = try await store.save(meeting("12345678-b"))
        #expect(one != two)
        #expect(await store.list().count == 3)
    }
}

@Suite("The meeting page")
@MainActor
struct PageTests {
    @Test("Each spot of the line shows who spoke most there; silence stays empty")
    func columns() {
        let pieces: [VoiceLine.Piece] = [.init(start: 0, end: 10, person: 0), .init(start: 4, end: 4.2, person: 1), .init(start: 20, end: 30, person: 1)]
        let spots = VoiceLine.spots(pieces, seconds: 30, count: 30)
        #expect(spots[0..<10].allSatisfy { $0 == 0 } && spots[11..<20].allSatisfy { $0 == nil } && spots[20...].allSatisfy { $0 == 1 })
        #expect(VoiceLine.spots(pieces, seconds: 0, count: 30).isEmpty)
        #expect(VoiceLine.spots(pieces, seconds: 30, count: 0).isEmpty)
    }

    @Test("What clemii is doing stands under the people, not over them")
    func offer() throws {
        let page = MeetingPageController(meeting("m"), sound: []) { _ in }
        page.loadViewIfNeeded()
        page.view.frame = NSRect(x: 0, y: 0, width: 1000, height: 700)
        page.view.layoutSubtreeIfNeeded()
        page.show(.working)
        let offer = try #require(page.page.subviews.first { $0 is NSStackView })
        #expect(!offer.isHidden && offer.frame.minY > page.page.headBottom)
    }

    private func shown(_ document: MeetingDocument, sound: [URL] = [], width: CGFloat = 1000, dark: Bool = false) -> (MeetingPageController, NSWindow) {
        let page = MeetingPageController(document, sound: sound) { _ in }
        page.defaults = UserDefaults(suiteName: "clemii.tests")!
        page.defaults.removePersistentDomain(forName: "clemii.tests")
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: 700), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.contentViewController = page
        window.setContentSize(NSSize(width: width, height: 700))
        window.contentView!.layoutSubtreeIfNeeded()
        return (page, window)
    }

    @Test("The hand is over what can be clicked, the text cursor only over text")
    func pointer() throws {
        let (page, window) = shown(meeting("m"), sound: [URL(filePath: "/none.wav")])
        defer { window.close() }
        let view = page.page!, bar = page.bar
        bar.button.isEnabled = true
        #expect(view.cursor(at: .zero, over: bar.button) == .pointingHand)
        #expect(view.cursor(at: .zero, over: bar.voices) == .pointingHand)
        #expect(view.cursor(at: .zero, over: bar) == .arrow)
        #expect(view.cursor(at: NSPoint(x: view.textContainerOrigin.x + 20, y: view.textContainerOrigin.y + 10), over: view) == .iBeam)
        // The rects of the text view do not cover those of the buttons any more.
        #expect(view.subviews.contains(bar))
        let said = page.transcript!, name = try #require(said.marginButtons().first).accessibilityFrameInParentSpace()
        #expect(said.cursor(at: NSPoint(x: name.midX, y: name.midY), over: said) == .pointingHand)
    }

    @Test("The transcript goes and comes, and in a narrow window it waits to be asked")
    func transcript() async throws {
        let (page, window) = shown(meeting("m"))
        defer { window.close() }
        #expect(page.isTranscriptShown)
        let before = page.page.frame.width
        page.toggleTranscript()
        #expect(!page.isTranscriptShown && page.page.frame.width > before + 300)
        // Sliding: every step a little further, and it ends exactly where it should.
        var widths: [CGFloat] = []
        page.turnTranscript(slides: true)
        for step in 0..<30 { page.slide(Double(step) / 60); widths.append(page.page.frame.width) }
        #expect(Set(widths).count > 5 && zip(widths, widths.dropFirst()).allSatisfy { $0 >= $1 } && widths.last == before)
        page.turnTranscript(slides: false)
        // The next meeting remembers it.
        let next = MeetingPageController(meeting("n"), sound: []) { _ in }
        next.defaults = page.defaults
        next.view.frame = NSRect(x: 0, y: 0, width: 1000, height: 700)
        next.view.layoutSubtreeIfNeeded()
        // The whole window, but for the scroll bar that a Mac with a mouse always shows.
        let scroll = try #require(next.page.enclosingScrollView)
        #expect(!next.isTranscriptShown && scroll.frame.width == 1000 && next.page.frame.width == scroll.contentSize.width)
        let (narrow, small) = shown(meeting("m"), width: 640)
        defer { small.close() }
        #expect(!narrow.isTranscriptShown)
        #expect(narrow.menu().items.map(\.title).contains("Copy Transcript"))
    }

    @Test("The player stays under the people, whatever plays or moves")
    func player() throws {
        let (page, window) = shown(meeting("m", title: "A title so long that it needs two lines on any page of this width"), sound: [URL(filePath: "/none.wav")])
        defer { window.close() }
        let place = page.bar.frame
        #expect(place.minY > page.page.textContainerOrigin.y + 60)
        page.bar.show(now: 3, seconds: 60, isPlaying: true)
        page.seek(4)
        page.page.scroll(NSPoint(x: 0, y: 200))
        page.page.scroll(.zero)
        page.view.needsLayout = true
        window.contentView!.layoutSubtreeIfNeeded()
        #expect(page.bar.frame == place)
        page.page.setSelectedRange(NSRange(location: 0, length: 0))
        page.page.insertText("Even longer than that, so that it certainly has one line more. ", replacementRange: page.page.selectedRange())
        #expect(page.bar.frame.minY > place.minY)
    }

    @Test("Two voices can be made one person and taken apart again, also after a restart")
    func same() throws {
        var saved: MeetingDocument?
        let start = meeting("m", turns: 4), page = MeetingPageController(start, sound: []) { saved = $0 }
        page.loadViewIfNeeded()
        page.page.onRename?("b", "Jana")
        page.flush()
        #expect(saved?.people == ["a": "Jana"] && saved?.turns.allSatisfy { $0.person == "a" } == true)
        let again = MeetingPageController(try JSONDecoder().decode(MeetingDocument.self, from: JSONEncoder().encode(#require(saved))), sound: []) { saved = $0 }
        again.loadViewIfNeeded()
        let joined = try #require(again.document.joined.first)
        #expect(joined.name == "Emre" && joined.into == "a")
        again.page.onSeparate?(joined)
        again.flush()
        #expect(saved == start)
    }

    @Test("Taken apart again: the notes, a turn split in between, and a voice that had come before")
    func apart() throws {
        var saved: MeetingDocument?
        var start = meeting("m", turns: 4)
        start.people = ["a": "Jana", "b": "Emre"]
        start.notes = [.init(id: "n1", kind: .todo(done: false), text: "Emre: Bilder"), .init(id: "n2", kind: .todo(done: false), text: "Jana: Texte"), .init(id: "n3", kind: .text, text: "Jana fragt Emre")]
        let page = MeetingPageController(start, sound: []) { saved = $0 }
        page.loadViewIfNeeded()
        page.page.onRename?("b", "Jana")
        let turn = try #require(start.turns.first { $0.person == "b" }), view = page.transcript!
        let string = view.string as NSString, first = NSMaxRange(string.range(of: turn.text))
        let place = string.range(of: turn.text, range: NSRange(location: first, length: string.length - first))
        view.setSelectedRange(NSRange(location: place.location + (turn.words[0].text as NSString).length + 1, length: 0))
        view.insertNewline(nil)
        page.flush()
        #expect(saved?.notes?.map(\.text) == ["Jana: Bilder", "Jana: Texte", "Jana fragt Jana"])
        page.page.onSeparate?(try #require(saved?.joined.first))
        page.flush()
        #expect(saved?.notes?.prefix(2).map(\.text) == ["Emre: Bilder", "Jana: Texte"])
        let (now, before) = (saved?.turns.count { $0.person == "b" }, start.turns.count { $0.person == "b" })
        #expect(now == before + 1)
        #expect(saved?.joined.isEmpty == true)

        // Three voices, one after the other.
        var three = meeting("k", turns: 6)
        three.people = ["a": "A", "b": "B", "c": "C"]
        for index in three.blocks.indices { if case .turn(var turn) = three.blocks[index] { turn.person = ["a", "b", "c"][index % 3]; three.blocks[index] = .turn(turn) } }
        let other = MeetingPageController(three, sound: []) { saved = $0 }
        other.loadViewIfNeeded()
        other.page.onRename?("a", "B")
        other.page.onRename?("b", "C")
        for person in ["b", "a"] { other.page.onSeparate?(try #require(other.document.joined.first { $0.person == person })) }
        other.flush()
        #expect(saved == three)
    }

    @Test("Undo in one meeting does not reach into the one before")
    func undoStays() throws {
        let (page, window) = shown(meeting("m"))
        defer { window.close() }
        page.page.setSelectedRange(NSRange(location: 0, length: 0))
        page.page.insertText("Neu ", replacementRange: page.page.selectedRange())
        let undo = try #require(window.undoManager)
        #expect(undo.canUndo)
        page.viewWillDisappear()
        #expect(!undo.canUndo)
    }

    @Test("Files can be dropped on both sides")
    func drops() {
        let (page, window) = shown(meeting("m"))
        defer { window.close() }
        for view in [page.page!, page.transcript!] { #expect(view.registeredDraggedTypes.contains { $0 == .fileURL || $0.rawValue == "NSFilenamesPboardType" }) }
    }

    /// `CLEMII_PICTURES=<folder>`: playing, moved down while playing, narrow, and without the transcript.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]?.isEmpty == false))
    func pictures() async throws {
        let folder = URL(filePath: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!)
        var long = meeting("m", title: "Opening the café", turns: 30)
        long.notes = [.init(kind: .summary, text: "The café opens on Saturday the 18th. A coffee costs three fifty.")]
        for title in ["To do", "Decisions", "Prices", "Music", "Team", "Later"] {
            long.notes!.append(.init(kind: .heading, text: title))
            for number in 0..<4 {
                let kind: MeetingDocument.Note.Kind = title == "To do" ? .todo(done: number == 0) : .bullet
                long.notes!.append(.init(kind: kind, text: "Jana: something to do number \(number)", start: Double(number * 6)))
            }
        }
        for (name, width, dark) in [("playing", 1000.0, false), ("moved", 1000, true), ("narrow", 640, false), ("closed", 1000, true), ("again", 1000, false)] {
            let (page, window) = shown(long, sound: [URL(filePath: "/none.wav")], width: width, dark: dark)
            // Not before the missing sound was looked for.
            try await Task.sleep(for: .milliseconds(300))
            page.bar.voices.levels = (0..<1800).map { (number: Int) -> Float in
                let time = Double(number)
                let slow: Double = 0.2 * sin(time / 9), quick: Double = 0.15 * sin(time / 2.3)
                return Float(0.25 + slow + quick)
            }
            page.bar.voices.now = 71
            page.bar.show(now: 71, seconds: 180, isPlaying: true)
            page.bar.button.isEnabled = true
            page.transcript.mark(71)
            if name == "closed" { page.toggleTranscript() }
            if name == "again" { page.show(.working) }
            try await Task.sleep(for: .milliseconds(700))
            if name == "moved" { page.page.scroll(NSPoint(x: 0, y: 420)); window.contentView!.layoutSubtreeIfNeeded() }
            let view = window.contentView!, image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: image)
            try image.representation(using: .png, properties: [:])!.write(to: folder.appending(path: "p-\(name).png"))
            window.close()
        }
    }

    @Test("Closing the page saves what was just typed, once")
    func savesOnClose() {
        var saved: [MeetingDocument] = []
        let page = MeetingPageController(meeting("m"), sound: []) { saved.append($0) }
        page.loadViewIfNeeded()
        page.page.setSelectedRange(NSRange(location: 6, length: 0))
        page.page.insertText("!", replacementRange: page.page.selectedRange())
        page.flush()
        page.flush()
        #expect(saved.map(\.title) == ["Montag!"])
    }

    @Test("Both sides change one meeting: neither overwrites the other, a name changes on both")
    func bothSides() async throws {
        var start = meeting("m"), saved: [MeetingDocument] = []
        start.notes = [.init(id: "n", kind: .todo(done: false), text: "Emre: send it", start: 6)]
        let page = MeetingPageController(start, sound: []) { saved.append($0) }
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 700), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = page
        func type(_ view: MeetingTextView, _ text: String, after: String) {
            view.setSelectedRange(NSRange(location: NSMaxRange((view.string as NSString).range(of: after)), length: 0))
            view.insertText(text, replacementRange: view.selectedRange())
        }
        type(page.page, " today", after: "send it")
        type(page.transcript, "X", after: "word3")
        type(page.page, "!", after: "Montag")
        page.transcript.onRename?("b", "Sofia")
        page.flush()
        let last = try #require(saved.last)
        #expect(last.title == "Montag!")
        #expect(last.notes?.map(\.text) == ["Sofia: send it today"])
        #expect(last.people == ["a": "Jana", "b": "Sofia"])
        #expect(last.turns[0].words[3].text == "word3X")
        #expect(last.turns.map(\.id) == ["t0", "t1"])
        // The summary arrives while somebody is at work.
        type(page.transcript, "Y", after: "word5")
        page.add([.init(kind: .summary, text: "Short.")], title: nil)
        #expect(saved.last?.notes?.count == 2 && saved.last?.turns[0].words[5].text == "word5Y")
        // From the file it is the same again.
        let again = MeetingPageController(try JSONDecoder().decode(MeetingDocument.self, from: JSONEncoder().encode(saved.last!)), sound: []) { _ in }
        again.loadViewIfNeeded()
        #expect(again.document == saved.last)
    }

    @Test("Without a recording key words open the transcript where it was said, and nothing is remembered of that")
    func leads() throws {
        var document = meeting("m", turns: 400)
        document.notes = [.init(kind: .todo(done: false), text: "Firma bis Mittwoch zusagen", start: 1_800)]
        let defaults = UserDefaults(suiteName: "leads")!
        defaults.removePersistentDomain(forName: "leads")
        defaults.set(false, forKey: MeetingPageController.shown)
        for width in [1_200.0, 700] {
            let page = MeetingPageController(document, sound: []) { _ in }
            page.defaults = defaults
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: 760), styleMask: [.titled], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.contentViewController = page
            window.setContentSize(NSSize(width: width, height: 760))
            window.contentView!.layoutSubtreeIfNeeded()
            #expect(!page.isTranscriptShown)
            page.page.onPlay?(1_800)
            #expect(page.isTranscriptShown)
            let view = try #require(page.transcript), played = try #require(view.played), layout = view.layoutManager!
            let word = layout.boundingRect(forGlyphRange: layout.glyphRange(forCharacterRange: played, actualCharacterRange: nil), in: view.textContainer!).offsetBy(dx: view.textContainerOrigin.x, dy: view.textContainerOrigin.y)
            #expect(view.visibleRect.contains(word) && word.minY > 5_000)
            #expect(defaults.bool(forKey: MeetingPageController.shown) == false)
            page.turnTranscript(slides: false)
            #expect(!page.isTranscriptShown && defaults.bool(forKey: MeetingPageController.shown) == false)
        }
    }

    @Test("Names and times in the margin can be reached and pressed with VoiceOver")
    func margin() {
        let page = MeetingPageController(meeting("m"), sound: []) { _ in }
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 960, height: 760), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = page
        window.setContentSize(NSSize(width: 960, height: 760))
        window.contentView!.layoutSubtreeIfNeeded()
        var played: [Double] = []
        page.transcript.onPlay = { played.append($0) }
        let buttons = page.transcript.marginButtons()
        #expect(buttons.map { $0.accessibilityLabel() } == ["Jana, rename", "Play from 00:00", "Emre, rename", "Play from 00:06"])
        #expect(buttons.last?.accessibilityPerformPress() == true)
        #expect(played == [6])
    }

    @Test("Two hours: opening, typing and following the sound stay quick")
    func speed() {
        let clock = ContinuousClock(), long = meeting("long", turns: 1200)
        var page: MeetingPageController!
        let open = clock.measure {
            page = MeetingPageController(long, sound: []) { _ in }
            page.view.frame = NSRect(x: 0, y: 0, width: 960, height: 760)
            page.view.layoutSubtreeIfNeeded()
        }
        let view = page.transcript!
        let middle = (view.string as NSString).length / 2
        view.setSelectedRange(NSRange(location: middle, length: 0))
        let type = clock.measure { for _ in 0..<50 { view.insertText("a", replacementRange: view.selectedRange()) } } / 50
        page.flush()
        let read = clock.measure { _ = view.document }
        let play = clock.measure { for step in 0..<200 { view.mark(Double(step) * 0.3) } } / 200
        print("SPEED open \(open) key \(type) read \(read) mark \(play)")
        // Far above what was measured, so a busy test machine does not fail; a wrong algorithm does.
        #expect(open < .seconds(5))
        #expect(type < .milliseconds(60))
        #expect(play < .milliseconds(30))
    }

    @Test("Several meetings are deleted together, one right click elsewhere means only that one") func several() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let entries = (1...3).map { MeetingStore.Entry(id: "\($0)", title: "M\($0)", created: .now, seconds: 60, people: [], folder: root, isUnwritten: false) }
        var gone: [String] = []
        let list = MeetingListController(open: { _ in }, delete: { gone = $0.map(\.id) })
        list.onSummarise = { _, _ in }
        list.show(entries)
        list.selected = "3"
        list.select([0, 1])
        list.show(entries, writing: ["3"])
        #expect(list.meant(1).map(\.id) == ["1", "2"] && list.meant(2).map(\.id) == ["3"] && list.meant(-1).isEmpty)
        let menu = NSMenu()
        list.fill(menu, for: list.meant(2))
        #expect(menu.items.map(\.title) == ["Share Meeting…", "", "Copy Notes", "Copy Transcript", "", "Save as Markdown…", "Save as Text…", "", "Summarise Again…", "", "Delete"])
        list.fill(menu, for: list.meant(0))
        #expect(menu.items.map(\.title) == ["Delete 2 Meetings"])
        menu.performActionForItem(at: 0)
        #expect(gone == ["1", "2"])
    }

    @Test("One that is selected stays so while the list is read again: Delete never means the open one") func selectionStays() throws {
        let entries = (1...3).map { MeetingStore.Entry(id: "\($0)", title: "M\($0)", created: .now, seconds: 60, people: [], folder: URL(filePath: "/tmp"), isUnwritten: false) }
        var gone: [String] = []
        let list = MeetingListController(open: { _ in }, delete: { gone = $0.map(\.id) })
        list.show(entries)
        list.selected = "1"
        list.select([1])
        list.show(entries, writing: ["3"])
        list.keyDown(with: try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: "\u{7f}", charactersIgnoringModifiers: "\u{7f}", isARepeat: false, keyCode: 51)))
        #expect(gone == ["2"])
    }

    @Test("A right click marks its row as round as a selection, and opens nothing") func asked() throws {
        let entries = (1...3).map { MeetingStore.Entry(id: "\($0)", title: "Meeting \($0)", created: .now, seconds: 60, people: [], folder: URL(filePath: "/tmp"), isUnwritten: false) }
        var opened = 0
        let list = MeetingListController(open: { _ in opened += 1 }, delete: { _ in })
        list.show(entries)
        list.selected = "1"
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 260, height: 240), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .aqua)
        window.contentView = list.view
        window.layoutIfNeeded()
        func find(_ view: NSView) -> MeetingTable? { view as? MeetingTable ?? view.subviews.lazy.compactMap(find).first }
        let table = try #require(find(list.view)), row = table.rect(ofRow: 1)
        let event = try #require(NSEvent.mouseEvent(with: .rightMouseDown, location: table.convert(NSPoint(x: row.midX, y: row.midY), to: nil), modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
        list.select([0, 1])
        let menu = try #require(table.menu(for: event))
        list.menuNeedsUpdate(menu)
        #expect(menu.items.map(\.title) == ["Delete 2 Meetings"] && table.asked == 1 && opened == 0)
        if let folder = ProcessInfo.processInfo.environment["CLEMII_PICTURES"], !folder.isEmpty {
            let image = try #require(list.view.bitmapImageRepForCachingDisplay(in: list.view.bounds))
            list.view.cacheDisplay(in: list.view.bounds, to: image)
            try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: folder).appending(path: "asked.png"))
        }
    }
}
