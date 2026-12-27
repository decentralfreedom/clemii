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
        let pieces: [VoiceStrip.Piece] = [.init(start: 0, end: 10, person: 0), .init(start: 4, end: 4.2, person: 1), .init(start: 20, end: 30, person: 1)]
        let columns = VoiceStrip.columns(pieces, seconds: 30, width: 90)
        #expect(columns.map(\.person) == [0, 1])
        #expect(columns[0].left == 0 && columns[0].right <= 32)
        #expect(columns[1].left >= 59)
        #expect(VoiceStrip.columns(pieces, seconds: 0, width: 90).isEmpty)
        #expect(VoiceStrip.columns(pieces, seconds: 30, width: 0).isEmpty)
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

    @Test("Names and times in the margin can be reached and pressed with VoiceOver")
    func margin() {
        let page = MeetingPageController(meeting("m"), sound: []) { _ in }
        page.view.frame = NSRect(x: 0, y: 0, width: 960, height: 760)
        page.view.layoutSubtreeIfNeeded()
        var played: [Double] = []
        page.page.onPlay = { played.append($0) }
        let buttons = page.page.marginButtons()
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
        let view = page.page!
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
}
