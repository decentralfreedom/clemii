import AppKit

/// A symbol that keeps still until the pointer is over it: a round ground, and the hand.
public final class QuietButton: NSButton {
    private var isOver = false { didSet { needsDisplay = true } }

    public init(_ symbol: String, _ name: String, size: CGFloat = 14, target: AnyObject?, action: Selector) {
        super.init(frame: .zero)
        image = NSImage(systemSymbolName: symbol, accessibilityDescription: name)
        symbolConfiguration = .init(pointSize: size, weight: .medium)
        (title, imagePosition, isBordered, contentTintColor) = ("", .imageOnly, false, .secondaryLabelColor)
        (self.target, self.action, toolTip) = (target, action, name)
        setAccessibilityLabel(name)
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([widthAnchor.constraint(equalToConstant: 30), heightAnchor.constraint(equalToConstant: 30)])
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { fatalError() }

    public override func mouseEntered(with event: NSEvent) { isOver = true }
    public override func mouseExited(with event: NSEvent) { isOver = false }
    public override var isHighlighted: Bool { didSet { needsDisplay = true } }
    public override func draw(_ dirty: NSRect) {
        if isOver || isHighlighted || isOn {
            NSColor.labelColor.withAlphaComponent((isOn ? 0.14 : 0) + (isHighlighted ? 0.14 : isOver ? 0.07 : 0)).setFill()
            NSBezierPath(ovalIn: bounds.insetBy(dx: 2, dy: 2)).fill()
        }
        super.draw(dirty)
    }
    public override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }

    /// Shows whether what it opens is open: another symbol on a ground of its own, not only another colour.
    func show(isOn: Bool, _ symbol: String, _ name: String) {
        guard toolTip != name else { return }
        toolTip = name
        setAccessibilityLabel(name)
        image = NSImage(systemSymbolName: symbol, accessibilityDescription: name)
        self.isOn = isOn
        setAccessibilityValue(isOn)
    }
    private var isOn = false { didSet { needsDisplay = true } }

    /// Its menu, right below.
    public func show(_ menu: NSMenu) {
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: isFlipped ? bounds.maxY + 6 : -6), in: self)
        isOver = false
    }
}

/// Buttons that belong together share one piece of glass, as in the toolbar of Notes.
final class GlassGroup: NSView {
    init(_ buttons: [QuietButton]) {
        let end: CGFloat = buttons.count > 1 ? 3 : 0
        super.init(frame: .zero)
        let row = NSStackView(views: buttons)
        row.spacing = 2
        row.edgeInsets = NSEdgeInsets(top: 0, left: end, bottom: 0, right: end)
        translatesAutoresizingMaskIntoConstraints = false
        var ground: NSView = row
        if #available(macOS 26, *) {
            buttons.forEach { $0.contentTintColor = .labelColor }
            let glass = NSGlassEffectView()
            (glass.cornerRadius, glass.contentView) = (15, row)
            ground = glass
        }
        ground.translatesAutoresizingMaskIntoConstraints = false
        addSubview(ground)
        NSLayoutConstraint.activate([
            ground.leadingAnchor.constraint(equalTo: leadingAnchor), ground.trailingAnchor.constraint(equalTo: trailingAnchor),
            ground.topAnchor.constraint(equalTo: topAnchor), ground.bottomAnchor.constraint(equalTo: bottomAnchor), heightAnchor.constraint(equalToConstant: 30),
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
}

/// A button with words in it, with the hand over it.
public final class HandButton: NSButton {
    public override func resetCursorRects() { if isEnabled { addCursorRect(bounds, cursor: .pointingHand) } }
}
