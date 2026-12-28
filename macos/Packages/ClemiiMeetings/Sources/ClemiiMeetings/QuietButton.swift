import AppKit

/// A symbol that keeps still until the pointer is over it: a round ground, and the hand.
public final class QuietButton: NSButton {
    private var hasGlass = false
    private var isOver = false { didSet { needsDisplay = true } }

    public init(_ symbol: String, _ name: String, size: CGFloat = 14, isGlass: Bool = false, target: AnyObject?, action: Selector) {
        super.init(frame: .zero)
        image = NSImage(systemSymbolName: symbol, accessibilityDescription: name)
        symbolConfiguration = .init(pointSize: size, weight: .medium)
        (title, imagePosition, isBordered, contentTintColor) = ("", .imageOnly, false, .secondaryLabelColor)
        (self.target, self.action, toolTip) = (target, action, name)
        setAccessibilityLabel(name)
        // A round glass button as in Notes; before macOS 26 it stays quiet.
        if isGlass, #available(macOS 26, *) { (isBordered, bezelStyle, borderShape, hasGlass, contentTintColor) = (true, .glass, .circle, true, .labelColor) }
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([widthAnchor.constraint(equalToConstant: 30), heightAnchor.constraint(equalToConstant: 30)])
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { fatalError() }

    public override func mouseEntered(with event: NSEvent) { isOver = true }
    public override func mouseExited(with event: NSEvent) { isOver = false }
    public override var isHighlighted: Bool { didSet { needsDisplay = true } }
    public override func draw(_ dirty: NSRect) {
        if !hasGlass, isOver || isHighlighted {
            NSColor.labelColor.withAlphaComponent(isHighlighted ? 0.14 : 0.07).setFill()
            NSBezierPath(ovalIn: bounds).fill()
        }
        super.draw(dirty)
    }
    public override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }

    /// Its menu, right below.
    public func show(_ menu: NSMenu) {
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: isFlipped ? bounds.maxY + 6 : -6), in: self)
        isOver = false
    }
}

/// A button with words in it, with the hand over it.
public final class HandButton: NSButton {
    public override func resetCursorRects() { if isEnabled { addCursorRect(bounds, cursor: .pointingHand) } }
}
