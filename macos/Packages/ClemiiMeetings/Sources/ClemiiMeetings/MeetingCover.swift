import AppKit

/// The whole meeting as a picture above its page: how loud it was, in the colour of who spoke. A
/// click or drag goes there.
final class MeetingCover: NSView {
    struct Piece: Equatable { let start: Double, end: Double, person: Int }
    var pieces: [Piece] = [] { didSet { if pieces != oldValue { bars = nil; needsDisplay = true } } }
    var levels: [Float] = [] { didSet { bars = nil; needsDisplay = true } }
    var seconds = 1.0 { didSet { bars = nil; needsDisplay = true } }
    /// The left and right edge of the text below.
    var side: CGFloat = 56 { didSet { if side != oldValue { bars = nil; needsDisplay = true } } }
    var now = 0.0 {
        didSet {
            guard now != oldValue else { return }
            needsDisplay = true
            setAccessibilityValue(MeetingDocument.clock(now))
        }
    }
    var onSeek: ((Double) -> Void)?

    override init(frame: NSRect) {
        super.init(frame: frame)
        clipsToBounds = true
        setAccessibilityElement(true)
        setAccessibilityRole(.slider)
        setAccessibilityLabel("Position")
    }
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }

    private static let step: CGFloat = 8, bar: CGFloat = 3.5
    private var bars: (width: CGFloat, all: [(person: Int?, level: CGFloat)])?

    private func measured() -> [(person: Int?, level: CGFloat)] {
        if let bars, bars.width == bounds.width { return bars.all }
        let count = max(1, Int((bounds.width - 2 * side) / Self.step)), long = seconds / Double(count)
        let who = Self.spots(pieces, seconds: seconds, count: count)
        let all = who.enumerated().map { index, person -> (person: Int?, level: CGFloat) in
            // Without its sound a meeting still shows who spoke when.
            let level = levels.isEmpty ? (person == nil ? 0 : 0.5) : MeetingLevels.mean(levels, from: Double(index) * long, to: Double(index + 1) * long)
            return (person, CGFloat(person == nil ? 0 : level))
        }
        // The loudest stretch uses the whole height.
        let top = max(0.2, all.map(\.level).max() ?? 1), full = all.map { (person: $0.person, level: $0.level / top) }
        bars = (bounds.width, levels.isEmpty ? all : full)
        return bars!.all
    }

    override func draw(_ dirty: NSRect) {
        MeetingColors.deep.setFill()
        bounds.fill()
        let all = measured(), room = bounds.height - 64, middle = bounds.midY - 6
        let left = side + (bounds.width - 2 * side - CGFloat(all.count) * Self.step + Self.step - Self.bar) / 2
        for (index, bar) in all.enumerated() {
            let height = 5 + (room - 5) * bar.level * bar.level
            let rect = NSRect(x: left + CGFloat(index) * Self.step, y: middle - height / 2, width: Self.bar, height: height)
            // What was heard is full; before anything is, all of it.
            let isHeard = now <= 0 || Double(index) / Double(all.count) * seconds <= now
            let color = bar.person.map(MeetingColors.person) ?? .white.withAlphaComponent(0.3)
            color.withAlphaComponent(color.alphaComponent * (isHeard ? 0.95 : 0.4)).setFill()
            NSBezierPath(roundedRect: rect, xRadius: Self.bar / 2, yRadius: Self.bar / 2).fill()
        }
    }

    /// Hours fit into a few hundred points, so each spot shows who spoke most there. Silence is nobody.
    static func spots(_ pieces: [Piece], seconds: Double, count: Int) -> [Int?] {
        guard count > 0, seconds > 0 else { return [] }
        let long = seconds / Double(count)
        var spoken = [[Int: Double]](repeating: [:], count: count)
        for piece in pieces where piece.end >= piece.start {
            let first = min(max(Int(piece.start / long), 0), count - 1), last = min(max(Int(piece.end / long), first), count - 1)
            for index in first...last {
                spoken[index][piece.person, default: 0] += max(0.001, min(piece.end, Double(index + 1) * long) - max(piece.start, Double(index) * long))
            }
        }
        return spoken.map { people in
            guard let most = people.max(by: { ($0.value, -$0.key) < ($1.value, -$1.key) }), most.value > long * 0.15 || people.values.reduce(0, +) > long * 0.3 else { return nil }
            return most.key
        }
    }

    private func seek(_ event: NSEvent) {
        onSeek?(Double((convert(event.locationInWindow, from: nil).x - side) / max(1, bounds.width - 2 * side)) * seconds)
    }
    override func mouseDown(with event: NSEvent) { seek(event) }
    override func mouseDragged(with event: NSEvent) { seek(event) }
    override func accessibilityPerformIncrement() -> Bool { onSeek?(now + 10); return true }
    override func accessibilityPerformDecrement() -> Bool { onSeek?(now - 10); return true }
}

/// Play, standing on the lower edge of the picture.
final class PlayPill: NSButton {
    init(target: AnyObject, action: Selector) {
        super.init(frame: .zero)
        (self.target, self.action) = (target, action)
        isBordered = false
        wantsLayer = true
        imagePosition = .imageLeading
        imageHugsTitle = true
        font = .monospacedDigitSystemFont(ofSize: 14, weight: .semibold)
        symbolConfiguration = .init(pointSize: 12, weight: .semibold)
        contentTintColor = .labelColor
        shadow = NSShadow()
        layer?.shadowOpacity = 0.22
        layer?.shadowRadius = 8
        layer?.shadowOffset = CGSize(width: 0, height: -3)
        layer?.masksToBounds = false
    }
    required init?(coder: NSCoder) { fatalError() }
    override var wantsUpdateLayer: Bool { false }
    override var intrinsicContentSize: NSSize { NSSize(width: super.intrinsicContentSize.width + 34, height: 40) }
    override func draw(_ dirty: NSRect) {
        MeetingColors.raised.setFill()
        NSBezierPath(roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2).fill()
        super.draw(dirty)
    }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
}
