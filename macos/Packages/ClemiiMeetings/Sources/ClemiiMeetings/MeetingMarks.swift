import Foundation

/// Moments somebody marked while recording, in seconds. In the text each becomes a heading above
/// what was being said, which can be renamed or deleted like any other.
enum MeetingMarks {
    static let file = "marks.json"

    static func read(_ folder: URL) -> [Double] {
        (try? JSONDecoder().decode([Double].self, from: Data(contentsOf: folder.appending(path: file)))) ?? []
    }

    /// Two marks in the same turn are one heading.
    static func place(_ marks: [Double], in turns: [MeetingDocument.Turn]) -> [MeetingDocument.Block] {
        var at: [Int: Double] = [:]
        for mark in marks.sorted() {
            // People press after they have heard something, so a mark in a pause means what was before it.
            let index = turns.lastIndex { $0.words[0].start <= mark } ?? 0
            if at[index] == nil { at[index] = mark }
        }
        var blocks: [MeetingDocument.Block] = []
        func heading(_ mark: Double) { blocks.append(.note(.init(kind: .heading, text: "Marked at \(MeetingPill.clock(Int(mark)))"))) }
        for (index, turn) in turns.enumerated() {
            if let mark = at[index] { heading(mark) }
            blocks.append(.turn(turn))
        }
        // Nobody said anything that could be understood; the mark itself stays.
        if turns.isEmpty, let mark = at[0] { heading(mark) }
        return blocks
    }
}
