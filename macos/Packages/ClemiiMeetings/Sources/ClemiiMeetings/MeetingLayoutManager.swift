import AppKit

/// Draws what stands beside the text: who speaks, when, and the marks of lists and tasks. None of
/// it is text, so it can be neither selected nor deleted by accident.
///
/// TextKit 1 on purpose: with a two-hour meeting TextKit 2 guesses the height of what it has not
/// laid out, and the page jumps while scrolling (measured 2026-12-27, macOS 27.2).
final class MeetingLayoutManager: NSLayoutManager {
    enum Mark { case name(person: String), time(Double), checkbox, key(Double) }
    struct Look {
        var people: [String: String] = [:], order: [String: Int] = [:], starts: [String: Double] = [:], subtitle = ""
        /// Turns whose person spoke before already: the name stands there once.
        var continued: Set<String> = []
        /// On the page: the words of a note that lead to the moment they were said.
        var keys: [String: String] = [:]
        /// People as they are listed under the title.
        var listed: [String] { people.keys.filter { order[$0] != nil }.sorted { order[$0]! < order[$1]! } }
    }
    let form: MeetingText.Form
    private var gutter: CGFloat { MeetingText(form).gutter }
    init(_ form: MeetingText.Form) { self.form = form; super.init() }
    required init?(coder: NSCoder) { fatalError() }

    @MainActor var look: Look { get { state } set { state = newValue } }
    private nonisolated(unsafe) var state = Look()
    /// What is free beside the column.
    nonisolated(unsafe) var side: CGFloat = 62
    /// The line under the pointer shows its time; the words under it are lit.
    @MainActor var pointed: (paragraph: Int, isOnKey: Bool)? { get { under } set { under = newValue } }
    private nonisolated(unsafe) var under: (paragraph: Int, isOnKey: Bool)?

    nonisolated(unsafe) static let nameAttributes: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: NSColor.labelColor]
    nonisolated(unsafe) static let timeAttributes: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular), .foregroundColor: NSColor.secondaryLabelColor]

    private func tag(at index: Int) -> BlockTag? {
        guard let textStorage, index < textStorage.length else { return nil }
        return textStorage.attribute(.block, at: index, effectiveRange: nil) as? BlockTag
    }

    /// The marks of the paragraph that starts at `index`, in the coordinates of the text container.
    func marks(at index: Int) -> [(mark: Mark, rect: NSRect, text: NSAttributedString?)] {
        guard let tag = tag(at: index) else { return [] }
        let line = lineFragmentRect(forGlyphAt: glyphIndexForCharacter(at: index), effectiveRange: nil)
        // Names, times and boxes stand on the line of the text, whatever their size.
        let base = line.minY + location(forGlyphAt: glyphIndexForCharacter(at: index)).y
        var out: [(Mark, NSRect, NSAttributedString?)] = []
        func add(_ mark: Mark, _ string: String, _ attributes: [NSAttributedString.Key: Any], x: CGFloat, y: CGFloat) {
            let text = NSAttributedString(string: string, attributes: attributes), size = text.size()
            out.append((mark, NSRect(x: x, y: y, width: ceil(size.width) + 2 * Self.pad(mark), height: 22), text))
        }
        switch tag.kind {
        case .turn:
            let top = base - 41
            var x = line.minX + gutter
            if !state.continued.contains(tag.id), let person = tag.person, let name = state.people[person] {
                add(.name(person: person), name.count > 24 ? name.prefix(23) + "…" : name, Self.nameAttributes, x: x, y: top)
                x = out[0].1.maxX
            }
            if let start = state.starts[tag.id] { add(.time(start), MeetingDocument.clock(start), Self.timeAttributes, x: x, y: top) }
        case .title:
            let place = Self.places(state, width: textContainers.first?.size.width ?? 600), bottom = titleBottom(index)
            for (person, rect) in place { out.append((.name(person: person), rect.offsetBy(dx: line.minX, dy: bottom + 38), NSAttributedString(string: state.people[person] ?? "", attributes: Self.nameAttributes))) }
        case .todo: out.append((.checkbox, NSRect(x: line.minX + gutter, y: base - 14.5, width: 18, height: 18), nil))
        default: break
        }
        if form == .page, let start = tag.start {
            // Behind the last word, where the eye is already, and far enough to click at the end of the line.
            let glyphs = paragraphGlyphs(index), last = max(glyphs.location, NSMaxRange(glyphs) - 1), text = NSAttributedString(string: MeetingDocument.clock(start), attributes: Self.timeAttributes)
            let low = lineFragmentRect(forGlyphAt: last, effectiveRange: nil).minY + location(forGlyphAt: last).y
            let end = glyphs.length == 0 ? line.minX + gutter + 4 : boundingRect(forGlyphRange: NSRange(location: last, length: 1), in: textContainers[0]).maxX, width = ceil(text.size().width) + 13
            out.append((.time(start), NSRect(x: min(end + 20, textContainers[0].size.width + side - width - 2), y: low - 16, width: width, height: 22), text))
            for rect in keyRects(index, tag) { out.append((.key(start), rect, nil)) }
        }
        return out
    }

    /// Where the words stand that lead to the moment, one place for each line they are on.
    private func keyRects(_ index: Int, _ tag: BlockTag) -> [NSRect] {
        guard let key = state.keys[tag.id], let string = textStorage?.string as? NSString, let container = textContainers.first else { return [] }
        let place = string.range(of: key, range: string.paragraphRange(for: NSRange(location: index, length: 0)))
        guard place.location != NSNotFound else { return [] }
        let glyphs = glyphRange(forCharacterRange: place, actualCharacterRange: nil)
        var out: [NSRect] = []
        enumerateLineFragments(forGlyphRange: glyphs) { line, _, _, whole, _ in
            var part = NSIntersectionRange(glyphs, whole)
            // Not the space at the end of a line.
            while part.length > 1, string.substring(with: self.characterRange(forGlyphRange: NSRange(location: NSMaxRange(part) - 1, length: 1), actualGlyphRange: nil)) == " " { part.length -= 1 }
            guard part.length > 0 else { return }
            let across = self.boundingRect(forGlyphRange: part, in: container), base = line.minY + self.location(forGlyphAt: part.location).y
            out.append(NSRect(x: across.minX, y: base - 16, width: across.width, height: 21.5))
        }
        return out
    }

    private static func pad(_ mark: Mark) -> CGFloat { if case .name = mark { 5 } else { 0 } }

    /// The people under the title, in as many rows as the page needs.
    static func places(_ look: Look, width: CGFloat) -> [(person: String, rect: NSRect)] {
        var x: CGFloat = 0, y: CGFloat = 0
        return look.listed.map { person in
            let wide = min(width, ceil(((look.people[person] ?? "") as NSString).size(withAttributes: nameAttributes).width) + 18)
            if x > 0, x + wide > width { (x, y) = (0, y + 28) }
            defer { x += wide + 12 }
            return (person, NSRect(x: x, y: y, width: wide, height: 22))
        }
    }

    private func paragraphGlyphs(_ index: Int) -> NSRange {
        let string = (textStorage?.string ?? "") as NSString
        var end = 0
        string.getParagraphStart(nil, end: nil, contentsEnd: &end, for: NSRange(location: index, length: 0))
        return glyphRange(forCharacterRange: NSRange(location: index, length: max(0, end - index)), actualCharacterRange: nil)
    }

    /// Below the title, the date and the people.
    var headEnd: CGFloat { titleBottom(0) + 38 + (Self.places(state, width: textContainers.first?.size.width ?? 600).last?.rect.maxY ?? -4) }

    private func titleBottom(_ index: Int) -> CGFloat {
        let glyphs = paragraphGlyphs(index), last = max(glyphs.location, NSMaxRange(glyphs) - 1)
        return lineFragmentUsedRect(forGlyphAt: last, effectiveRange: nil).minY + location(forGlyphAt: last).y + 8
    }

    override func drawBackground(forGlyphRange glyphsToShow: NSRange, at origin: NSPoint) {
        super.drawBackground(forGlyphRange: glyphsToShow, at: origin)
        guard let textStorage, textStorage.length > 0 else { return }
        let string = textStorage.string as NSString
        let visible = characterRange(forGlyphRange: glyphsToShow, actualGlyphRange: nil)
        for range in sought where NSIntersectionRange(range, visible).length > 0 { drawMark(range, Self.foundColor, at: origin) }
        if let heard, NSIntersectionRange(heard, visible).length > 0 { drawMark(heard, Self.playedColor, at: origin) }
        var at = string.paragraphRange(for: NSRange(location: min(visible.location, string.length - 1), length: 0)).location
        while at < string.length, at <= NSMaxRange(visible) {
            let paragraph = string.paragraphRange(for: NSRange(location: at, length: 0))
            draw(paragraph: paragraph, at: origin)
            at = NSMaxRange(paragraph)
        }
    }

    /// The first turn's name and time stand above the text, where the text view does not let its background be drawn.
    func drawFirst(at origin: NSPoint) {
        guard form == .transcript, let string = textStorage?.string as? NSString, string.length > 0 else { return }
        draw(paragraph: string.paragraphRange(for: NSRange(location: 0, length: 0)), at: origin)
    }

    /// The time of the line under the pointer. It may stand beside the column, where the text view does not let its background be drawn.
    func drawTimes(at origin: NSPoint, in dirty: NSRect) {
        guard form == .page, let under, let textStorage, under.paragraph < textStorage.length else { return }
        for case (.time, let rect, let text) in marks(at: under.paragraph) {
            let x = rect.minX + origin.x, y = rect.minY + origin.y, play = NSBezierPath()
            play.move(to: NSPoint(x: x, y: y + 7))
            play.line(to: NSPoint(x: x + 7.5, y: y + 11.25))
            play.line(to: NSPoint(x: x, y: y + 15.5))
            play.close()
            MeetingColors.accent.setFill()
            play.fill()
            text?.draw(at: NSPoint(x: x + 13, y: y + 3.5))
        }
    }

    private func draw(paragraph: NSRange, at origin: NSPoint) {
        guard let tag = tag(at: paragraph.location) else { return }
        if tag.kind == .turn { drawVoice(paragraph, tag, at: origin) }
        if form == .page, tag.kind != .title { drawNames(paragraph, at: origin) }
        for (mark, rect, text) in marks(at: paragraph.location) {
            let rect = rect.offsetBy(dx: origin.x, dy: origin.y)
            switch mark {
            case .checkbox: Self.drawCheckbox(done: tag.kind == .todo(done: true), in: rect)
            case .name(let person):
                // In the transcript the line beside the turn has the colour already.
                if form == .page {
                    MeetingColors.person(state.order[person] ?? 0).setFill()
                    NSBezierPath(ovalIn: NSRect(x: rect.minX, y: rect.midY - 4, width: 8, height: 8)).fill()
                }
                let left: CGFloat = form == .page ? 14 : 0
                text?.draw(with: NSRect(x: rect.minX + left, y: rect.minY + 3, width: rect.width - left, height: 17), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
            case .key:
                if under?.isOnKey == true, under?.paragraph == paragraph.location {
                    MeetingColors.accent.withAlphaComponent(0.16).setFill()
                    NSBezierPath(roundedRect: rect.insetBy(dx: -3, dy: 0), xRadius: 5, yRadius: 5).fill()
                } else {
                    MeetingColors.accent.withAlphaComponent(0.7).setFill()
                    NSBezierPath(roundedRect: NSRect(x: rect.minX, y: rect.minY + 19, width: rect.width, height: 1.5), xRadius: 0.75, yRadius: 0.75).fill()
                }
            case .time where form == .page: break
            case .time:
                text?.draw(at: NSPoint(x: rect.minX, y: rect.minY + 3.5))
            }
        }
        let glyphs = glyphRange(forCharacterRange: paragraph, actualCharacterRange: nil)
        if tag.kind == .bullet {
            let line = lineFragmentRect(forGlyphAt: glyphs.location, effectiveRange: nil)
            let base = line.minY + location(forGlyphAt: glyphs.location).y + origin.y, left = line.minX + origin.x + gutter
            NSColor.labelColor.setFill()
            NSBezierPath(ovalIn: NSRect(x: left + 6, y: base - 8.5, width: 6, height: 6)).fill()
        }
        if tag.kind == .title {
            (state.subtitle as NSString).draw(at: NSPoint(x: origin.x, y: origin.y + titleBottom(paragraph.location) + 10), withAttributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.secondaryLabelColor])
        }
    }

    /// A line beside a turn in the colour of its person.
    private func drawVoice(_ paragraph: NSRange, _ tag: BlockTag, at origin: NSPoint) {
        let glyphs = paragraphGlyphs(paragraph.location), last = max(glyphs.location, NSMaxRange(glyphs) - 1)
        let top = lineFragmentRect(forGlyphAt: glyphs.location, effectiveRange: nil).minY + location(forGlyphAt: glyphs.location).y - 37
        let bottom = lineFragmentRect(forGlyphAt: last, effectiveRange: nil).minY + location(forGlyphAt: last).y + 4
        (tag.person.flatMap { state.order[$0] }.map(MeetingColors.person) ?? .tertiaryLabelColor).withAlphaComponent(0.75).setFill()
        NSBezierPath(roundedRect: NSRect(x: origin.x, y: origin.y + top, width: 3, height: bottom - top), xRadius: 1.5, yRadius: 1.5).fill()
    }

    /// A name in the notes has the colour of its person, so one sees who does what.
    private func drawNames(_ paragraph: NSRange, at origin: NSPoint) {
        guard let textStorage, let container = textContainers.first else { return }
        let text = (textStorage.string as NSString).substring(with: paragraph)
        for person in state.listed {
            // "Me" is also a word; as a name it stands at the beginning.
            for place in MeetingDocument.places(of: state.people[person] ?? "", in: text) where person != MeetingWriter.me || place.location == 0 {
                let range = NSRange(location: paragraph.location + place.location, length: place.length), glyphs = glyphRange(forCharacterRange: range, actualCharacterRange: nil)
                MeetingColors.person(state.order[person] ?? 0).withAlphaComponent(0.16).setFill()
                enumerateLineFragments(forGlyphRange: glyphs) { line, _, _, whole, _ in
                    let part = NSIntersectionRange(glyphs, whole)
                    guard part.length > 0 else { return }
                    let across = self.boundingRect(forGlyphRange: part, in: container), base = line.minY + self.location(forGlyphAt: part.location).y
                    NSBezierPath(roundedRect: NSRect(x: across.minX + origin.x - 3, y: base + origin.y - 16, width: across.width + 6, height: 21.5), xRadius: 5, yRadius: 5).fill()
                }
            }
        }
    }

    /// The word being heard: a soft mark around its letters. Drawn, not an attribute, so playing
    /// never touches the text or its undo.
    @MainActor var played: NSRange? {
        get { heard }
        set {
            let old = heard
            heard = newValue
            let whole = NSRange(location: 0, length: textStorage?.length ?? 0)
            for range in [old, newValue].compactMap(\.self) {
                // The whole line, because the mark is a little wider than the word.
                let part = NSIntersectionRange(range, whole)
                guard part.length > 0 else { continue }
                var line = NSRange()
                for glyph in [part.location, NSMaxRange(part) - 1].map(glyphIndexForCharacter(at:)) {
                    _ = lineFragmentRect(forGlyphAt: glyph, effectiveRange: &line)
                    invalidateDisplay(forGlyphRange: line)
                }
            }
        }
    }
    private nonisolated(unsafe) var heard: NSRange?
    private static let playedColor = NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? .systemOrange.withAlphaComponent(0.5) : .systemOrange.withAlphaComponent(0.32) }

    /// What was searched for. Drawn as well: the text, its undo and what is copied know nothing of it.
    @MainActor var found: [NSRange] { get { sought } set { sought = newValue } }
    private nonisolated(unsafe) var sought: [NSRange] = []
    private static let foundColor = NSColor(name: nil) { .systemYellow.withAlphaComponent($0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? 0.38 : 0.45) }

    private func drawMark(_ range: NSRange, _ color: NSColor, at origin: NSPoint) {
        guard let container = textContainers.first, let textStorage, NSMaxRange(range) <= textStorage.length, range.length > 0 else { return }
        color.setFill()
        let font = textStorage.attribute(.font, at: range.location, effectiveRange: nil) as? NSFont ?? .systemFont(ofSize: 15)
        let word = glyphRange(forCharacterRange: range, actualCharacterRange: nil)
        // A long word can stand on two lines.
        enumerateLineFragments(forGlyphRange: word) { line, _, _, glyphs, _ in
            let part = NSIntersectionRange(word, glyphs)
            guard part.length > 0 else { return }
            let across = self.boundingRect(forGlyphRange: part, in: container), base = line.minY + self.location(forGlyphAt: part.location).y
            NSBezierPath(roundedRect: NSRect(x: across.minX + origin.x - 2, y: base + origin.y - font.ascender, width: across.width + 4, height: font.ascender - font.descender), xRadius: 4, yRadius: 4).fill()
        }
    }

    /// Where the caret stands: as tall as the letters beside it, not as the line.
    @MainActor func caret(at index: Int, isUpstream: Bool) -> NSRect? {
        guard let textStorage, index < textStorage.length else { return nil }
        let glyph = glyphIndexForCharacter(at: index)
        var line = NSRange(), rect = lineFragmentRect(forGlyphAt: glyph, effectiveRange: &line), at = location(forGlyphAt: glyph)
        // At the end of a line that goes on below, the caret can stand behind its last letter.
        if isUpstream, glyph == line.location, index > 0, !(textStorage.string as NSString).substring(with: NSRange(location: index - 1, length: 1)).contains(where: \.isNewline) {
            rect = lineFragmentRect(forGlyphAt: glyph - 1, effectiveRange: nil)
            at = NSPoint(x: boundingRect(forGlyphRange: NSRange(location: glyph - 1, length: 1), in: textContainers[0]).maxX - rect.minX, y: location(forGlyphAt: glyph - 1).y)
        } else {
            // Also inside a joined pair of letters, and in text that runs from the right.
            let count = getLineFragmentInsertionPoints(forCharacterAt: index, alternatePositions: false, inDisplayOrder: false, positions: nil, characterIndexes: nil)
            var places = [CGFloat](repeating: 0, count: count), letters = [Int](repeating: 0, count: count)
            getLineFragmentInsertionPoints(forCharacterAt: index, alternatePositions: false, inDisplayOrder: false, positions: &places, characterIndexes: &letters)
            if let place = letters.firstIndex(of: index) { at.x = places[place] }
        }
        let font = textStorage.attribute(.font, at: index, effectiveRange: nil) as? NSFont ?? .systemFont(ofSize: 15)
        return NSRect(x: rect.minX + at.x - 1, y: rect.minY + at.y - font.ascender, width: 2, height: font.ascender - font.descender)
    }

    private static func drawCheckbox(done: Bool, in rect: NSRect) {
        guard done else {
            let box = NSBezierPath(roundedRect: rect.insetBy(dx: 1, dy: 1), xRadius: 5, yRadius: 5)
            box.lineWidth = 1.6
            NSColor.secondaryLabelColor.setStroke()
            return box.stroke()
        }
        MeetingColors.accent.setFill()
        NSBezierPath(roundedRect: rect, xRadius: 5.5, yRadius: 5.5).fill()
        let tick = NSBezierPath()
        tick.move(to: NSPoint(x: rect.minX + 4.8, y: rect.minY + 9.4))
        tick.line(to: NSPoint(x: rect.minX + 7.9, y: rect.minY + 12.5))
        tick.line(to: NSPoint(x: rect.minX + 13.3, y: rect.minY + 5.9))
        tick.lineWidth = 2
        tick.lineCapStyle = .round
        tick.lineJoinStyle = .round
        NSColor.white.setStroke()
        tick.stroke()
    }
}
