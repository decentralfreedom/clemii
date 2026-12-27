import AppKit

/// The whole meeting in one line: who spoke when, and a needle that marks now.
final class VoiceStrip: NSView {
    struct Piece: Equatable { let start: Double, end: Double, person: Int }
    var pieces: [Piece] = [] { didSet { if pieces != oldValue { drawn = nil; needsDisplay = true } } }
    var seconds = 1.0 { didSet { drawn = nil; needsDisplay = true } }
    var now = 0.0 {
        didSet {
            guard now != oldValue else { return }
            for time in [oldValue, now] { setNeedsDisplay(NSRect(x: x(time) - 7, y: 0, width: 14, height: bounds.height)) }
            setAccessibilityValue(MeetingDocument.clock(now))
        }
    }
    var onSeek: ((Double) -> Void)?

    /// Quiet, told apart in light and dark and by people who see colours differently; orange stays for "now".
    static let colors: [NSColor] = [.systemIndigo, .systemTeal, .systemPink, .systemGreen, .systemPurple, .systemBrown, .systemBlue, .systemGray]

    override init(frame: NSRect) {
        super.init(frame: frame)
        setAccessibilityElement(true)
        setAccessibilityRole(.slider)
        setAccessibilityLabel("Position")
    }
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override var intrinsicContentSize: NSSize { NSSize(width: NSView.noIntrinsicMetric, height: 32) }
    private func x(_ time: Double) -> CGFloat { 6 + (bounds.width - 12) * CGFloat(min(max(time / max(seconds, 0.1), 0), 1)) }

    override func draw(_ dirty: NSRect) {
        let middle = bounds.midY
        NSColor.quaternaryLabelColor.setFill()
        NSBezierPath(roundedRect: NSRect(x: 6, y: middle - 1, width: bounds.width - 12, height: 2), xRadius: 1, yRadius: 1).fill()
        for piece in columns() {
            let rect = NSRect(x: piece.left, y: middle - 6, width: piece.right - piece.left, height: 12)
            guard rect.intersects(dirty) else { continue }
            let color = Self.colors[piece.person % Self.colors.count], radius = min(2.5, rect.width / 2)
            color.withAlphaComponent(0.45).setFill()
            NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
            // What was heard is full; the piece at the needle is so only up to it.
            guard piece.left < x(now) else { continue }
            NSGraphicsContext.saveGraphicsState()
            NSRect(x: 0, y: 0, width: x(now), height: bounds.height).clip()
            color.setFill()
            NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
            NSGraphicsContext.restoreGraphicsState()
        }
        let needle = x(now)
        NSColor.systemOrange.setFill()
        NSBezierPath(roundedRect: NSRect(x: needle - 1, y: 5, width: 2, height: bounds.height - 6), xRadius: 1, yRadius: 1).fill()
        NSBezierPath(ovalIn: NSRect(x: needle - 4, y: 1, width: 8, height: 8)).fill()
    }

    struct Column: Equatable { var left: CGFloat, right: CGFloat, person: Int }
    private var drawn: (width: CGFloat, columns: [Column])?

    /// Hours fit into a few hundred points, so each spot shows who spoke most there. Pieces laid
    /// over each other would mix their colours into people who do not exist.
    private func columns() -> [Column] {
        if let drawn, drawn.width == bounds.width { return drawn.columns }
        let columns = Self.columns(pieces, seconds: seconds, width: bounds.width - 12).map { Column(left: $0.left + 6, right: $0.right + 6, person: $0.person) }
        drawn = (bounds.width, columns)
        return columns
    }

    static func columns(_ pieces: [Piece], seconds: Double, width: CGFloat, step: CGFloat = 3) -> [Column] {
        let count = Int(width / step)
        guard count > 0, seconds > 0 else { return [] }
        let long = seconds / Double(count)
        var spoken = [[Int: Double]](repeating: [:], count: count)
        for piece in pieces where piece.end >= piece.start {
            let first = min(max(Int(piece.start / long), 0), count - 1), last = min(max(Int(piece.end / long), first), count - 1)
            for index in first...last {
                spoken[index][piece.person, default: 0] += max(0.001, min(piece.end, Double(index + 1) * long) - max(piece.start, Double(index) * long))
            }
        }
        var out: [Column] = []
        for (index, people) in spoken.enumerated() {
            guard let most = people.max(by: { ($0.value, -$0.key) < ($1.value, -$1.key) }), most.value > long * 0.15 || people.values.reduce(0, +) > long * 0.3 else { continue }
            let left = CGFloat(index) * step
            if let before = out.last, before.person == most.key, before.right >= left - 1 { out[out.count - 1].right = left + step - 1 }
            else { out.append(Column(left: left, right: left + step - 1, person: most.key)) }
        }
        return out
    }

    private func seek(_ event: NSEvent) {
        onSeek?(Double((convert(event.locationInWindow, from: nil).x - 6) / max(1, bounds.width - 12)) * seconds)
    }
    override func mouseDown(with event: NSEvent) { seek(event) }
    override func mouseDragged(with event: NSEvent) { seek(event) }
    override func accessibilityPerformIncrement() -> Bool { onSeek?(now + 10); return true }
    override func accessibilityPerformDecrement() -> Bool { onSeek?(now - 10); return true }
}
