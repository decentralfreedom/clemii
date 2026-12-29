import Foundation

/// The document as the files people save. Everything comes from what is on the page, corrections
/// and notes included.
extension MeetingDocument {
    /// 83.5 seconds as 01:23, or 1:01:23 past an hour.
    public static func clock(_ seconds: Double) -> String {
        let whole = max(0, Int(seconds))
        let hours = whole / 3600, rest = String(format: "%02d:%02d", whole % 3600 / 60, whole % 60)
        return hours > 0 ? "\(hours):\(rest)" : rest
    }

    private func lines(turn: (Turn, String?, Bool) -> String, note: (Note) -> String) -> String {
        var last: String?, out = "", list = false
        // The page first, then a line, then what was said.
        let page = (notes ?? []).filter { !$0.text.allSatisfy(\.isWhitespace) }
        let all = page.map(Block.note) + (page.isEmpty || blocks.isEmpty ? [] : [.note(.init(id: "", kind: .text, text: Self.divider))]) + blocks
        for block in all {
            var item = false
            let text: String
            switch block {
            case .turn(let said):
                text = turn(said, said.person.flatMap { people[$0] }, said.person != last)
                last = said.person
            case .note(let written):
                if case .bullet = written.kind { item = true }
                if case .todo = written.kind { item = true }
                text = written.id.isEmpty && written.text == Self.divider ? written.text : note(written)
            }
            if text.allSatisfy(\.isWhitespace) { continue }
            out += (out.isEmpty ? "" : item && list ? "\n" : "\n\n") + text
            list = item
        }
        return out + "\n"
    }

    private static let divider = "---"

    private static func plain(_ note: Note) -> String {
        switch note.kind {
        case .bullet: "- \(note.text)"
        case .todo(let done): "[\(done ? "x" : " ")] \(note.text)"
        case .heading, .text, .summary: note.text
        }
    }

    /// The text to paste somewhere: a name where the person changes, no times.
    public var plainText: String {
        lines(turn: { turn, name, changed in (changed ? name.map { "\($0): " } ?? "" : "") + turn.text }, note: Self.plain)
    }

    /// Every turn with its time and, where known, its person: [00:12] Jana: ...
    public var timedText: String {
        lines(turn: { turn, name, _ in
            guard let start = turn.words.first?.start else { return "" }
            return "\(hasTimes ? "[\(Self.clock(start))] " : "")\(name.map { "\($0): " } ?? "")\(turn.text)"
        }, note: Self.plain)
    }

    /// Characters that would start formatting in Markdown.
    private static func escape(_ text: String) -> String {
        text.replacing(/[\\`*_\[\]<>]/) { "\\\($0.output)" }
            .replacing(/^(\s*)(#{1,6}\s|[-+]\s|>)/) { "\($0.output.1)\\\($0.output.2)" }
            .replacing(/^(\s*\d+)([.)]\s)/) { "\($0.output.1)\\\($0.output.2)" }
    }

    /// For Notion, Obsidian, a repository: title, names, times, notes and tasks.
    public var markdown: String {
        "# \(Self.escape(title))\n\n" + lines(turn: { turn, name, changed in
            guard let start = turn.words.first?.start else { return "" }
            let time = hasTimes ? Self.clock(start) : ""
            return (name.map { changed ? "**\(Self.escape($0))**\(hasTimes ? " \(time)" : "")\n\n" : "" } ?? (hasTimes ? "\(time)\n\n" : "")) + Self.escape(turn.text)
        }, note: { note in
            let text = Self.escape(note.text)
            switch note.kind {
            case .heading: return "## \(text.replacing("\n", with: " "))"
            case .text: return text.replacing("\n", with: "  \n")
            case .summary: return "> \(text.replacing("\n", with: "\n> "))"
            case .bullet: return "- \(text.replacing("\n", with: "  \n  "))"
            case .todo(let done): return "- [\(done ? "x" : " ")] \(text.replacing("\n", with: "  \n  "))"
            }
        })
    }
}
