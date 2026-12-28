import AppKit

/// What a paragraph of the page is. Every character of a paragraph carries the same tag.
final class BlockTag: NSObject, @unchecked Sendable {
    enum Kind: Equatable { case title, turn, heading, text, bullet, todo(done: Bool) }
    let id: String
    let kind: Kind
    let person: String?

    init(id: String = MeetingDocument.newID(), kind: Kind, person: String? = nil) {
        self.id = id
        self.kind = kind
        self.person = person
    }

    func with(id: String? = nil, kind: Kind? = nil) -> BlockTag { BlockTag(id: id ?? self.id, kind: kind ?? self.kind, person: person) }
    func with(person: String?) -> BlockTag { BlockTag(id: id, kind: kind, person: person) }

    override func isEqual(_ object: Any?) -> Bool {
        guard let other = object as? BlockTag else { return false }
        return id == other.id && kind == other.kind && person == other.person
    }
    override var hash: Int { id.hashValue }
}

extension NSAttributedString.Key {
    static let block = NSAttributedString.Key("clemii.meeting.block")
    /// The turn a character was said in. It stays with the character when turns are split or
    /// joined, so the times of the words can always be found again.
    static let origin = NSAttributedString.Key("clemii.meeting.origin")
}

/// Between the document and the text on the page.
///
/// The words as they were recorded are kept beside the text. Times are always worked out from
/// them and the text as it stands, so many corrections are as exact as one, and undo only ever
/// has to restore text.
struct MeetingText {
    private var recorded: [String: [MeetingDocument.Word]] = [:]

    static let gutter: CGFloat = 132

    /// A paragraph of a derived document: its place in the text and when it was said.
    struct Paragraph { let range: NSRange, tag: BlockTag, start: Double? }
    struct Derived {
        var document: MeetingDocument
        var paragraphs: [Paragraph]
        /// Every word on the page in the order of its time, for the highlight while playing.
        var words: [(range: NSRange, start: Double, end: Double, person: String?)]
    }

    static func attributes(_ tag: BlockTag, origin: String? = nil) -> [NSAttributedString.Key: Any] {
        var attributes: [NSAttributedString.Key: Any] = [.block: tag, .foregroundColor: NSColor.labelColor]
        let style = NSMutableParagraphStyle()
        style.firstLineHeadIndent = gutter
        style.headIndent = gutter
        style.lineHeightMultiple = 1.2
        style.paragraphSpacingBefore = 8
        style.paragraphSpacing = 6
        var font = NSFont.systemFont(ofSize: 16)
        switch tag.kind {
        case .title:
            font = .systemFont(ofSize: 32, weight: .bold)
            style.firstLineHeadIndent = 0
            style.headIndent = 0
            style.lineHeightMultiple = 1
            // The line with the date is drawn into this space.
            style.paragraphSpacingBefore = 0
            style.paragraphSpacing = 56
        case .heading:
            font = .systemFont(ofSize: 20, weight: .semibold)
            style.paragraphSpacingBefore = 22
            style.paragraphSpacing = 4
        case .bullet, .todo:
            style.firstLineHeadIndent = gutter + 26
            style.headIndent = gutter + 26
            style.paragraphSpacingBefore = 0
            if tag.kind == .todo(done: true) { attributes[.foregroundColor] = NSColor.secondaryLabelColor }
        case .turn, .text: break
        }
        attributes[.font] = font
        attributes[.paragraphStyle] = style
        if let origin { attributes[.origin] = origin }
        return attributes
    }

    mutating func load(_ document: MeetingDocument) -> NSAttributedString {
        recorded = [:]
        let text = NSMutableAttributedString()
        func add(_ line: String, _ tag: BlockTag, origin: String? = nil) {
            // A line break inside a block would start a new one.
            let line = line.replacing(/[\n\r\u{2028}\u{2029}]+/, with: " ")
            text.append(NSAttributedString(string: line + "\n", attributes: Self.attributes(tag, origin: origin)))
        }
        add(document.title, BlockTag(id: "title", kind: .title))
        for block in document.blocks {
            switch block {
            case .turn(let turn):
                recorded[turn.id] = turn.words
                add(turn.text, BlockTag(id: turn.id, kind: .turn, person: turn.person), origin: turn.id)
            case .note(let note):
                let kind: BlockTag.Kind = switch note.kind {
                case .heading: .heading
                case .text: .text
                case .bullet: .bullet
                case .todo(let done): .todo(done: done)
                }
                add(note.text, BlockTag(id: note.id, kind: kind))
            }
        }
        // The last line has no break of its own.
        text.deleteCharacters(in: NSRange(location: text.length - 1, length: 1))
        return text
    }

    /// The document as the page shows it now.
    func derive(from text: NSAttributedString, meta: MeetingDocument) -> Derived {
        struct Line { var range: NSRange, content: String, tag: BlockTag, origins: [String], words: [MeetingDocument.Word] = [] }
        let string = text.string as NSString
        var lines: [Line] = [], at = 0
        while at < string.length {
            let whole = string.paragraphRange(for: NSRange(location: at, length: 0))
            var end = 0
            string.getParagraphStart(nil, end: nil, contentsEnd: &end, for: whole)
            let content = NSRange(location: whole.location, length: end - whole.location)
            let tag = text.attribute(.block, at: at, effectiveRange: nil) as? BlockTag ?? BlockTag(kind: .text)
            var origins: [String] = []
            if tag.kind == .turn {
                text.enumerateAttribute(.origin, in: whole) { value, _, _ in
                    if let value = value as? String, !origins.contains(value) { origins.append(value) }
                }
            }
            lines.append(Line(range: content, content: string.substring(with: content), tag: tag, origins: origins))
            at = NSMaxRange(whole)
        }

        // Turns that share a recorded turn, because it was split or joined, are timed together.
        let turns = lines.indices.filter { lines[$0].tag.kind == .turn }
        var next = 0, clock = 0.0
        while next < turns.count {
            var group = [turns[next]], origins = lines[turns[next]].origins
            next += 1
            while next < turns.count, lines[turns[next]].origins.contains(where: origins.contains) {
                group.append(turns[next])
                origins += lines[turns[next]].origins.filter { !origins.contains($0) }
                next += 1
            }
            let parts = group.map { lines[$0].content.split(whereSeparator: \.isWhitespace) }
            let before = origins.flatMap { recorded[$0] ?? [] }
            var words = MeetingDocument.retime(before, text: parts.joined().joined(separator: " "))
            // Text nobody said, for example pasted: it gets a moment, never lost.
            if words.isEmpty { words = parts.joined().map { .init(text: String($0), start: clock, end: clock) } }
            clock = max(clock, words.last?.end ?? clock)
            var from = 0
            for (line, part) in zip(group, parts) {
                lines[line].words = Array(words[from..<(from + part.count)])
                from += part.count
            }
        }

        var document = meta, paragraphs: [Paragraph] = [], words: [(range: NSRange, start: Double, end: Double, person: String?)] = []
        document.blocks = []
        for line in lines {
            paragraphs.append(Paragraph(range: line.range, tag: line.tag, start: line.words.first?.start))
            let plain = line.content.trimmingCharacters(in: .whitespaces)
            switch line.tag.kind {
            case .title: document.title = plain
            case .turn:
                document.blocks.append(.turn(.init(id: line.tag.id, person: line.tag.person, words: line.words)))
                var from = line.range.location
                for word in line.words {
                    let found = string.range(of: word.text, options: .literal, range: NSRange(location: from, length: NSMaxRange(line.range) - from))
                    guard found.location != NSNotFound else { continue }
                    words.append((found, word.start, word.end, line.tag.person))
                    from = NSMaxRange(found)
                }
            case .heading: document.blocks.append(.note(.init(id: line.tag.id, kind: .heading, text: plain)))
            case .text: document.blocks.append(.note(.init(id: line.tag.id, kind: .text, text: plain)))
            case .bullet: document.blocks.append(.note(.init(id: line.tag.id, kind: .bullet, text: plain)))
            case .todo(let done): document.blocks.append(.note(.init(id: line.tag.id, kind: .todo(done: done), text: plain)))
            }
        }
        return Derived(document: document, paragraphs: paragraphs, words: words)
    }
}
