import AppKit

/// One line to say how it should be different, right under the words it is about, and a short list
/// for those who would rather choose. What clemii writes stands in the page itself, never in here.
@MainActor final class AskBar: NSView, NSTextFieldDelegate {
    enum State: Equatable { case asking, writing, written, failed(String) }
    /// An answer stands in the page: then every state offers to keep it.
    var hasAnswer = false
    struct Row { let title: String, symbol: String, hint: String }
    enum Answer: Int { case keep, again, discard }
    static let answers = [Row(title: "Keep", symbol: "checkmark", hint: "↩"), Row(title: "Try Again", symbol: "arrow.clockwise", hint: ""), Row(title: "Discard", symbol: "arrow.uturn.backward", hint: "esc")]

    private let hint: String, wishes: [Row], hasGround: Bool
    private(set) var state = State.asking
    let field = NSTextField(), list = SlashList()
    private let sparkles = NSImageView(), send = QuietButton("arrow.up.circle.fill", "Send", size: 19, target: nil, action: #selector(press)), line = NSBox(), note = NSTextField(wrappingLabelWithString: "")
    private(set) var selected = 0
    var onWish: ((String) -> Void)?, onAnswer: ((Answer) -> Void)?, onStop: (() -> Void)?, onClose: (() -> Void)?
    /// It grew or shrank.
    var onSize: (() -> Void)?

    init(hint: String, wishes: [Row], hasGround: Bool = true) {
        (self.hint, self.wishes, self.hasGround) = (hint, wishes, hasGround)
        super.init(frame: .zero)
        wantsLayer = true
        sparkles.image = NSImage(systemSymbolName: "sparkles", accessibilityDescription: nil)
        sparkles.symbolConfiguration = .init(pointSize: 14, weight: .medium)
        sparkles.contentTintColor = MeetingColors.accent
        field.font = .systemFont(ofSize: 14.5)
        (field.isBezeled, field.drawsBackground, field.focusRingType, field.delegate) = (false, false, .none, self)
        field.cell?.isScrollable = true
        // Its letters must not come between the answer and the undo that takes it back.
        (field.cell as? NSTextFieldCell)?.allowsUndo = false
        field.setAccessibilityIdentifier("clemii.meeting.wish")
        send.target = self
        send.contentTintColor = MeetingColors.accent
        send.translatesAutoresizingMaskIntoConstraints = true
        send.removeConstraints(send.constraints)
        line.boxType = .separator
        note.font = .systemFont(ofSize: 13)
        note.textColor = .secondaryLabelColor
        for part in [sparkles, field, send, line, note, list] as [NSView] { addSubview(part) }
        list.isQuiet = true
        list.onPoint = { [weak self] in self?.selected = $0 }
        list.onChoose = { [weak self] _ in self?.choose() }
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel(hint)
        show(.asking)
    }
    required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }

    // MARK: What it shows

    private var rows: [Row] {
        switch state {
        // Somebody writing knows what they want.
        case .asking, .failed: field.stringValue.isEmpty ? (hasAnswer ? Self.answers : wishes) : []
        case .writing: []
        case .written: field.stringValue.isEmpty ? Self.answers : []
        }
    }

    func show(_ state: State) {
        self.state = state
        selected = 0
        field.stringValue = ""
        field.placeholderString = switch state { case .writing: "Writing…"; default: hasAnswer ? "Tell clemii what to change" : hint }
        field.setAccessibilityLabel(field.placeholderString)
        if #available(macOS 15, *) {
            if state == .writing, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { sparkles.addSymbolEffect(.breathe, options: .repeating) } else { sparkles.removeAllSymbolEffects() }
        }
        note.stringValue = if case .failed(let why) = state { why } else { "" }
        let said = switch state { case .asking: hint; case .writing: "Writing"; case .written: "Written. Return keeps it, Escape discards it."; case .failed(let why): why }
        if window != nil { NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: said, .priority: NSAccessibilityPriorityLevel.high.rawValue]) }
        refresh()
    }

    private func refresh() {
        let isWriting = state == .writing
        send.isHidden = !isWriting && field.stringValue.isEmpty
        send.image = NSImage(systemSymbolName: isWriting ? "stop.circle.fill" : "arrow.up.circle.fill", accessibilityDescription: isWriting ? "Stop" : "Send")
        send.toolTip = isWriting ? "Stop" : "Send"
        send.setAccessibilityLabel(send.toolTip)
        selected = min(selected, max(0, rows.count - 1))
        list.show(rows.map { .init(title: $0.title, symbol: $0.symbol, short: $0.hint, kind: .text, words: []) }, selected)
        frame.size.height = height
        needsLayout = true
        needsDisplay = true
        onSize?()
    }

    static let top: CGFloat = 44
    private var noteHeight: CGFloat { note.stringValue.isEmpty ? 0 : ceil(note.sizeThatFits(NSSize(width: max(100, frame.width - 32), height: 200)).height) + 12 }
    var height: CGFloat { Self.top + noteHeight + (rows.isEmpty ? 0 : CGFloat(rows.count) * SlashList.row + 12) }

    override func layout() {
        super.layout()
        sparkles.frame = NSRect(x: 14, y: 12, width: 20, height: 20)
        let tall = field.fittingSize.height
        field.frame = NSRect(x: 42, y: (Self.top - tall) / 2, width: bounds.width - 42 - 46, height: tall)
        send.frame = NSRect(x: bounds.width - 40, y: 7, width: 30, height: 30)
        note.isHidden = note.stringValue.isEmpty
        note.frame = NSRect(x: 16, y: Self.top - 2, width: bounds.width - 32, height: max(0, noteHeight - 8))
        line.isHidden = rows.isEmpty
        line.frame = NSRect(x: 0, y: Self.top + noteHeight, width: bounds.width, height: 1)
        list.isHidden = rows.isEmpty
        list.frame = NSRect(x: 0, y: Self.top + noteHeight, width: bounds.width, height: max(0, bounds.height - Self.top - noteHeight))
    }

    override var wantsUpdateLayer: Bool { true }
    override func updateLayer() {
        guard hasGround, let layer else { return }
        layer.backgroundColor = MeetingColors.card.cgColor
        layer.borderColor = NSColor.separatorColor.cgColor
        (layer.borderWidth, layer.cornerRadius, layer.cornerCurve, layer.masksToBounds) = (0.5, 14, .continuous, false)
        (layer.shadowOpacity, layer.shadowRadius, layer.shadowOffset) = (0.2, 16, CGSize(width: 0, height: 6))
        layer.shadowPath = CGPath(roundedRect: bounds, cornerWidth: 14, cornerHeight: 14, transform: nil)
    }
    override func setFrameSize(_ size: NSSize) { super.setFrameSize(size); needsDisplay = true }
    // The page below must not take a click that was meant for the bar.
    override func mouseDown(with _: NSEvent) { focus() }

    func focus() { window?.makeFirstResponder(field) }

    /// Out of the words it is about, in a moment.
    func arrive() {
        guard let layer, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
        for (path, from) in [("opacity", 0.0), ("transform.translation.y", -6.0)] {
            let change = CABasicAnimation(keyPath: path)
            (change.fromValue, change.duration, change.timingFunction) = (from, 0.18, CAMediaTimingFunction(name: .easeOut))
            layer.add(change, forKey: "arrive." + path)
        }
    }

    // MARK: Keys

    func controlTextDidChange(_: Notification) { refresh() }

    func control(_: NSControl, textView _: NSTextView, doCommandBy command: Selector) -> Bool {
        switch command {
        case #selector(insertNewline(_:)): choose()
        case #selector(cancelOperation(_:)): escape()
        case #selector(moveDown(_:)) where !rows.isEmpty: step(1)
        case #selector(moveUp(_:)) where !rows.isEmpty: step(-1)
        default: return false
        }
        return true
    }
    private func step(_ by: Int) {
        selected = (selected + by + rows.count) % rows.count
        refresh()
    }

    func escape() {
        switch state {
        case .asking, .failed: if hasAnswer { onAnswer?(.discard) } else { onClose?() }
        case .writing: onStop?()
        case .written: onAnswer?(.discard)
        }
    }

    /// What was typed, or else the row that is lit.
    func choose() {
        guard state != .writing else { return }
        let wish = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if !wish.isEmpty { onWish?(wish) } else if hasAnswer { if let answer = Answer(rawValue: selected) { onAnswer?(answer) } } else if rows.indices.contains(selected) { onWish?(rows[selected].title) }
    }
    @objc private func press() { if state == .writing { onStop?() } else { choose() } }
}

/// The same bar in a popover, for a wish that is not about words on the page.
@MainActor final class AskController: NSViewController {
    let bar: AskBar
    init(hint: String, wishes: [AskBar.Row], onWish: @escaping (String) -> Void, onClose: @escaping () -> Void) {
        bar = AskBar(hint: hint, wishes: wishes, hasGround: false)
        super.init(nibName: nil, bundle: nil)
        bar.onWish = { onWish($0); onClose() }
        bar.onClose = onClose
    }
    required init?(coder: NSCoder) { fatalError() }
    override func loadView() {
        bar.frame = NSRect(x: 0, y: 0, width: 330, height: bar.height)
        view = bar
        preferredContentSize = bar.frame.size
        bar.onSize = { [weak self] in if let self { preferredContentSize = NSSize(width: 330, height: bar.height) } }
    }
    override func viewDidAppear() { bar.focus() }

    static let everything = "Everything"
    /// Before a new summary: what matters most to the person, or nil for everything.
    static func askForFocus(at rect: NSRect, of view: NSView, edge: NSRectEdge, then: @escaping (String?) -> Void) {
        let popover = NSPopover()
        popover.behavior = .transient
        popover.contentViewController = AskController(hint: "What matters most to you?", wishes: [
            .init(title: everything, symbol: "text.alignleft", hint: ""), .init(title: "Open Questions", symbol: "questionmark.circle", hint: ""), .init(title: "Numbers", symbol: "number", hint: ""),
        ], onWish: { then($0 == everything ? nil : $0) }, onClose: { [weak popover] in popover?.close() })
        popover.show(relativeTo: rect, of: view, preferredEdge: edge)
    }
}

/// Light passing slowly over words that are being written anew.
final class Shimmer: NSView {
    override var isFlipped: Bool { true }
    override func hitTest(_: NSPoint) -> NSView? { nil }
    private let light = CAGradientLayer()

    func show(over rects: [NSRect]) {
        wantsLayer = true
        layer?.sublayers = nil
        let shape = CAShapeLayer(), path = CGMutablePath()
        for rect in rects { path.addRect(rect) }
        shape.path = path
        let paper = NSColor.textBackgroundColor
        effectiveAppearance.performAsCurrentDrawingAppearance {
            light.colors = [0.62, 0.15, 0.62].map { paper.withAlphaComponent($0).cgColor }
        }
        (light.startPoint, light.endPoint, light.locations) = (CGPoint(x: 0, y: 0.4), CGPoint(x: 1, y: 0.6), [-0.6, -0.3, 0])
        light.frame = bounds
        light.mask = shape
        layer?.addSublayer(light)
        guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return light.locations = [0, 0.5, 1] }
        let pass = CABasicAnimation(keyPath: "locations")
        (pass.fromValue, pass.toValue, pass.duration, pass.repeatCount) = ([-0.6, -0.3, 0], [1, 1.3, 1.6], 1.7, .infinity)
        light.add(pass, forKey: "pass")
    }
}
