import AppKit

/// The page of a meeting: one text from the title to the last word, so selecting, finding and
/// undoing work across everything, as in any Mac document.
public final class MeetingTextView: NSTextView, @preconcurrency NSTextStorageDelegate {
    private var model = MeetingText()
    private var meta: MeetingDocument
    private(set) var derived: MeetingText.Derived
    private var normalizing = false
    private var touched: NSRange?
    private var refresh: Task<Void, Never>?
    private let layout = MeetingLayoutManager()
    var played: NSRange? { layout.played }

    /// The page was changed by the person; called at a pause, not for every key.
    public var onChange: ((MeetingDocument) -> Void)?
    /// Something was typed; at once.
    var onEdit: (() -> Void)?
    public var onPlay: ((Double) -> Void)?
    /// The caret was put on a word by hand.
    public var onVisit: ((Double) -> Void)?

    public init(_ document: MeetingDocument, subtitle: String) {
        meta = document
        derived = .init(document: document, paragraphs: [], words: [])
        let storage = NSTextStorage(), container = NSTextContainer(size: NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        layout.addTextContainer(container)
        storage.addLayoutManager(layout)
        super.init(frame: NSRect(x: 0, y: 0, width: 700, height: 400), textContainer: container)
        layout.look.subtitle = subtitle
        minSize = .zero
        maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
        isVerticallyResizable = true
        isRichText = true
        importsGraphics = false
        usesFontPanel = false
        usesRuler = false
        allowsUndo = true
        usesFindBar = true
        isIncrementalSearchingEnabled = true
        drawsBackground = false
        // The text is what was said: nothing rewrites it unasked.
        isAutomaticSpellingCorrectionEnabled = false
        isAutomaticTextReplacementEnabled = false
        isContinuousSpellCheckingEnabled = false
        insertionPointColor = .controlAccentColor
        setAccessibilityIdentifier("clemii.meeting.page")
        setAccessibilityLabel("Meeting")
        // The view keeps its storage alive through the layout manager's text storage.
        self.storage = storage
        show(document)
        storage.delegate = self
    }

    private var storage: NSTextStorage?
    required init?(coder: NSCoder) { fatalError() }

    // MARK: Document

    /// The document as it stands now, down to the last key.
    public var document: MeetingDocument {
        derive()
        return derived.document
    }

    private func show(_ document: MeetingDocument) {
        meta = document
        normalizing = true
        textStorage!.setAttributedString(model.load(document))
        normalizing = false
        derive()
        setSelectedRange(NSRange(location: 0, length: 0))
    }

    private func derive() {
        refresh?.cancel()
        refresh = nil
        derived = model.derive(from: textStorage!, meta: meta)
        layout.look.people = meta.people
        layout.look.starts = Dictionary(derived.paragraphs.compactMap { line in line.start.map { (line.tag.id, $0) } }) { first, _ in first }
    }

    public override func didChangeText() {
        normalize()
        super.didChangeText()
        clearPlayed()
        onEdit?()
        // A new line needs its time at once; the rest can wait for a pause.
        refresh?.cancel()
        refresh = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            guard let self, !Task.isCancelled else { return }
            derive()
            needsDisplay = true
            onChange?(derived.document)
        }
    }

    // MARK: Paragraphs

    /// Remembers what was edited. Changing looks here would widen the edit, and the text view
    /// would move the caret to its end.
    public func textStorage(_ storage: NSTextStorage, didProcessEditing mask: NSTextStorageEditActions, range edited: NSRange, changeInLength delta: Int) {
        guard !normalizing else { return }
        guard let before = touched else { touched = edited; return }
        touched = NSUnionRange(NSRange(location: before.location, length: before.length + max(0, delta)), edited)
    }

    /// Every paragraph has one tag and its look; a new one gets an id of its own.
    private func normalize() {
        guard let edited = touched, let storage = textStorage else { return }
        touched = nil
        guard storage.length > 0 else { return }
        var wrong: [TagRun] = [], right: [TagRun] = []
        let string = storage.string as NSString
        var at = string.paragraphRange(for: NSRange(location: min(edited.location, string.length - 1), length: 0)).location
        var above = at > 0 ? (storage.attribute(.block, at: at - 1, effectiveRange: nil) as? BlockTag)?.id : nil
        // One further, because a paragraph split off below still carries the id of the one above.
        let end = min(string.length, NSMaxRange(string.paragraphRange(for: NSRange(location: min(NSMaxRange(edited), string.length - 1), length: 0))) + 1)
        while at < end {
            let range = string.paragraphRange(for: NSRange(location: at, length: 0))
            var tag = storage.attribute(.block, at: at, effectiveRange: nil) as? BlockTag ?? BlockTag(kind: .text)
            if at == 0 { tag = tag.kind == .title ? tag : BlockTag(id: "title", kind: .title) }
            else {
                if tag.kind == .title { tag = BlockTag(kind: .text) }
                if above == tag.id { tag = tag.with(id: MeetingDocument.newID()) }
            }
            above = tag.id
            let font = MeetingText.attributes(tag)[.font] as? NSFont
            storage.enumerateAttributes(in: range) { present, part, _ in
                let was = present[.block] as? BlockTag
                guard was != tag || present[.font] as? NSFont != font else { return }
                wrong.append(TagRun(range: part, tag: was ?? tag))
                right.append(TagRun(range: part, tag: tag))
            }
            at = NSMaxRange(range)
        }
        guard !right.isEmpty else { return }
        set(right, insteadOf: wrong)
        // Keys typed from here on are a step of their own; this one's places stay true.
        breakUndoCoalescing()
    }

    private struct TagRun: Equatable { let range: NSRange, tag: BlockTag }

    /// What a paragraph is belongs to the undo step too: joining two turns and taking it back
    /// must bring back who said the second one.
    private func set(_ runs: [TagRun], insteadOf before: [TagRun]) {
        guard let storage = textStorage else { return }
        undoManager?.registerUndo(withTarget: self) { $0.set(before, insteadOf: runs) }
        normalizing = true
        storage.beginEditing()
        for run in runs where NSMaxRange(run.range) <= storage.length { storage.addAttributes(MeetingText.attributes(run.tag), range: run.range) }
        storage.endEditing()
        normalizing = false
    }

    private var text: NSString { string as NSString }
    private func paragraph(at index: Int) -> NSRange { text.paragraphRange(for: NSRange(location: min(index, text.length), length: 0)) }
    private func tag(at index: Int) -> BlockTag? {
        index < text.length ? textStorage?.attribute(.block, at: index, effectiveRange: nil) as? BlockTag : nil
    }
    /// The paragraph's text without its line break.
    private func content(of range: NSRange) -> NSRange {
        let ends = range.length > 0 && text.character(at: NSMaxRange(range) - 1) == 10
        return NSRange(location: range.location, length: range.length - (ends ? 1 : 0))
    }

    /// A change of the text that can be undone.
    @discardableResult
    private func change(_ range: NSRange, to new: NSAttributedString, caret: Int? = nil) -> Bool {
        guard shouldChangeText(in: range, replacementString: new.string) else { return false }
        textStorage!.replaceCharacters(in: range, with: new)
        didChangeText()
        if let caret { setSelectedRange(NSRange(location: caret, length: 0)) }
        return true
    }

    /// Makes paragraphs something else without touching their text.
    private func retag(_ range: NSRange, _ make: (BlockTag) -> BlockTag) {
        guard range.length > 0, shouldChangeText(in: range, replacementString: nil) else { return }
        textStorage!.beginEditing()
        var at = range.location
        while at < NSMaxRange(range) {
            let one = paragraph(at: at)
            if let tag = tag(at: at) { textStorage!.addAttributes(MeetingText.attributes(make(tag)), range: one) }
            at = NSMaxRange(one)
        }
        textStorage!.endEditing()
        didChangeText()
    }

    /// The line after the last break has no character that could carry its tag: it is a note.
    private var onOpenLastLine: Bool {
        let caret = selectedRange()
        return caret.length == 0 && caret.location == text.length && (text.length == 0 || text.character(at: text.length - 1) == 10)
    }

    public override var typingAttributes: [NSAttributedString.Key: Any] {
        get {
            guard storage != nil else { return super.typingAttributes }
            guard onOpenLastLine else {
                // What is typed belongs to its paragraph and to the turn it stands in.
                let present = super.typingAttributes
                guard text.length > 0, let tag = tag(at: paragraph(at: selectedRange().location).location) else { return present }
                return MeetingText.attributes(tag, origin: present[.origin] as? String)
            }
            let kind = tag(at: text.length - 1)?.kind
            let list = kind == .bullet || kind == .todo(done: false) || kind == .todo(done: true)
            return MeetingText.attributes(BlockTag(kind: list ? (kind == .bullet ? .bullet : .todo(done: false)) : .text))
        }
        set { super.typingAttributes = newValue }
    }

    // MARK: Keys

    public override func insertNewline(_ sender: Any?) {
        let caret = selectedRange()
        guard caret.length == 0, let tag = tag(at: caret.location) ?? tag(at: max(0, caret.location - 1)), !onOpenLastLine else { return super.insertNewline(sender) }
        let whole = paragraph(at: caret.location), line = content(of: whole)
        let atEnd = caret.location == NSMaxRange(line)
        switch tag.kind {
        case .bullet, .todo:
            // Return on an empty point ends the list.
            if line.length == 0 { return become(.text, whole) }
            super.insertNewline(sender)
            if tag.kind == .todo(done: true) { retag(paragraph(at: selectedRange().location)) { $0.with(kind: .todo(done: false)) } }
        case .turn, .title, .heading:
            guard atEnd else { return tag.kind == .title ? () : super.insertNewline(sender) }
            // After what was said comes a note, not more of what was said.
            if whole.length > line.length {
                change(NSRange(location: NSMaxRange(whole), length: 0), to: NSAttributedString(string: "\n", attributes: MeetingText.attributes(BlockTag(kind: .text))), caret: NSMaxRange(whole))
            } else { super.insertNewline(sender) }
        case .text: super.insertNewline(sender)
        }
    }

    public override func deleteBackward(_ sender: Any?) {
        let caret = selectedRange()
        guard caret.length == 0, caret.location > 0, let tag = tag(at: caret.location) else { return super.deleteBackward(sender) }
        let whole = paragraph(at: caret.location)
        guard caret.location == whole.location else { return super.deleteBackward(sender) }
        switch tag.kind {
        case .heading, .bullet, .todo: become(.text, whole)
        case .turn:
            let above = paragraph(at: caret.location - 1)
            // What was said never becomes part of a note or of the title; an empty note goes.
            if self.tag(at: above.location)?.kind == .turn || (above.location > 0 && content(of: above).length == 0) { super.deleteBackward(sender) }
            else { setSelectedRange(NSRange(location: caret.location - 1, length: 0)) }
        case .title, .text: super.deleteBackward(sender)
        }
    }

    private func become(_ kind: BlockTag.Kind, _ range: NSRange) {
        guard range.length > 0 else { return }
        let caret = selectedRange()
        retag(range) { $0.kind == .turn || $0.kind == .title ? $0 : $0.with(kind: kind) }
        setSelectedRange(caret)
    }

    public override func insertText(_ string: Any, replacementRange: NSRange) {
        let typed = string as? String ?? (string as? NSAttributedString)?.string
        super.insertText(string, replacementRange: replacementRange)
        guard let typed, typed.count == 1, !hasMarkedText() else { return }
        let caret = selectedRange().location, whole = paragraph(at: max(0, caret - 1))
        guard tag(at: whole.location)?.kind == .text else { return }
        let start = text.substring(with: NSRange(location: whole.location, length: caret - whole.location))
        // The short forms people know from Markdown.
        let kinds: [String: BlockTag.Kind] = ["# ": .heading, "- ": .bullet, "* ": .bullet, "[] ": .todo(done: false), "[ ] ": .todo(done: false)]
        if let kind = kinds[start] { return turnLine(whole, into: kind, removing: start.utf16.count) }
        if start == "/", content(of: whole).length == 1 { DispatchQueue.main.async { [weak self] in self?.askForKind(whole) } }
    }

    /// Removes the short form and changes the line in one step of undo.
    private func turnLine(_ whole: NSRange, into kind: BlockTag.Kind, removing count: Int) {
        guard let tag = tag(at: whole.location) else { return }
        breakUndoCoalescing()
        let rest = NSMutableAttributedString(attributedString: textStorage!.attributedSubstring(from: whole))
        rest.deleteCharacters(in: NSRange(location: 0, length: count))
        if rest.length == 0 {
            // The last line of the page: it needs a character to be something.
            rest.append(NSAttributedString(string: "\n"))
        }
        rest.addAttributes(MeetingText.attributes(tag.with(kind: kind)), range: NSRange(location: 0, length: rest.length))
        change(whole, to: rest, caret: whole.location)
    }

    // MARK: The choice after "/"

    static let choices: [(title: String, symbol: String, kind: BlockTag.Kind)] = [
        ("Text", "text.alignleft", .text), ("Heading", "textformat.size", .heading),
        ("List", "list.bullet", .bullet), ("Task", "checkmark.square", .todo(done: false)),
    ]

    private func askForKind(_ whole: NSRange) {
        guard window != nil else { return }
        let menu = NSMenu()
        for (index, choice) in Self.choices.enumerated() {
            let item = NSMenuItem(title: choice.title, action: #selector(chooseKind(_:)), keyEquivalent: "")
            item.image = NSImage(systemSymbolName: choice.symbol, accessibilityDescription: nil)
            item.target = self
            item.tag = index
            menu.addItem(item)
        }
        let line = firstRect(forCharacterRange: NSRange(location: whole.location, length: 1), actualRange: nil)
        let point = convert(window!.convertPoint(fromScreen: NSPoint(x: line.minX, y: line.minY)), from: nil)
        menu.popUp(positioning: nil, at: NSPoint(x: point.x, y: point.y + 6), in: self)
    }

    @objc private func chooseKind(_ sender: NSMenuItem) {
        let whole = paragraph(at: max(0, selectedRange().location - 1))
        guard text.substring(with: content(of: whole)) == "/" else { return }
        turnLine(whole, into: Self.choices[sender.tag].kind, removing: 1)
    }

    // MARK: Plain text in

    public override var readablePasteboardTypes: [NSPasteboard.PasteboardType] { [.string] }
    public override func paste(_ sender: Any?) { pasteAsPlainText(sender) }

    // MARK: The margin

    private func mark(at point: NSPoint) -> (mark: MeetingLayoutManager.Mark, rect: NSRect, index: Int)? {
        guard text.length > 0 else { return nil }
        let inside = NSPoint(x: point.x - textContainerOrigin.x, y: point.y - textContainerOrigin.y)
        guard inside.x < MeetingText.gutter + 22 else { return nil }
        let glyph = layout.glyphIndex(for: NSPoint(x: MeetingText.gutter + 30, y: inside.y), in: textContainer!)
        let start = paragraph(at: layout.characterIndexForGlyph(at: glyph)).location
        // Small marks, comfortable targets.
        return layout.marks(at: start).first { $0.rect.insetBy(dx: -6, dy: -6).contains(inside) }
            .map { ($0.mark, $0.rect.offsetBy(dx: textContainerOrigin.x, dy: textContainerOrigin.y), start) }
    }

    public override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        guard let (mark, rect, index) = mark(at: point) else {
            super.mouseDown(with: event)
            if event.clickCount == 1, selectedRange().length == 0, let word = word(at: selectedRange().location) { onVisit?(word.start) }
            return
        }
        press(mark, rect, index)
    }

    private func press(_ mark: MeetingLayoutManager.Mark, _ rect: NSRect, _ index: Int) {
        switch mark {
        case .time(let start): onPlay?(start)
        case .name(let person): askForName(person, at: rect)
        case .checkbox: toggle(at: index)
        }
    }

    /// The margin is drawn, so VoiceOver gets a button for each mark that can be seen.
    public override func accessibilityChildren() -> [Any]? {
        (super.accessibilityChildren() ?? []) + marginButtons()
    }

    func marginButtons() -> [NSAccessibilityElement] {
        guard text.length > 0, let container = textContainer else { return [] }
        let seen = visibleRect.offsetBy(dx: -textContainerOrigin.x, dy: -textContainerOrigin.y)
        let range = layout.characterRange(forGlyphRange: layout.glyphRange(forBoundingRect: seen, in: container), actualGlyphRange: nil)
        var out: [NSAccessibilityElement] = [], at = paragraph(at: range.location).location
        while at < text.length, at <= NSMaxRange(range) {
            let line = paragraph(at: at), words = text.substring(with: line).trimmingCharacters(in: .whitespacesAndNewlines)
            for (mark, place, _) in layout.marks(at: at) {
                let rect = place.offsetBy(dx: textContainerOrigin.x, dy: textContainerOrigin.y), index = at
                let button = MarginButton { [weak self] in self?.press(mark, rect, index) }
                button.setAccessibilityParent(self)
                button.setAccessibilityFrameInParentSpace(rect)
                switch mark {
                case .name(let person):
                    button.setAccessibilityRole(.button)
                    button.setAccessibilityLabel("\(meta.people[person] ?? ""), rename")
                case .time(let start):
                    button.setAccessibilityRole(.button)
                    button.setAccessibilityLabel("Play from \(MeetingDocument.clock(start))")
                case .checkbox:
                    button.setAccessibilityRole(.checkBox)
                    button.setAccessibilityLabel(words.isEmpty ? "Task" : words)
                    button.setAccessibilityValue(tag(at: at)?.kind == .todo(done: true) ? 1 : 0)
                }
                out.append(button)
            }
            at = NSMaxRange(line)
        }
        return out
    }

    public override func mouseMoved(with event: NSEvent) {
        if mark(at: convert(event.locationInWindow, from: nil)) != nil { NSCursor.pointingHand.set() } else { super.mouseMoved(with: event) }
    }

    func toggle(at index: Int) {
        guard case .todo(let done) = tag(at: index)?.kind else { return }
        become(.todo(done: !done), paragraph(at: index))
    }

    // MARK: People

    private func askForName(_ person: String, at rect: NSRect) {
        guard window != nil else { return }
        let popover = NSPopover()
        popover.behavior = .transient
        popover.contentViewController = PersonNameController(name: meta.people[person] ?? "", others: people(except: person)) { [weak self, weak popover] name in
            popover?.close()
            self?.rename(person, to: name)
        }
        popover.show(relativeTo: rect, of: self, preferredEdge: .maxX)
    }

    private func people(except person: String) -> [String] {
        var seen: Set<String> = [person]
        return derived.paragraphs.compactMap { line in
            guard let other = line.tag.person, seen.insert(other).inserted else { return nil }
            return meta.people[other]
        }
    }

    /// Renames a person everywhere. A name somebody else has makes the two one person.
    public func rename(_ person: String, to name: String) {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, meta.people[person] != name else { return }
        breakUndoCoalescing()
        undoManager?.beginUndoGrouping()
        let same = meta.people.keys.sorted().first { $0 != person && meta.people[$0] == name }
        var people = meta.people
        if let same {
            people[person] = nil
            derive()
            for line in derived.paragraphs where line.tag.person == person { retag(paragraph(at: line.range.location)) { $0.with(person: same) } }
        } else { people[person] = name }
        setPeople(people)
        undoManager?.setActionName("Rename")
        undoManager?.endUndoGrouping()
    }

    private func setPeople(_ people: [String: String]) {
        let before = meta.people
        undoManager?.registerUndo(withTarget: self) { $0.setPeople(before) }
        meta.people = people
        layout.look.people = people
        needsDisplay = true
        didChangeText()
    }

    // MARK: Playing

    private func word(at index: Int) -> (range: NSRange, start: Double, end: Double, person: String?)? {
        var low = 0, high = derived.words.count
        while low < high { let middle = (low + high) / 2; if NSMaxRange(derived.words[middle].range) < index { low = middle + 1 } else { high = middle } }
        guard low < derived.words.count, derived.words[low].range.location <= index else { return nil }
        return derived.words[low]
    }

    /// Marks the word being heard. It colours the screen, not the text, so undo knows nothing of it.
    public func mark(_ seconds: Double?, follow: Bool = true) {
        guard let seconds, refresh == nil, !derived.words.isEmpty else { return clearPlayed() }
        var low = 0, high = derived.words.count
        while low < high { let middle = (low + high) / 2; if derived.words[middle].start <= seconds { low = middle + 1 } else { high = middle } }
        guard low > 0, seconds < derived.words[low - 1].end + 1.5 else { return clearPlayed() }
        let range = derived.words[low - 1].range
        guard range != played else { return }
        layout.played = range
        if follow { scrollRangeToVisible(range) }
    }

    private func clearPlayed() {
        if layout.played != nil { layout.played = nil }
    }
}

/// One field and, if there are others, "the same person as".
private final class PersonNameController: NSViewController, NSTextFieldDelegate {
    private let name: String, others: [String], done: (String) -> Void
    private let field = NSTextField()

    init(name: String, others: [String], done: @escaping (String) -> Void) {
        self.name = name
        self.others = others
        self.done = done
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        field.stringValue = name
        field.font = .systemFont(ofSize: 15)
        field.setAccessibilityLabel("Name")
        field.target = self
        field.action = #selector(save)
        field.widthAnchor.constraint(equalToConstant: 200).isActive = true
        let stack = NSStackView(views: [field])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        stack.edgeInsets = NSEdgeInsets(top: 14, left: 14, bottom: 14, right: 14)
        if !others.isEmpty {
            let label = NSTextField(labelWithString: "Same person as")
            label.font = .systemFont(ofSize: 11)
            label.textColor = .secondaryLabelColor
            stack.addArrangedSubview(label)
            stack.setCustomSpacing(12, after: field)
            for other in others.prefix(8) {
                let button = NSButton(title: other, target: self, action: #selector(same(_:)))
                button.bezelStyle = .accessoryBar
                stack.addArrangedSubview(button)
            }
        }
        view = stack
    }

    override func viewDidAppear() { view.window?.makeFirstResponder(field) }
    @objc private func save() { done(field.stringValue) }
    @objc private func same(_ sender: NSButton) { done(sender.title) }
}

/// A drawn mark as VoiceOver meets it.
private final class MarginButton: NSAccessibilityElement {
    private nonisolated(unsafe) let action: @MainActor () -> Void
    init(_ action: @escaping @MainActor () -> Void) { self.action = action; super.init() }
    override func accessibilityPerformPress() -> Bool {
        let action = action
        MainActor.assumeIsolated { action() }
        return true
    }
}
