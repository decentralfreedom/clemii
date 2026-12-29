import AppKit
import Foundation
import Testing
@testable import ClemiiMeetings

@Suite("A transcript from somewhere else") struct ImportTests {
    private func read(_ text: String) throws -> MeetingDocument { try TranscriptImport.parse(text, title: "File", date: .now) }
    private func told(_ document: MeetingDocument) -> [String] { document.turns.map { "\($0.person.flatMap { document.people[$0] } ?? "-") \(document.hasTimes ? MeetingDocument.clock($0.words[0].start) : "") \($0.text)" } }

    @Test("Every usual way to write one down", arguments: [
        ("Teams", "WEBVTT\n\n1\n00:00:03.000 --> 00:00:05.000\n<v Jana Weber>Shall we start?</v>\n\n2\n00:00:07.500 --> 00:00:09.000\n<v Emre>Yes &amp; now.</v>\n"),
        ("Zoom", "WEBVTT\r\n\r\n1\r\n00:00:03.000 --> 00:00:05.000\r\nJana Weber: Shall we start?\r\n\r\n2\r\n00:00:07.500 --> 00:00:09.000\r\nEmre: Yes & now.\r\n"),
        ("subtitles", "1\n00:00:03,000 --> 00:00:05,000\nJana Weber: Shall we\nstart?\n\n2\n00:00:07,500 --> 00:00:09,000\nEmre: Yes & now.\n"),
        ("Word", "Jana Weber   0:03\nShall we start?\n\nEmre   0:07\nYes & now.\n"),
        ("lines", "[00:03] Jana Weber: Shall we start?\n[00:07] Emre: Yes & now."),
        ("a clock", "[Jana Weber] 14:00:00\nShall we start?\n[Emre] 14:00:04\nYes & now."),
        ("Markdown", "# File\n\n**Jana Weber** 00:03\n\nShall we start?\n\n**Emre** 00:07\n\nYes & now.\n"),
    ]) func timed(_ from: String, _ text: String) throws {
        let first = from == "a clock" ? ("00:00", "00:04") : ("00:03", "00:07")
        #expect(told(try read(text)) == ["Jana Weber \(first.0) Shall we start?", "Emre \(first.1) Yes & now."])
    }

    @Test("The example in both languages") func example() {
        let example = TranscriptImport.example
        #expect(example.hasTimes && example.people.count == 3 && example.turns.count == 15 && MeetingSummary.isWorthwhile(example))
    }

    @Test("Without times it has none, and a colon alone makes nobody") func plain() throws {
        let names = try read("Jana: Shall we start at 10:30?\nEmre: Yes.\nOne thing: the list.\nJana: Good.")
        #expect(!names.hasTimes && told(names) == ["Jana  Shall we start at 10:30?", "Emre  Yes. One thing: the list.", "Jana  Good."])
        let text = try read("We talked about the shop.\nImportant: call the agency.\nThat was all.")
        #expect(text.people.isEmpty && told(text) == ["-  We talked about the shop.", "-  Important: call the agency.", "-  That was all."])
        #expect(!text.markdown.contains("00:00") && !text.timedText.contains("00:00"))
        #expect(try read("We meet at 10:30\nand then we go home.").people.isEmpty)
        #expect(throws: TranscriptImport.Failure.empty) { try read(" \n\n") }
    }

    @Test("What clemii saved comes back the same, and a wall of text becomes paragraphs") func again() throws {
        var document = try read("[00:03] Jana: Shall we start?\n[00:07] Emre: Yes, now.")
        document.notes = [.init(kind: .summary, text: "Short: it starts."), .init(kind: .todo(done: false), text: "Emre: call 10:30")]
        #expect(told(try read(document.markdown)) == told(document))
        #expect(told(try read(document.timedText)) == told(document))
        let wall = try read(String(repeating: "This is one of many sentences. ", count: 200))
        #expect(wall.turns.count > 5 && wall.turns.allSatisfy { $0.text.count < 1_300 })
        let text: String = wall.turns.map(\.text).joined(separator: " ")
        #expect(text.count == 6_199)
    }

    @Test("Files: Word, old encodings, and one that is no transcript") func files() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let said = "Jörg   0:03\nFür später.\nAnna   0:07\nJa.", text = NSAttributedString(string: said)
        let word = folder.appending(path: "Team_Call.docx"), old = folder.appending(path: "alt.txt"), bad = folder.appending(path: "x.json")
        try text.data(from: NSRange(location: 0, length: text.length), documentAttributes: [.documentType: NSAttributedString.DocumentType.officeOpenXML]).write(to: word)
        try said.data(using: .isoLatin1)!.write(to: old)
        try Data("{}".utf8).write(to: bad)
        #expect(try TranscriptImport.read(word).title == "Team Call")
        for file in [word, old] { #expect(told(try TranscriptImport.read(file)) == ["Jörg 00:03 Für später.", "Anna 00:07 Ja."]) }
        #expect(throws: TranscriptImport.Failure.unreadable) { try TranscriptImport.read(bad) }
    }
}
