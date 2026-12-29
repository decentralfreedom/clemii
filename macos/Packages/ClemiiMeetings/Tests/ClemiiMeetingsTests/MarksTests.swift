import Testing
@testable import ClemiiMeetings

@Suite("Marked moments")
struct MarksTests {
    private func turn(_ start: Double) -> MeetingDocument.Turn { .init(id: "\(start)", words: [.init(text: "word", start: start, end: start + 2)]) }

    @Test("A mark stands above what was being said, once per turn")
    func places() {
        let blocks = MeetingMarks.place([13, 11, 0.5, 6], in: [turn(1), turn(5), turn(10)])
        let shape = blocks.map { if case .note(let note) = $0 { note.text } else { "turn" } }
        #expect(shape == ["Marked at 00:00", "turn", "Marked at 00:06", "turn", "Marked at 00:11", "turn"])
        #expect(MeetingMarks.place([], in: [turn(1)]) == [.turn(turn(1))])
        #expect(MeetingMarks.place([3_700], in: []).count == 1)
    }

    @Test("The summary looks at what was said ten seconds around a mark, also at marks of older meetings")
    func summary() async throws {
        let said: [MeetingDocument.Turn] = (0..<8).map { (turn: Int) in
            let words: [MeetingDocument.Word] = (0..<8).map { (word: Int) in
                let start = Double(turn * 10 + word)
                return MeetingDocument.Word(text: "said\(turn)", start: start, end: start + 0.5)
            }
            return MeetingDocument.Turn(id: "t\(turn)", person: "a", words: words)
        }
        #expect(MeetingMarks.lines(around: 45, in: said) == [3, 4, 5])
        var document = MeetingDocument(title: "", created: "", seconds: 80, people: ["a": "Jana"], blocks: MeetingMarks.place([45], in: said))
        #expect(MeetingMarks.moments(document) == [45])
        document.blocks.insert(.note(.init(kind: .heading, text: "Marked at 00:21")), at: 0)
        #expect(MeetingMarks.moments(document) == [21, 45])
        let (notes, _) = try await MeetingSummary.write(document) { instructions, text, schema in
            if schema.contains("todos") { return #"{"todos":[],"decisions":[]}"# }
            #expect(instructions.contains("as important: 1, 2, 3, 4, 5.") && text.contains("[4] Jana: said4"))
            return #"{"title":"T","summary":"S","topics":[]}"#
        }
        func quote(_ number: Int) -> String { "Jana: " + Array(repeating: "said\(number)", count: 8).joined(separator: " ") }
        let expected: [String] = ["S.", "Marked by you", quote(1), quote(2), quote(4)]
        #expect(notes.map(\.text) == expected)
        #expect(notes.map(\.start) == [nil, nil, 10, 20, 40])
    }

    @Test("A mark in a long speech shows the sentences around it, not the whole speech")
    func sentences() {
        let words: [MeetingDocument.Word] = (0..<60).map { (number: Int) in
            let end = number % 5 == 4 ? "." : "", start = Double(number)
            return MeetingDocument.Word(text: "w\(number)\(end)", start: start, end: start + 0.5)
        }
        let quote = MeetingMarks.quotes([31, 32], in: [.init(id: "t", person: "a", words: words)], people: ["a": "Jana"])
        let sentences = words[20..<35].map(\.text).joined(separator: " ")
        #expect(quote.map(\.text) == ["Jana: \(sentences)"])
    }
}
