import Foundation

/// Moments somebody marked while recording, in seconds. In the text each becomes a heading above
/// what was being said, which can be renamed or deleted like any other.
enum MeetingMarks {
    static let file = "marks.json"

    /// Told apart by the id, since the heading can be renamed.
    static func id() -> String { "mark-" + MeetingDocument.newID() }

    /// The moments still marked in the transcript. The first ones had neither id nor time, only their words.
    static func moments(_ document: MeetingDocument) -> [Double] {
        document.blocks.enumerated().compactMap { index, block in
            guard case .note(let note) = block, note.kind == .heading else { return nil }
            if note.id.hasPrefix("mark-"), let start = note.start { return start }
            guard let time = note.text.wholeMatch(of: /Marked at ([\d:]+)/) else { return nil }
            return TranscriptImport.seconds(time.1)
        }
    }

    /// The turns said from ten seconds before a mark to ten seconds after it.
    static func lines(around mark: Double, in turns: [MeetingDocument.Turn]) -> [Int] {
        turns.indices.filter { index in
            guard let first = turns[index].words.first, let last = turns[index].words.last else { return false }
            return last.end >= mark - 10 && first.start <= mark + 10
        }
    }

    /// What was being said at each mark, word for word: whole sentences from ten seconds before it
    /// until the one it fell into. People press after they have heard something.
    static func quotes(_ marks: [Double], in turns: [MeetingDocument.Turn], people: [String: String]) -> [MeetingDocument.Note] {
        var seen: Set<String> = [], out: [MeetingDocument.Note] = []
        for mark in marks.sorted() {
            // The turn it fell into, and one that had only just ended.
            for turn in turns {
                guard let first = turn.words.first, let last = turn.words.last, first.start <= mark + 1, last.end >= mark - 4 else { continue }
                var sentences: [[MeetingDocument.Word]] = [[]]
                for word in turn.words {
                    sentences[sentences.count - 1].append(word)
                    if let end = word.text.last, ".?!…".contains(end) { sentences.append([]) }
                }
                let said = sentences.filter { !$0.isEmpty && $0[0].start <= mark + 1 && $0[$0.count - 1].end >= mark - 10 }.flatMap(\.self)
                guard let start = said.first?.start, seen.insert("\(turn.id) \(start)").inserted else { continue }
                let name = turn.person.flatMap { people[$0] }.map { $0 + ": " } ?? ""
                out.append(.init(kind: .bullet, text: name + said.map(\.text).joined(separator: " "), start: start))
            }
        }
        return out
    }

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
        func heading(_ mark: Double) { blocks.append(.note(.init(id: Self.id(), kind: .heading, text: "Marked at \(MeetingPill.clock(Int(mark)))", start: mark))) }
        for (index, turn) in turns.enumerated() {
            if let mark = at[index] { heading(mark) }
            blocks.append(.turn(turn))
        }
        // Nobody said anything that could be understood; the mark itself stays.
        if turns.isEmpty, let mark = at[0] { heading(mark) }
        return blocks
    }
}
