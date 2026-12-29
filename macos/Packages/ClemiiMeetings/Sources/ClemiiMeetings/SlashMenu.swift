import AppKit

/// The choice after "/": it filters while one types on, and the caret stays in the text.
/// The behaviour follows Notion; the text view tells it what was typed and which keys were pressed.
@MainActor final class SlashMenu {
    struct Choice { let title: String, symbol: String, short: String, kind: BlockTag.Kind, words: [String] }
    static let choices: [Choice] = [
        .init(title: "Text", symbol: "text.alignleft", short: "", kind: .text, words: ["plain", "paragraph", "absatz"]),
        .init(title: "Heading", symbol: "textformat.size", short: "#", kind: .heading, words: ["title", "überschrift", "titel", "h1", "h2"]),
        .init(title: "List", symbol: "list.bullet", short: "-", kind: .bullet, words: ["bullet", "point", "liste", "punkt", "aufzählung"]),
        .init(title: "Task", symbol: "checkmark.square", short: "[]", kind: .todo(done: false), words: ["to do", "todo", "checkbox", "aufgabe"]),
        .init(title: "Highlight", symbol: "text.badge.star", short: ">", kind: .summary, words: ["quote", "important", "summary", "zitat", "wichtig", "zusammenfassung"]),
    ]

    /// Every word of a choice counts from its beginning, so "he" finds Heading and not "the".
    static func found(_ query: String) -> [Choice] {
        let query = query.lowercased()
        guard !query.isEmpty else { return choices }
        return choices.filter { choice in ([choice.title.lowercased()] + choice.words).contains { $0.hasPrefix(query) } }
    }

    /// Where the "/" stands, and how much text of the block follows what is typed after it.
    let slash: Int, tail: Int
    /// Opened by the plus: without a choice the "/" goes again.
    let isFromPlus: Bool
    private(set) var found = SlashMenu.choices
    private(set) var selected = 0
    private var panel: NSPanel?, list: SlashList?

    init(slash: Int, tail: Int, isFromPlus: Bool) { (self.slash, self.tail, self.isFromPlus) = (slash, tail, isFromPlus) }

    func show(_ query: String, below line: NSRect, of window: NSWindow?) {
        let now = Self.found(query)
        if now.map(\.title) != found.map(\.title) { selected = 0 }
        found = now
        guard let window, window.isVisible else { return }
        if panel == nil {
            let list = SlashList(), panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = true
            panel.level = .popUpMenu
            panel.appearance = window.effectiveAppearance
            let ground = NSVisualEffectView()
            ground.material = .menu
            ground.state = .active
            ground.maskImage = NSImage(size: NSSize(width: 25, height: 25), flipped: false) { NSBezierPath(roundedRect: $0, xRadius: 12, yRadius: 12).fill(); return true }
            ground.maskImage?.capInsets = NSEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
            ground.maskImage?.resizingMode = .stretch
            ground.addSubview(list)
            panel.contentView = ground
            window.addChildWindow(panel, ordered: .above)
            (self.panel, self.list) = (panel, list)
        }
        list?.show(found, selected)
        let size = NSSize(width: 232, height: CGFloat(max(1, found.count)) * SlashList.row + 12)
        var at = NSPoint(x: line.minX - 12, y: line.minY - 6 - size.height)
        if let room = window.screen?.visibleFrame {
            if at.y < room.minY { at.y = line.maxY + 6 }
            at.x = min(at.x, room.maxX - size.width - 8)
        }
        panel?.setFrame(NSRect(origin: at, size: size), display: true)
        list?.frame = NSRect(origin: .zero, size: size)
    }

    var onChoose: ((Choice) -> Void)? { didSet { list?.onChoose = onChoose } }
    func step(_ by: Int) {
        guard !found.isEmpty else { return }
        selected = (selected + by + found.count) % found.count
        list?.show(found, selected)
    }
    var choice: Choice? { found.indices.contains(selected) ? found[selected] : nil }
    func connect() { list?.onChoose = onChoose; list?.onPoint = { [weak self] in self?.selected = $0 } }

    func close() {
        guard let panel else { return }
        panel.parent?.removeChildWindow(panel)
        panel.orderOut(nil)
        self.panel = nil
    }
}

final class SlashList: NSView {
    static let row: CGFloat = 34
    var onChoose: ((SlashMenu.Choice) -> Void)?, onPoint: ((Int) -> Void)?
    private var choices: [SlashMenu.Choice] = [], selected = 0
    /// A hint of grey for the lit row, where it is only one of the ways to go on.
    var isQuiet = false
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    func show(_ choices: [SlashMenu.Choice], _ selected: Int) {
        (self.choices, self.selected) = (choices, selected)
        needsDisplay = true
        guard choices.indices.contains(selected) else { return }
        NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: choices[selected].title, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: self))
    }
    private func index(_ event: NSEvent) -> Int? {
        let at = Int((convert(event.locationInWindow, from: nil).y - 6) / Self.row)
        return choices.indices.contains(at) ? at : nil
    }
    override func mouseMoved(with event: NSEvent) {
        NSCursor.pointingHand.set()
        guard let at = index(event), at != selected else { return }
        selected = at
        onPoint?(at)
        needsDisplay = true
    }
    override func mouseDown(with event: NSEvent) { if let at = index(event) { onChoose?(choices[at]) } }

    override func draw(_ dirty: NSRect) {
        let font = NSFont.systemFont(ofSize: 13.5)
        guard !choices.isEmpty else {
            return ("Nothing found" as NSString).draw(at: NSPoint(x: 18, y: 14), withAttributes: [.font: font, .foregroundColor: NSColor.secondaryLabelColor])
        }
        for (at, choice) in choices.enumerated() {
            let row = NSRect(x: 6, y: 6 + CGFloat(at) * Self.row, width: bounds.width - 12, height: Self.row), isLit = at == selected, isOn = isLit && !isQuiet
            if isLit { (isQuiet ? NSColor.labelColor.withAlphaComponent(0.07) : MeetingColors.accent).setFill(); NSBezierPath(roundedRect: row, xRadius: 7, yRadius: 7).fill() }
            let ink = isOn ? NSColor.white : .labelColor, soft = isOn ? NSColor.white.withAlphaComponent(0.75) : .secondaryLabelColor
            if let image = NSImage(systemSymbolName: choice.symbol, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 14, weight: .regular).applying(.init(paletteColors: [ink]))) {
                image.draw(in: NSRect(x: row.minX + 20 - image.size.width / 2, y: row.midY - image.size.height / 2, width: image.size.width, height: image.size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            }
            let title = NSAttributedString(string: choice.title, attributes: [.font: font, .foregroundColor: ink]), short = NSAttributedString(string: choice.short, attributes: [.font: NSFont.monospacedSystemFont(ofSize: 12, weight: .regular), .foregroundColor: soft])
            title.draw(at: NSPoint(x: row.minX + 40, y: row.midY - title.size().height / 2))
            short.draw(at: NSPoint(x: row.maxX - 12 - short.size().width, y: row.midY - short.size().height / 2))
        }
    }
}
