import AppKit

/// What a paragraph of the page is. Every character of a paragraph carries the same tag.
final class BlockTag: NSObject, @unchecked Sendable {
    enum Kind: Equatable { case title, turn, heading, text, bullet, todo(done: Bool), summary }
    let id: String
    let kind: Kind
    let person: String?
    /// The moment in the recording a note comes from.
    let start: Double?

    init(id: String = MeetingDocument.newID(), kind: Kind, person: String? = nil, start: Double? = nil) {
        self.id = id
        self.kind = kind
        self.person = person
        self.start = start
    }

    func with(id: String? = nil, kind: Kind? = nil) -> BlockTag { BlockTag(id: id ?? self.id, kind: kind ?? self.kind, person: person, start: start) }
    func with(person: String?) -> BlockTag { BlockTag(id: id, kind: kind, person: person, start: start) }

    override func isEqual(_ object: Any?) -> Bool {
        guard let other = object as? BlockTag else { return false }
        return id == other.id && kind == other.kind && person == other.person && start == other.start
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
    /// The page has the title and the notes; the transcript what was said, with a line above each
    /// turn for its name and time.
    enum Form { case page, transcript }
    let form: Form
    /// Under the title, for the date and the people.
    var underTitle: CGFloat = 78

    init(_ form: Form) { self.form = form }

    private var recorded: [String: [MeetingDocument.Word]] = [:]

    /// Where the text begins: beside the line of the voice in the transcript, at the edge of the page.
    var gutter: CGFloat { form == .page ? 0 : 16 }

    /// A paragraph of a derived document: its place in the text and when it was said.
    struct Paragraph { let range: NSRange, tag: BlockTag, start: Double? }
    struct Derived {
        var document: MeetingDocument
        var paragraphs: [Paragraph]
        /// Every word on the page in the order of its time, for the highlight while playing.
        var words: [(range: NSRange, start: Double, end: Double, person: String?)]
    }

    /// How far the words of a point stand from the edge; its mark is centred at 9.
    static let list: CGFloat = 27

    func attributes(_ tag: BlockTag, origin: String? = nil) -> [NSAttributedString.Key: Any] {
        var attributes: [NSAttributedString.Key: Any] = [.block: tag, .foregroundColor: NSColor.labelColor]
        let style = NSMutableParagraphStyle(), size: CGFloat = form == .page ? 15 : 13.5
        style.firstLineHeadIndent = gutter
        style.headIndent = gutter
        var font = NSFont.systemFont(ofSize: size)
        func lines(_ height: CGFloat, before: CGFloat, after: CGFloat) {
            (style.minimumLineHeight, style.maximumLineHeight, style.paragraphSpacingBefore, style.paragraphSpacing) = (height, height, before, after)
        }
        // One size, one line height and one right edge for everything one reads, as in Notion. Points of
        // a list stand closer together than paragraphs, so they hold together.
        if form == .page { lines(23, before: 5, after: 5) } else { style.lineHeightMultiple = 1.2; (style.paragraphSpacingBefore, style.paragraphSpacing) = (4, 4) }
        switch tag.kind {
        case .title:
            font = .systemFont(ofSize: 30, weight: .bold)
            // The date and the people are drawn into the space below.
            lines(0, before: 0, after: underTitle)
        case .heading:
            font = .systemFont(ofSize: size + (form == .page ? 3 : 0), weight: .semibold)
            lines(form == .page ? 24 : 0, before: 28, after: 3)
        case .bullet, .todo:
            (style.firstLineHeadIndent, style.headIndent) = (gutter + Self.list, gutter + Self.list)
            if form == .page { lines(23, before: 3, after: 3) }
            if tag.kind == .todo(done: true) { attributes[.foregroundColor] = NSColor.secondaryLabelColor }
        case .turn: style.paragraphSpacingBefore = 36
        case .text, .summary: break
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
            // A line break inside a block must not start a new one.
            let line = line.replacing(/\r\n|[\n\r\u{2028}\u{2029}]/, with: tag.kind == .turn || tag.kind == .title ? " " : "\u{2028}")
            text.append(NSAttributedString(string: line + "\n", attributes: attributes(tag, origin: origin)))
        }
        if form == .page { add(document.title, BlockTag(id: "title", kind: .title)) }
        for block in form == .page ? (document.notes ?? []).map(MeetingDocument.Block.note) : document.blocks {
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
                case .summary: .summary
                }
                add(note.text, BlockTag(id: note.id, kind: kind, start: note.start))
            }
        }
        // Every block has its own break, the last one too: so an empty one is as good as any other.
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
        var blocks: [MeetingDocument.Block] = []
        for line in lines {
            paragraphs.append(Paragraph(range: line.range, tag: line.tag, start: line.words.first?.start))
            let plain = line.content.replacing("\u{2028}", with: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            switch line.tag.kind {
            case .title: document.title = plain.replacing("\n", with: " ")
            case .turn:
                blocks.append(.turn(.init(id: line.tag.id, person: line.tag.person, words: line.words)))
                var from = line.range.location
                for word in line.words {
                    let found = string.range(of: word.text, options: .literal, range: NSRange(location: from, length: NSMaxRange(line.range) - from))
                    guard found.location != NSNotFound else { continue }
                    words.append((found, word.start, word.end, line.tag.person))
                    from = NSMaxRange(found)
                }
            case .heading: blocks.append(.note(.init(id: line.tag.id, kind: .heading, text: plain, start: line.tag.start)))
            case .text: blocks.append(.note(.init(id: line.tag.id, kind: .text, text: plain, start: line.tag.start)))
            case .bullet: blocks.append(.note(.init(id: line.tag.id, kind: .bullet, text: plain, start: line.tag.start)))
            case .todo(let done): blocks.append(.note(.init(id: line.tag.id, kind: .todo(done: done), text: plain, start: line.tag.start)))
            case .summary: blocks.append(.note(.init(id: line.tag.id, kind: .summary, text: plain, start: line.tag.start)))
            }
        }
        // Each form changes only its own part, so the two can never overwrite each other.
        if form == .transcript { document.blocks = blocks } else {
            let notes = blocks.compactMap { if case .note(let note) = $0 { note } else { nil } }
            document.notes = notes.isEmpty && meta.notes == nil ? nil : notes
        }
        return Derived(document: document, paragraphs: paragraphs, words: words)
    }
}
