import AppKit

/// Blocks on the clipboard: whole for clemii itself, as Markdown and HTML for everyone else.
enum MeetingClipboard {
    static let type = NSPasteboard.PasteboardType("com.clemii.meeting.blocks")
    struct Content: Codable { var meeting: String, blocks: [MeetingDocument.Block] }

    static func write(_ notes: [MeetingDocument.Note], of meeting: String, to board: NSPasteboard) {
        board.clearContents()
        // Inside one line the words are meant, not the kind of line.
        let isWhole = notes.count > 1
        if isWhole, let data = try? JSONEncoder().encode(Content(meeting: meeting, blocks: notes.map(MeetingDocument.Block.note))) { board.setData(data, forType: type) }
        board.setString(isWhole ? notes.map(line).joined(separator: "\n") : notes.first?.text ?? "", forType: .string)
        if isWhole { board.setString(html(notes), forType: .html) }
    }

    /// What can be pasted as blocks. Moments belong to their recording and stay there.
    static func read(_ board: NSPasteboard, into meeting: String) -> [MeetingDocument.Note] {
        if let data = board.data(forType: type), let content = try? JSONDecoder().decode(Content.self, from: data) {
            return content.blocks.compactMap { block in
                guard case .note(let note) = block else { return nil }
                return .init(kind: note.kind, text: note.text, start: content.meeting == meeting ? note.start : nil)
            }
        }
        return read(board.string(forType: .string) ?? "")
    }

    static func line(_ note: MeetingDocument.Note) -> String {
        let text = note.text.replacing("\n", with: "\n  ")
        return switch note.kind {
        case .heading: "## \(text)"
        case .text: note.text
        case .bullet: "- \(text)"
        case .todo(let done): "- [\(done ? "x" : " ")] \(text)"
        case .summary: "> \(note.text.replacing("\n", with: "\n> "))"
        }
    }

    /// Lines as people and other apps write them. Empty ones only separate.
    static func read(_ text: String) -> [MeetingDocument.Note] {
        text.split(whereSeparator: \.isNewline).compactMap { line in
            let line = String(line).trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty else { return nil }
            func note(_ kind: MeetingDocument.Note.Kind, _ text: Substring) -> MeetingDocument.Note { .init(kind: kind, text: text.replacing(/\*\*(.+?)\*\*/) { String($0.output.1) }.description) }
            if let task = line.wholeMatch(of: /(?:[-*+•]\s+)?\[( |x|X|)\]\s+(.*)/) { return note(.todo(done: task.1.lowercased() == "x"), task.2) }
            if let task = line.wholeMatch(of: /([☐☑✓✔])\s*(.*)/) { return note(.todo(done: task.1 != "☐"), task.2) }
            if let heading = line.wholeMatch(of: /#{1,6}\s+(.*)/) { return note(.heading, heading.1) }
            if let bullet = line.wholeMatch(of: /[-*+•]\s+(.*)/) { return note(.bullet, bullet.1) }
            if let quote = line.wholeMatch(of: />\s+(.*)/) { return note(.summary, quote.1) }
            return note(.text, Substring(line))
        }
    }

    private static func html(_ notes: [MeetingDocument.Note]) -> String {
        var out = "<meta charset=\"utf-8\">", isList = false
        for note in notes {
            let text = note.text.replacing("&", with: "&amp;").replacing("<", with: "&lt;").replacing(">", with: "&gt;").replacing("\n", with: "<br>")
            let item: String? = switch note.kind { case .bullet: text; case .todo(let done): (done ? "☑ " : "☐ ") + text; default: nil }
            if isList != (item != nil) { out += isList ? "</ul>" : "<ul>"; isList.toggle() }
            out += item.map { "<li>\($0)</li>" } ?? (note.kind == .heading ? "<h2>\(text)</h2>" : note.kind == .summary ? "<blockquote>\(text)</blockquote>" : "<p>\(text)</p>")
        }
        return out + (isList ? "</ul>" : "")
    }
}
