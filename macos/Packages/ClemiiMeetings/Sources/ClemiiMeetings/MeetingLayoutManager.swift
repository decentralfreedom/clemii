import AppKit

/// Draws what stands beside the text: who speaks, when, and the marks of lists and tasks. None of
/// it is text, so it can be neither selected nor deleted by accident.
///
/// TextKit 1 on purpose: with a two-hour meeting TextKit 2 guesses the height of what it has not
/// laid out, and the page jumps while scrolling (measured 2026-12-27, macOS 27.2).
final class MeetingLayoutManager: NSLayoutManager {
    enum Mark { case name(person: String), time(Double), checkbox }
    struct Look { var people: [String: String] = [:], starts: [String: Double] = [:], subtitle = "" }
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
        switch tag.kind {
        case .turn:
            var out: [(Mark, NSRect, NSAttributedString?)] = []
            func add(_ mark: Mark, _ text: NSAttributedString, x: CGFloat) {
                let size = text.size(), font = text.attribute(.font, at: 0, effectiveRange: nil) as! NSFont
                out.append((mark, NSRect(x: x, y: base - font.ascender, width: ceil(size.width), height: ceil(size.height)), text))
            }
            if let person = tag.person, let name = state.people[person], self.person(before: index) != person {
                let style = NSMutableParagraphStyle()
                style.lineBreakMode = .byTruncatingTail
                let text = NSAttributedString(string: name, attributes: Self.nameAttributes.merging([.paragraphStyle: style]) { $1 })
                add(.name(person: person), text, x: line.minX)
                out[0].1.size.width = min(out[0].1.width, MeetingText.gutter - 62)
            }
            if let start = state.starts[tag.id] {
                let text = NSAttributedString(string: MeetingDocument.clock(start), attributes: Self.timeAttributes)
                add(.time(start), text, x: line.minX + MeetingText.gutter - 16 - text.size().width)
            }
            return out
        case .todo:
            return [(.checkbox, NSRect(x: line.minX + MeetingText.gutter, y: base - 13.5, width: 16, height: 16), nil)]
        default: return []
        }
    }

    /// Who spoke before this paragraph; notes in between do not change that.
    private func person(before index: Int) -> String? {
        guard let textStorage else { return nil }
        let string = textStorage.string as NSString
        var at = index
        while at > 0 {
            at = string.paragraphRange(for: NSRange(location: at - 1, length: 0)).location
            guard let tag = tag(at: at) else { return nil }
            if tag.kind == .turn { return tag.person }
            // A name after a note is a help, not a repetition.
            return nil
        }
        return nil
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

    private func draw(paragraph: NSRange, at origin: NSPoint) {
        guard let tag = tag(at: paragraph.location) else { return }
        for (mark, rect, text) in marks(at: paragraph.location) {
            let rect = rect.offsetBy(dx: origin.x, dy: origin.y)
            if let text { text.draw(with: rect, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine]) }
            else if case .checkbox = mark { Self.drawCheckbox(done: tag.kind == .todo(done: true), in: rect) }
        }
        let glyphs = glyphRange(forCharacterRange: paragraph, actualCharacterRange: nil)
        if tag.kind == .bullet {
            let line = lineFragmentRect(forGlyphAt: glyphs.location, effectiveRange: nil)
            let base = line.minY + location(forGlyphAt: glyphs.location).y + origin.y, left = line.minX + origin.x + MeetingText.gutter
            NSColor.secondaryLabelColor.setFill()
            NSBezierPath(ovalIn: NSRect(x: left + 6, y: base - 8, width: 5, height: 5)).fill()
        }
        if tag.kind == .title {
            let used = lineFragmentUsedRect(forGlyphAt: max(glyphs.location, NSMaxRange(glyphs) - 1), effectiveRange: nil)
            (state.subtitle as NSString).draw(at: NSPoint(x: origin.x, y: origin.y + used.maxY + 8), withAttributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.secondaryLabelColor])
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
            NSBezierPath(roundedRect: NSRect(x: across.minX + origin.x - 2, y: base + origin.y - 15.5, width: across.width + 4, height: 20.5), xRadius: 4, yRadius: 4).fill()
        }
    }

    private static func drawCheckbox(done: Bool, in rect: NSRect) {
        let box = NSBezierPath(roundedRect: rect.insetBy(dx: 0.75, dy: 0.75), xRadius: 4, yRadius: 4)
        box.lineWidth = 1.5
        guard done else { NSColor.tertiaryLabelColor.setStroke(); box.stroke(); return }
        NSColor.labelColor.setFill()
        NSBezierPath(roundedRect: rect, xRadius: 4.5, yRadius: 4.5).fill()
        let tick = NSBezierPath()
        tick.move(to: NSPoint(x: rect.minX + 4.2, y: rect.minY + 8.3))
        tick.line(to: NSPoint(x: rect.minX + 7, y: rect.minY + 11.1))
        tick.line(to: NSPoint(x: rect.minX + 11.9, y: rect.minY + 5.2))
        tick.lineWidth = 1.8
        tick.lineCapStyle = .round
        tick.lineJoinStyle = .round
        NSColor.textBackgroundColor.setStroke()
        tick.stroke()
    }
}
