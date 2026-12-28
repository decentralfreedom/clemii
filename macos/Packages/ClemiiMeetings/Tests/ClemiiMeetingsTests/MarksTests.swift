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
}
