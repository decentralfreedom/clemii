import AppKit

/// Listening again, as one quiet line under the title: play, the voices, the time. While the page
/// is read further down it stays at the top, as long as something was started.
final class PlayerBar: NSView {
    static let height: CGFloat = 60
    let voices = VoiceLine(), button: PlayButton
    private let time = NSTextField(labelWithString: "")
    /// The left and right edge of the text below.
    var side: CGFloat = 62 { didSet { if side != oldValue { needsLayout = true } } }
    /// Over the text it needs a ground of its own.
    var isPinned = false { didSet { if isPinned != oldValue { needsDisplay = true } } }

    init(target: AnyObject, action: Selector) {
        button = PlayButton(target: target, action: action)
        super.init(frame: .zero)
        clipsToBounds = true
        time.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        time.textColor = .secondaryLabelColor
        time.alignment = .right
        for view in [button, voices, time] { addSubview(view) }
    }
    required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }

    func show(now: Double, seconds: Double, isPlaying: Bool) {
        button.isPlaying = isPlaying
        voices.isStarted = isPlaying || now > 0
        time.stringValue = voices.isStarted ? "\(MeetingDocument.clock(now)) / \(MeetingDocument.clock(seconds))" : MeetingDocument.clock(seconds)
    }

    override func layout() {
        super.layout()
        let middle = bounds.midY, size = PlayButton.size
        button.frame = NSRect(x: side, y: middle - size / 2, width: size, height: size)
        // Always the same room, so nothing moves when the time begins to run.
        let wide = ceil(("0:00:00 / 0:00:00" as NSString).size(withAttributes: [.font: time.font!]).width) + 6, high = ceil(time.fittingSize.height)
        time.frame = NSRect(x: bounds.width - side - wide, y: middle - high / 2, width: wide, height: high)
        voices.frame = NSRect(x: button.frame.maxX + 16, y: middle - 20, width: max(0, time.frame.minX - button.frame.maxX - 26), height: 40)
    }

    override func draw(_ dirty: NSRect) {
        guard isPinned else { return }
        NSColor.textBackgroundColor.setFill()
        bounds.fill()
        NSColor.separatorColor.setFill()
        NSRect(x: 0, y: bounds.maxY - 1, width: bounds.width, height: 1).fill()
    }
    // Between its parts it is still not the text below.
    override func mouseDown(with event: NSEvent) {}
    override func resetCursorRects() { addCursorRect(bounds, cursor: .arrow) }
}

/// The whole meeting as a line: how loud it was, in the colour of who spoke. A click or drag goes there.
final class VoiceLine: NSView {
    struct Piece: Equatable { let start: Double, end: Double, person: Int }
    var pieces: [Piece] = [] { didSet { if pieces != oldValue { bars = nil; needsDisplay = true } } }
    var levels: [Float] = [] { didSet { bars = nil; needsDisplay = true } }
    var seconds = 1.0 { didSet { bars = nil; needsDisplay = true } }
    var isStarted = false { didSet { if isStarted != oldValue { needsDisplay = true } } }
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
        setAccessibilityElement(true)
        setAccessibilityRole(.slider)
        setAccessibilityLabel("Position")
    }
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }

    private static let step: CGFloat = 5, bar: CGFloat = 2.5
    private var bars: (width: CGFloat, all: [(person: Int?, level: CGFloat)])?

    private func measured() -> [(person: Int?, level: CGFloat)] {
        if let bars, bars.width == bounds.width { return bars.all }
        let count = max(1, Int((bounds.width + Self.step - Self.bar) / Self.step)), long = seconds / Double(count)
        let all = Self.spots(pieces, seconds: seconds, count: count).enumerated().map { index, person -> (person: Int?, level: CGFloat) in
            (person, person == nil ? 0 : CGFloat(MeetingLevels.mean(levels, from: Double(index) * long, to: Double(index + 1) * long)))
        }
        // The loudest stretch uses the whole height.
        let top = max(0.2, all.map(\.level).max() ?? 1), full = all.map { (person: $0.person, level: $0.level / top) }
        bars = (bounds.width, full)
        return full
    }

    override func draw(_ dirty: NSRect) {
        let all = measured()
        for (index, bar) in all.enumerated() {
            let height = 3 + (bounds.height - 5) * pow(bar.level, 1.5), x = CGFloat(index) * Self.step
            let color = bar.person.map(MeetingColors.person) ?? .tertiaryLabelColor
            func fill(_ color: NSColor, _ part: NSRect) {
                NSGraphicsContext.saveGraphicsState()
                part.clip()
                color.setFill()
                NSBezierPath(roundedRect: NSRect(x: x, y: bounds.midY - height / 2, width: Self.bar, height: height), xRadius: Self.bar / 2, yRadius: Self.bar / 2).fill()
                NSGraphicsContext.restoreGraphicsState()
            }
            // What was heard has its colour. The edge moves inside a bar too, so it glides.
            let edge = isStarted ? bounds.width * now / max(seconds, 0.01) : bounds.width + Self.step
            if edge < x + Self.bar { fill(.labelColor.withAlphaComponent(0.16), bounds.insetBy(dx: -1, dy: 0)) }
            if edge > x { fill(color, NSRect(x: x, y: 0, width: min(Self.bar, edge - x), height: bounds.height)) }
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

    private func seek(_ event: NSEvent) { onSeek?(Double(convert(event.locationInWindow, from: nil).x / max(1, bounds.width)) * seconds) }
    override func mouseDown(with event: NSEvent) { seek(event) }
    override func mouseDragged(with event: NSEvent) { seek(event) }
    override func accessibilityPerformIncrement() -> Bool { onSeek?(now + 10); return true }
    override func accessibilityPerformDecrement() -> Bool { onSeek?(now - 10); return true }
}

/// One round button that is either play or pause and never changes its size.
final class PlayButton: NSButton {
    static let size: CGFloat = 36
    var isPlaying = false {
        didSet {
            setAccessibilityLabel(isPlaying ? "Pause" : "Play recording")
            toolTip = isPlaying ? "Pause" : "Play recording"
            if isPlaying != oldValue { needsDisplay = true }
        }
    }
    init(target: AnyObject, action: Selector) {
        super.init(frame: .zero)
        (self.target, self.action, title, isBordered) = (target, action, "", false)
        setAccessibilityIdentifier("clemii.meeting.play")
    }
    required init?(coder: NSCoder) { fatalError() }
    override var isHighlighted: Bool { didSet { needsDisplay = true } }
    override var isEnabled: Bool { didSet { needsDisplay = true } }
    override func draw(_ dirty: NSRect) {
        NSColor.labelColor.withAlphaComponent(!isEnabled ? 0.25 : isHighlighted ? 0.6 : 0.88).setFill()
        NSBezierPath(ovalIn: bounds).fill()
        let look = NSImage.SymbolConfiguration(pointSize: 14, weight: .semibold).applying(.init(paletteColors: [.textBackgroundColor]))
        guard let image = NSImage(systemSymbolName: isPlaying ? "pause.fill" : "play.fill", accessibilityDescription: nil)?.withSymbolConfiguration(look) else { return }
        // A triangle looks centred only a little to the right.
        image.draw(in: NSRect(x: bounds.midX - image.size.width / 2 + (isPlaying ? 0 : 1), y: bounds.midY - image.size.height / 2, width: image.size.width, height: image.size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
}
