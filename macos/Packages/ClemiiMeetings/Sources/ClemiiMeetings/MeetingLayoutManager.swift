import AppKit

/// Draws what stands beside the text: who speaks, when, and the marks of lists and tasks. None of
/// it is text, so it can be neither selected nor deleted by accident.
///
/// TextKit 1 on purpose: with a two-hour meeting TextKit 2 guesses the height of what it has not
/// laid out, and the page jumps while scrolling (measured 2026-12-27, macOS 27.2).
final class MeetingLayoutManager: NSLayoutManager {
    enum Mark { case name(person: String), time(Double), checkbox }
    struct Look {
        var people: [String: String] = [:], order: [String: Int] = [:], starts: [String: Double] = [:], ends: [String: Double] = [:], subtitle = ""
        /// How loud it was, ten times a second, from 0 to 1.
        var levels: [Float] = []
        /// People as they are listed under the title.
        var listed: [String] { people.keys.filter { order[$0] != nil }.sorted { order[$0]! < order[$1]! } }
    }
    let form: MeetingText.Form
    private var gutter: CGFloat { MeetingText(form).gutter }
    init(_ form: MeetingText.Form) { self.form = form; super.init() }
    required init?(coder: NSCoder) { fatalError() }

    @MainActor var look: Look { get { state } set { state = newValue } }
    private nonisolated(unsafe) var state = Look()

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
            let top = base - 45
            var x = line.minX + gutter
            if let person = tag.person, let name = state.people[person] {
                add(.name(person: person), name.count > 24 ? name.prefix(23) + "…" : name, Self.nameAttributes, x: x, y: top)
                x = out[0].1.maxX + 4
            }
            if let start = state.starts[tag.id] { add(.time(start), MeetingDocument.clock(start), Self.timeAttributes, x: x, y: top) }
        case .title:
            let place = Self.places(state, width: textContainers.first?.size.width ?? 600), bottom = titleBottom(index)
            for (person, rect) in place { out.append((.name(person: person), rect.offsetBy(dx: line.minX, dy: bottom + 38), NSAttributedString(string: state.people[person] ?? "", attributes: Self.nameAttributes))) }
        case .todo: out.append((.checkbox, NSRect(x: line.minX + gutter, y: base - 14.5, width: 18, height: 18), nil))
        default: break
        }
        if form == .page, let start = tag.start {
            let range = paragraphGlyphs(index), last = max(range.location, NSMaxRange(range) - 1)
            let used = lineFragmentUsedRect(forGlyphAt: last, effectiveRange: nil), whole = lineFragmentRect(forGlyphAt: last, effectiveRange: nil)
            add(.time(start), MeetingDocument.clock(start), Self.timeAttributes, x: used.maxX + 6, y: whole.minY + location(forGlyphAt: last).y - 16)
        }
        return out
    }

    private static func pad(_ mark: Mark) -> CGFloat { if case .name = mark { 0.5 * (18 + 8) } else { 7 } }

    /// The people under the title, in as many rows as the page needs.
    static func places(_ look: Look, width: CGFloat) -> [(person: String, rect: NSRect)] {
        var x: CGFloat = 0, y: CGFloat = 0
        return look.listed.map { person in
            let wide = min(width, ceil(((look.people[person] ?? "") as NSString).size(withAttributes: nameAttributes).width) + 26)
            if x > 0, x + wide > width { (x, y) = (0, y + 28) }
            defer { x += wide + 8 }
            return (person, NSRect(x: x, y: y, width: wide, height: 22))
        }
    }

    private func paragraphGlyphs(_ index: Int) -> NSRange {
        let string = (textStorage?.string ?? "") as NSString
        var end = 0
        string.getParagraphStart(nil, end: nil, contentsEnd: &end, for: NSRange(location: index, length: 0))
        return glyphRange(forCharacterRange: NSRange(location: index, length: max(0, end - index)), actualCharacterRange: nil)
    }

    private func titleBottom(_ index: Int) -> CGFloat {
        let glyphs = paragraphGlyphs(index), last = max(glyphs.location, NSMaxRange(glyphs) - 1)
        return lineFragmentUsedRect(forGlyphAt: last, effectiveRange: nil).minY + location(forGlyphAt: last).y + 8
    }

    override func drawBackground(forGlyphRange glyphsToShow: NSRange, at origin: NSPoint) {
        super.drawBackground(forGlyphRange: glyphsToShow, at: origin)
        guard let textStorage, textStorage.length > 0 else { return }
        let string = textStorage.string as NSString
        let visible = characterRange(forGlyphRange: glyphsToShow, actualGlyphRange: nil)
        if let heard, NSIntersectionRange(heard, visible).length > 0 { drawPlayed(at: origin) }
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

    private func draw(paragraph: NSRange, at origin: NSPoint) {
        guard let tag = tag(at: paragraph.location) else { return }
        if tag.kind == .summary { drawGround(paragraph, at: origin) }
        if tag.kind == .turn { drawVoice(paragraph, tag, at: origin) }
        if form == .page, tag.kind != .title { drawNames(paragraph, at: origin) }
        for (mark, rect, text) in marks(at: paragraph.location) {
            let rect = rect.offsetBy(dx: origin.x, dy: origin.y)
            switch mark {
            case .checkbox: Self.drawCheckbox(done: tag.kind == .todo(done: true), in: rect)
            case .name(let person):
                let color = MeetingColors.person(state.order[person] ?? 0)
                color.withAlphaComponent(0.2).setFill()
                NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6).fill()
                color.setFill()
                NSBezierPath(ovalIn: NSRect(x: rect.minX + 7, y: rect.midY - 4, width: 8, height: 8)).fill()
                text?.draw(with: NSRect(x: rect.minX + 20, y: rect.minY + 3, width: rect.width - 24, height: 17), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
            case .time:
                if form == .page {
                    NSColor.labelColor.withAlphaComponent(0.06).setFill()
                    NSBezierPath(roundedRect: rect, xRadius: 6, yRadius: 6).fill()
                }
                text?.draw(at: NSPoint(x: rect.minX + 7, y: rect.minY + 3.5))
            }
        }
        let glyphs = glyphRange(forCharacterRange: paragraph, actualCharacterRange: nil)
        if tag.kind == .bullet {
            let line = lineFragmentRect(forGlyphAt: glyphs.location, effectiveRange: nil)
            let base = line.minY + location(forGlyphAt: glyphs.location).y + origin.y, left = line.minX + origin.x + gutter
            NSColor.labelColor.setFill()
            NSBezierPath(ovalIn: NSRect(x: left + 7, y: base - 8.5, width: 6, height: 6)).fill()
        }
        if tag.kind == .title {
            (state.subtitle as NSString).draw(at: NSPoint(x: origin.x, y: origin.y + titleBottom(paragraph.location) + 10), withAttributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.secondaryLabelColor])
        }
    }

    /// The sum of the meeting stands on a ground of its own.
    private func drawGround(_ paragraph: NSRange, at origin: NSPoint) {
        guard let container = textContainers.first else { return }
        let glyphs = paragraphGlyphs(paragraph.location), last = max(glyphs.location, NSMaxRange(glyphs) - 1)
        let first = lineFragmentRect(forGlyphAt: glyphs.location, effectiveRange: nil).minY + location(forGlyphAt: glyphs.location).y
        let end = lineFragmentRect(forGlyphAt: last, effectiveRange: nil).minY + location(forGlyphAt: last).y
        MeetingColors.ground.setFill()
        NSBezierPath(roundedRect: NSRect(x: origin.x, y: origin.y + first - 34, width: container.size.width, height: end - first + 54), xRadius: 14, yRadius: 14).fill()
    }

    /// The voice beside a turn: how loud it was from its first to its last word.
    private func drawVoice(_ paragraph: NSRange, _ tag: BlockTag, at origin: NSPoint) {
        guard let start = state.starts[tag.id], let end = state.ends[tag.id], !state.levels.isEmpty else { return }
        let glyphs = paragraphGlyphs(paragraph.location), last = max(glyphs.location, NSMaxRange(glyphs) - 1)
        let top = lineFragmentRect(forGlyphAt: glyphs.location, effectiveRange: nil).minY + location(forGlyphAt: glyphs.location).y - 43
        let bottom = lineFragmentRect(forGlyphAt: last, effectiveRange: nil).minY + location(forGlyphAt: last).y + 4, count = Int((bottom - top) / 6)
        MeetingColors.person(tag.person.flatMap { state.order[$0] } ?? 0).withAlphaComponent(0.5).setFill()
        for index in 0..<max(1, count) {
            let level = MeetingLevels.peak(state.levels, from: start + (end - start) * Double(index) / Double(max(1, count)), to: start + (end - start) * Double(index + 1) / Double(max(1, count)))
            let width = 6 + 30 * CGFloat(level)
            NSBezierPath(roundedRect: NSRect(x: origin.x + 22 - width / 2, y: origin.y + top + CGFloat(index) * 6, width: width, height: 3), xRadius: 1.5, yRadius: 1.5).fill()
        }
    }

    /// A name in the notes has the colour of its person, so one sees who does what.
    private func drawNames(_ paragraph: NSRange, at origin: NSPoint) {
        guard let textStorage, let container = textContainers.first else { return }
        let text = (textStorage.string as NSString).substring(with: paragraph)
        for person in state.listed {
            // "Me" is also a word; as a name it stands at the beginning.
            for place in MeetingDocument.places(of: state.people[person] ?? "", in: text) where person != MeetingWriter.me || place.location == 0 {
                let range = NSRange(location: paragraph.location + place.location, length: place.length), glyphs = glyphRange(forCharacterRange: range, actualCharacterRange: nil)
                MeetingColors.person(state.order[person] ?? 0).withAlphaComponent(0.2).setFill()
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

    private func drawPlayed(at origin: NSPoint) {
        guard let heard, let container = textContainers.first, NSMaxRange(heard) <= textStorage?.length ?? 0 else { return }
        Self.playedColor.setFill()
        let word = glyphRange(forCharacterRange: heard, actualCharacterRange: nil)
        // A long word can stand on two lines.
        enumerateLineFragments(forGlyphRange: word) { line, _, _, glyphs, _ in
            let part = NSIntersectionRange(word, glyphs)
            guard part.length > 0 else { return }
            let across = self.boundingRect(forGlyphRange: part, in: container), base = line.minY + self.location(forGlyphAt: part.location).y
            NSBezierPath(roundedRect: NSRect(x: across.minX + origin.x - 2, y: base + origin.y - 14, width: across.width + 4, height: 18.5), xRadius: 4, yRadius: 4).fill()
        }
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
