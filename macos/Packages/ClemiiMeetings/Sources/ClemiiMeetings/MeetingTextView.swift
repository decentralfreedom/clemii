import AppKit

/// One side of a meeting, its page or its transcript: a single text, so selecting, finding and
/// undoing work across all of it, as in any Mac document. Each side changes only its own part of
/// the document; `MeetingPageController` puts the two together.
public final class MeetingTextView: NSTextView, @preconcurrency NSTextStorageDelegate {
    private var model: MeetingText
    let form: MeetingText.Form
    private var meta: MeetingDocument
    private(set) var derived: MeetingText.Derived
    private var normalizing = false
    private var touched: NSRange?
    private var refresh: Task<Void, Never>?
    private let layout: MeetingLayoutManager
    var played: NSRange? { layout.played }

    /// The page was changed by the person; called at a pause, not for every key.
    public var onChange: ((MeetingDocument) -> Void)?
    /// Something was typed; at once.
    var onEdit: (() -> Void)?
    public var onPlay: ((Double) -> Void)?
    /// The caret was put on a word by hand.
    public var onVisit: ((Double) -> Void)?

    /// A person was given a name here; without an answer only this side learns it.
    var onRename: ((_ person: String, _ name: String) -> Void)?
    /// Two voices are no longer the same person.
    var onSeparate: ((MeetingDocument.Joined) -> Void)?
    /// The names have changed, also by undo.
    var onPeople: (([String: String]) -> Void)?

    init(_ document: MeetingDocument, form: MeetingText.Form, subtitle: String = "") {
        self.form = form
        model = MeetingText(form)
        layout = MeetingLayoutManager(form)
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
        setAccessibilityIdentifier(form == .page ? "clemii.meeting.page" : "clemii.meeting.transcript")
        setAccessibilityLabel(form == .page ? "Meeting" : "Transcript")
        // The view keeps its storage alive through the layout manager's text storage.
        self.storage = storage
        show(document)
        storage.delegate = self
        if form == .transcript {
            first.paint = { [weak self] in guard let self else { return }; layout.drawFirst(at: textContainerOrigin) }
            addSubview(first)
        }
        if form == .page {
            handle.isHidden = true
            handle.onAdd = { [weak self] in self?.addBelow() }
            handle.onGrip = { [weak self] in self?.grip($0) }
            addSubview(handle)
        }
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
        guard form == .transcript else { return }
        layout.look.people = meta.people
        layout.look.order = derived.document.order
        // A transcript without times has none to show.
        layout.look.starts = !meta.hasTimes ? [:] : Dictionary(derived.paragraphs.compactMap { line in line.start.map { (line.tag.id, $0) } }) { first, _ in first }
        var before: String?, continued: Set<String> = []
        for block in derived.document.blocks {
            guard case .turn(let turn) = block else { before = nil; continue }
            if let person = turn.person, person == before { continued.insert(turn.id) }
            before = turn.person
        }
        layout.look.continued = continued
    }

    /// Who there is, which only the other side knows.
    func show(people: [String: String], order: [String: Int], joined: [MeetingDocument.Joined]) {
        meta.joined = joined
        guard layout.look.people != people || layout.look.order != order else { return }
        meta.people = people
        (layout.look.people, layout.look.order) = (people, order)
        fitTitle()
        needsDisplay = true
    }
    /// Files dropped on the page are transcripts, not text to insert.
    var onFiles: (([URL]) -> Void)? { didSet { updateDragTypeRegistration() } }
    /// Files and words, no pictures or fonts.
    public override func updateDragTypeRegistration() { registerForDraggedTypes([.fileURL, .string]) }
    private func files(_ drag: NSDraggingInfo) -> [URL] { onFiles == nil ? [] : TranscriptImport.files(drag) }
    public override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { files(sender).isEmpty ? super.draggingEntered(sender) : .copy }
    public override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { files(sender).isEmpty ? super.draggingUpdated(sender) : .copy }
    public override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool { files(sender).isEmpty ? super.prepareForDragOperation(sender) : true }
    public override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let files = files(sender)
        guard !files.isEmpty else { return super.performDragOperation(sender) }
        onFiles?(files)
        return true
    }

    // MARK: Room

    private let first = FirstLine()
    public override var needsDisplay: Bool { didSet { if needsDisplay, form == .transcript { first.needsDisplay = true } } }

    /// Under the people, for listening again.
    var playerRoom: CGFloat = 0
    /// Where the notes begin, also while there are none.
    var headBottom: CGFloat { textContainerOrigin.y + layout.headEnd + (playerRoom > 0 ? 14 + playerRoom : 0) }
    var playerTop: CGFloat { textContainerOrigin.y + layout.headEnd + 14 }
    public override var textContainerOrigin: NSPoint { NSPoint(x: textContainerInset.width, y: form == .page ? 14 : 44) }

    func setSide(_ side: CGFloat) {
        let inset = NSSize(width: side, height: form == .page ? (14 + 160) / 2 : 50)
        if textContainerInset != inset { textContainerInset = inset }
        if form == .transcript { first.frame = NSRect(x: 0, y: 0, width: bounds.width, height: textContainerOrigin.y); first.needsDisplay = true }
        fitTitle()
    }

    /// As many rows of people as there are need their place under the title.
    private func fitTitle() {
        guard form == .page, let storage = textStorage, storage.length > 0, let width = textContainer?.size.width, width > 0 else { return }
        let rows = MeetingLayoutManager.places(layout.look, width: width).last.map { $0.rect.maxY } ?? 0, room = 50 + (rows > 0 ? rows + 12 : 0) + playerRoom
        guard model.underTitle != room else { return }
        model.underTitle = room
        let first = paragraph(at: 0)
        guard let tag = tag(at: 0), tag.kind == .title, let style = model.attributes(tag)[.paragraphStyle] else { return }
        // Looks only: no step of undo, no change to save.
        normalizing = true
        storage.addAttribute(.paragraphStyle, value: style, range: first)
        normalizing = false
    }

    /// Where the last line ends, for what stands below it.
    var textEnd: CGFloat {
        guard let container = textContainer else { return 0 }
        layout.ensureLayout(for: container)
        return textContainerOrigin.y + layout.usedRect(for: container).maxY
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
            if at == 0, form == .page { tag = tag.kind == .title ? tag : BlockTag(id: "title", kind: .title) }
            else {
                if tag.kind == .title { tag = BlockTag(kind: .text) }
                if above == tag.id { tag = BlockTag(kind: tag.kind, person: tag.person) }
            }
            above = tag.id
            let font = model.attributes(tag)[.font] as? NSFont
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
        for run in runs where NSMaxRange(run.range) <= storage.length { storage.addAttributes(model.attributes(run.tag), range: run.range) }
        storage.endEditing()
        normalizing = false
    }

    private var text: NSString { string as NSString }
    private func paragraph(at index: Int) -> NSRange { text.paragraphRange(for: NSRange(location: min(index, text.length), length: 0)) }
    private func tag(at index: Int) -> BlockTag? {
        index >= 0 && index < text.length ? textStorage?.attribute(.block, at: index, effectiveRange: nil) as? BlockTag : nil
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
            if let tag = tag(at: at) { textStorage!.addAttributes(model.attributes(make(tag)), range: one) }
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
                return model.attributes(tag, origin: present[.origin] as? String)
            }
            let kind = tag(at: text.length - 1)?.kind
            let list = kind == .bullet || kind == .todo(done: false) || kind == .todo(done: true)
            return model.attributes(BlockTag(kind: list ? (kind == .bullet ? .bullet : .todo(done: false)) : .text))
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
        case .turn, .title, .heading, .summary:
            guard atEnd else { return tag.kind == .title ? () : super.insertNewline(sender) }
            // After what was said comes a note, not more of what was said.
            if whole.length > line.length {
                change(NSRange(location: NSMaxRange(whole), length: 0), to: NSAttributedString(string: "\n", attributes: model.attributes(BlockTag(kind: .text))), caret: NSMaxRange(whole))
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
        case .heading, .bullet, .todo, .summary: become(.text, whole)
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
        let kinds: [String: BlockTag.Kind] = ["# ": .heading, "- ": .bullet, "* ": .bullet, "[] ": .todo(done: false), "[ ] ": .todo(done: false), "> ": .summary]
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
        rest.addAttributes(model.attributes(tag.with(kind: kind)), range: NSRange(location: 0, length: rest.length))
        change(whole, to: rest, caret: whole.location)
    }

    // MARK: The choice after "/"

    static let choices: [(title: String, symbol: String, kind: BlockTag.Kind)] = [
        ("Text", "text.alignleft", .text), ("Heading", "textformat.size", .heading),
        ("List", "list.bullet", .bullet), ("Task", "checkmark.square", .todo(done: false)), ("Highlight", "text.badge.star", .summary),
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
        let glyph = layout.glyphIndex(for: NSPoint(x: model.gutter + 30, y: inside.y), in: textContainer!)
        let start = paragraph(at: layout.characterIndexForGlyph(at: glyph)).location
        // Small marks, comfortable targets.
        return layout.marks(at: start).first { $0.rect.insetBy(dx: -3, dy: -4).contains(inside) }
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
        let point = convert(event.locationInWindow, from: nil), over = window?.contentView?.hitTest(event.locationInWindow)
        // Under another part of the window it has no say.
        guard over === self || over?.isDescendant(of: self) == true else { return }
        if form == .page { hover(point) }
        cursor(at: point, over: over).set()
    }
    public override func cursorUpdate(with event: NSEvent) { mouseMoved(with: event) }
    // The text view would claim its whole area for the text cursor, buttons on it included.
    public override func resetCursorRects() {}

    /// The hand over everything that can be clicked, the arrow over what only stands there.
    func cursor(at point: NSPoint, over: NSView?) -> NSCursor {
        guard let over, over !== self else { return mark(at: point) == nil ? .iBeam : .pointingHand }
        if let handle = over as? BlockHandle { return handle.convert(point, from: self).x < 23 ? .pointingHand : .openHand }
        return over is VoiceLine || (over as? NSButton)?.isEnabled == true ? .pointingHand : .arrow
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
        let name = meta.people[person] ?? ""
        popover.contentViewController = PersonNameController(name: name, others: people(except: person), joined: meta.joined.filter { $0.into == person }) { [weak self, weak popover] choice in
            popover?.close()
            guard let self else { return }
            switch choice {
            case .name(let name): onRename?(person, name) ?? rename(person, to: name)
            // Whoever was clicked stays; the other voice comes to them.
            case .join(let other): onRename?(other, name) ?? rename(other, to: name)
            case .separate(let other): onSeparate?(other) ?? separate(other)
            }
        }
        popover.show(relativeTo: rect, of: self, preferredEdge: .maxX)
    }

    private func people(except person: String) -> [(key: String, name: String)] {
        if form == .page { return layout.look.listed.filter { $0 != person }.compactMap { key in meta.people[key].map { (key, $0) } } }
        var seen: Set<String> = [person]
        return derived.paragraphs.compactMap { line in
            guard let other = line.tag.person, seen.insert(other).inserted else { return nil }
            return meta.people[other].map { (other, $0) }
        }
    }

    /// Renames a person everywhere. A name somebody else has makes the two one person.
    public func rename(_ person: String, to name: String) {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, meta.people[person] != name else { return }
        breakUndoCoalescing()
        undoManager?.beginUndoGrouping()
        let same = meta.people.keys.sorted().first { $0 != person && meta.people[$0] == name }
        var people = meta.people, joined = meta.joined
        if let same {
            derive()
            let turns = derived.paragraphs.filter { $0.tag.person == person }.map(\.tag.id)
            // Those who had come to this voice go along.
            joined = joined.map { var one = $0; if one.into == person { one.into = same }; return one }
            joined.append(.init(person: person, name: people[person] ?? "", into: same, turns: turns))
            people[person] = nil
            for line in derived.paragraphs where line.tag.person == person { retag(paragraph(at: line.range.location)) { $0.with(person: same) } }
        } else { people[person] = name }
        setPeople(people, joined)
        undoManager?.setActionName("Rename")
        undoManager?.endUndoGrouping()
    }

    /// Makes a voice its own person again, with everything it had said.
    func separate(_ one: MeetingDocument.Joined) {
        guard let index = meta.joined.firstIndex(of: one) else { return }
        breakUndoCoalescing()
        undoManager?.beginUndoGrouping()
        derive()
        var people = meta.people, joined = meta.joined
        for line in derived.paragraphs where line.tag.person == one.into && one.turns.contains(line.tag.id) { retag(paragraph(at: line.range.location)) { $0.with(person: one.person) } }
        people[one.person] = one.name
        joined.remove(at: index)
        setPeople(people, joined)
        undoManager?.setActionName("Separate")
        undoManager?.endUndoGrouping()
    }

    private func setPeople(_ people: [String: String], _ joined: [MeetingDocument.Joined]) {
        let before = (meta.people, meta.joined)
        undoManager?.registerUndo(withTarget: self) { $0.setPeople(before.0, before.1) }
        (meta.people, meta.joined) = (people, joined)
        layout.look.people = people
        needsDisplay = true
        didChangeText()
        onPeople?(people)
    }

    /// Writes a person's new name into the notes. "Me" is also a word: only at the beginning it is a name.
    func replaceName(_ old: String, with new: String, onlyFirst: Bool) {
        let first = NSMaxRange(paragraph(at: 0))
        for place in MeetingDocument.places(of: old, in: string).reversed() where place.location >= first {
            guard !onlyFirst || paragraph(at: place.location).location == place.location else { continue }
            change(place, to: NSAttributedString(string: new, attributes: textStorage!.attributes(at: place.location, effectiveRange: nil)))
        }
    }

    // MARK: What clemii writes

    /// Adds notes below what is there, as one step that can be undone. What clemii wrote before
    /// makes room for it; what the person wrote stays.
    func add(_ notes: [MeetingDocument.Note], title: String? = nil) {
        guard form == .page, !notes.isEmpty else { return }
        breakUndoCoalescing()
        undoManager?.beginUndoGrouping()
        defer { undoManager?.endUndoGrouping() }
        if !MeetingSummary.written(notes).isEmpty {
            let old = MeetingSummary.written(document.notes ?? [])
            for start in starts.reversed() where tag(at: start).map({ old.contains($0.id) }) == true { delete(start) }
        }
        if let title, let first = Optional(content(of: paragraph(at: 0))) { change(first, to: NSAttributedString(string: title, attributes: model.attributes(BlockTag(id: "title", kind: .title)))) }
        var writer = model
        var document = meta
        (document.title, document.notes) = ("", notes)
        // It begins with the break after its empty title, which now ends the line before.
        let text = NSMutableAttributedString(attributedString: writer.load(document))
        if self.text.length > 0, let last = textStorage?.attributes(at: self.text.length - 1, effectiveRange: nil) { text.setAttributes(last, range: NSRange(location: 0, length: 1)) }
        change(NSRange(location: self.text.length, length: 0), to: text)
        breakUndoCoalescing()
    }

    // MARK: The handle beside a block

    private let handle = BlockHandle()
    private var held: Int?

    private func hover(_ point: NSPoint) {
        guard text.length > 0, let container = textContainer, held == nil else { return }
        let inside = NSPoint(x: 1, y: point.y - textContainerOrigin.y)
        let start = paragraph(at: layout.characterIndexForGlyph(at: layout.glyphIndex(for: inside, in: container))).location
        guard inside.y > 0, inside.y < layout.usedRect(for: container).maxY + 8, let kind = tag(at: start)?.kind, kind != .title else { handle.isHidden = true; return }
        let glyph = layout.glyphIndexForCharacter(at: start)
        let base = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil).minY + layout.location(forGlyphAt: glyph).y
        handle.block = start
        handle.frame = NSRect(x: textContainerOrigin.x - 54, y: textContainerOrigin.y + base - 20, width: 46, height: 28)
        handle.isHidden = false
    }

    public override func mouseExited(with event: NSEvent) {
        super.mouseExited(with: event)
        if held == nil { handle.isHidden = true }
    }

    /// A new line below the block, with the choice of what it is.
    private func addBelow() {
        guard handle.block < text.length else { return }
        window?.makeFirstResponder(self)
        let whole = paragraph(at: handle.block), line = content(of: whole), isLast = whole.length == line.length
        let new = NSMutableAttributedString(string: "/", attributes: model.attributes(BlockTag(kind: .text)))
        if isLast { new.insert(NSAttributedString(string: "\n", attributes: textStorage!.attributes(at: whole.location, effectiveRange: nil)), at: 0) }
        else { new.append(NSAttributedString(string: "\n", attributes: new.attributes(at: 0, effectiveRange: nil))) }
        let at = NSMaxRange(whole) + (isLast ? 1 : 0)
        change(NSRange(location: NSMaxRange(whole), length: 0), to: new, caret: at + 1)
        askForKind(paragraph(at: at))
        // Nothing chosen: an empty line to write on, not a stroke.
        let now = paragraph(at: at)
        if text.substring(with: content(of: now)) == "/" { change(content(of: now), to: NSAttributedString(string: ""), caret: at) }
    }

    /// Dragging moves the block; a click without moving offers what else can be done with it.
    private func grip(_ event: NSEvent) {
        guard handle.block < text.length, let window else { return }
        let block = handle.block, from = event.locationInWindow
        held = block
        defer { held = nil; drop = nil }
        var target: Int?
        while let next = window.nextEvent(matching: [.leftMouseDragged, .leftMouseUp]) {
            if next.type == .leftMouseUp { break }
            guard target != nil || abs(next.locationInWindow.y - from.y) > 4 else { continue }
            NSCursor.closedHand.set()
            autoscroll(with: next)
            let place = nearest(convert(next.locationInWindow, from: nil).y)
            (target, drop) = (place.index, place.y)
        }
        if let target { move(block, before: target) } else { offer(block, event) }
    }

    /// The line where a dragged block would land.
    private var drop: CGFloat? { didSet { if drop != oldValue { needsDisplay = true } } }

    private var starts: [Int] {
        var out: [Int] = [], at = 0
        while at < text.length { out.append(at); at = NSMaxRange(paragraph(at: at)) }
        return out
    }

    private func nearest(_ y: CGFloat) -> (index: Int, y: CGFloat) {
        var out: [(Int, CGFloat)] = []
        for start in starts where tag(at: start)?.kind != .title {
            let glyphs = layout.glyphRange(forCharacterRange: paragraph(at: start), actualCharacterRange: nil), rect = layout.boundingRect(forGlyphRange: glyphs, in: textContainer!)
            if out.isEmpty { out.append((start, rect.minY + textContainerOrigin.y)) }
            out.append((NSMaxRange(paragraph(at: start)), rect.maxY + textContainerOrigin.y))
        }
        return out.min { abs($0.1 - y) < abs($1.1 - y) } ?? (text.length, y)
    }

    /// Moves a block in one step of undo.
    func move(_ block: Int, before target: Int) {
        let one = paragraph(at: block)
        guard target < one.location || target > NSMaxRange(one), tag(at: block)?.kind != .title else { return }
        let whole = NSUnionRange(one, NSRange(location: min(target, one.location), length: abs(target - one.location)))
        func lines(_ range: NSRange) -> [NSAttributedString] {
            var out: [NSAttributedString] = [], at = range.location
            while at < NSMaxRange(range) {
                let line = paragraph(at: at), piece = NSMutableAttributedString(attributedString: textStorage!.attributedSubstring(from: line))
                if content(of: line).length == line.length { piece.append(NSAttributedString(string: "\n", attributes: piece.attributes(at: 0, effectiveRange: nil))) }
                out.append(piece)
                at = NSMaxRange(line)
            }
            return out
        }
        let moved = lines(one), rest = target < one.location ? lines(NSRange(location: target, length: one.location - target)) : lines(NSRange(location: NSMaxRange(one), length: target - NSMaxRange(one)))
        let new = NSMutableAttributedString()
        for line in target < one.location ? moved + rest : rest + moved { new.append(line) }
        // The last line of the page has no break.
        if NSMaxRange(whole) == text.length, text.character(at: text.length - 1) != 10 { new.deleteCharacters(in: NSRange(location: new.length - 1, length: 1)) }
        breakUndoCoalescing()
        change(whole, to: new)
        breakUndoCoalescing()
        handle.isHidden = true
    }

    private func offer(_ block: Int, _ event: NSEvent) {
        let menu = NSMenu(), whole = paragraph(at: block)
        menu.addItem(.sectionHeader(title: "Turn Into"))
        for (index, choice) in Self.choices.enumerated() {
            let item = NSMenuItem(title: choice.title, action: #selector(turnBlock(_:)), keyEquivalent: "")
            item.image = NSImage(systemSymbolName: choice.symbol, accessibilityDescription: nil)
            (item.target, item.tag, item.representedObject) = (self, index, block)
            item.state = tag(at: whole.location)?.kind == choice.kind ? .on : .off
            menu.addItem(item)
        }
        menu.addItem(.separator())
        let delete = NSMenuItem(title: "Delete", action: #selector(deleteBlock(_:)), keyEquivalent: "")
        (delete.target, delete.representedObject, delete.image) = (self, block, NSImage(systemSymbolName: "trash", accessibilityDescription: nil))
        menu.addItem(delete)
        menu.popUp(positioning: nil, at: NSPoint(x: handle.frame.minX, y: handle.frame.maxY + 4), in: self)
    }
    @objc private func turnBlock(_ sender: NSMenuItem) {
        guard let block = sender.representedObject as? Int, block < text.length else { return }
        breakUndoCoalescing()
        become(Self.choices[sender.tag].kind, paragraph(at: block))
    }
    @objc private func deleteBlock(_ sender: NSMenuItem) { if let block = sender.representedObject as? Int { delete(block) } }

    func delete(_ block: Int) {
        guard block < text.length, tag(at: block)?.kind != .title else { return }
        var range = paragraph(at: block)
        // The last line takes the break before it along.
        if content(of: range).length == range.length, range.location > 0 { range = NSRange(location: range.location - 1, length: range.length + 1) }
        breakUndoCoalescing()
        change(range, to: NSAttributedString(string: ""))
        breakUndoCoalescing()
        handle.isHidden = true
    }

    public override func draw(_ dirty: NSRect) {
        super.draw(dirty)
        if let drop {
            MeetingColors.accent.setFill()
            NSBezierPath(roundedRect: NSRect(x: textContainerOrigin.x, y: drop - 1.5, width: textContainer?.size.width ?? 0, height: 3), xRadius: 1.5, yRadius: 1.5).fill()
        }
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

/// The name and time of the first turn, above the text.
private final class FirstLine: NSView {
    var paint: () -> Void = {}
    override var isFlipped: Bool { true }
    override init(frame: NSRect) { super.init(frame: frame); clipsToBounds = true; setAccessibilityElement(false) }
    required init?(coder: NSCoder) { fatalError() }
    override func hitTest(_: NSPoint) -> NSView? { nil }
    override func draw(_ dirty: NSRect) { paint() }
}

/// "+" and a grip, beside the block under the pointer.
private final class BlockHandle: NSView {
    var block = 0, onAdd: () -> Void = {}, onGrip: (NSEvent) -> Void = { _ in }
    override var isFlipped: Bool { true }
    override init(frame: NSRect) {
        super.init(frame: frame)
        toolTip = "Click + to add below. Drag the dots to move, or click them for more."
        setAccessibilityElement(false)
    }
    required init?(coder: NSCoder) { fatalError() }
    override func draw(_ dirty: NSRect) {
        for (name, x) in [("plus", 0.0), ("circle.grid.2x3.fill", 23.0)] {
            let look = NSImage.SymbolConfiguration(pointSize: 13, weight: .medium).applying(.init(paletteColors: [.secondaryLabelColor]))
            guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(look) else { continue }
            image.draw(in: NSRect(x: x + 11.5 - image.size.width / 2, y: 14 - image.size.height / 2, width: image.size.width, height: image.size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
    }
    override func resetCursorRects() {
        addCursorRect(NSRect(x: 0, y: 0, width: 23, height: bounds.height), cursor: .pointingHand)
        addCursorRect(NSRect(x: 23, y: 0, width: 23, height: bounds.height), cursor: .openHand)
    }
    override func mouseDown(with event: NSEvent) { convert(event.locationInWindow, from: nil).x < 23 ? onAdd() : onGrip(event) }
}

/// A name, and which other voices are the same person. A tick joins them, taking it away separates them.
private final class PersonNameController: NSViewController {
    enum Choice { case name(String), join(String), separate(MeetingDocument.Joined) }
    private let name: String, others: [(key: String, name: String)], joined: [MeetingDocument.Joined], done: (Choice) -> Void
    private let field = NSTextField()

    init(name: String, others: [(key: String, name: String)], joined: [MeetingDocument.Joined], done: @escaping (Choice) -> Void) {
        (self.name, self.others, self.joined, self.done) = (name, others, joined, done)
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        field.stringValue = name
        field.font = .systemFont(ofSize: 15)
        field.setAccessibilityLabel("Name")
        field.target = self
        field.action = #selector(save)
        field.widthAnchor.constraint(equalToConstant: 210).isActive = true
        let stack = NSStackView(views: [field])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        stack.edgeInsets = NSEdgeInsets(top: 14, left: 14, bottom: 14, right: 14)
        let rest = others.prefix(8)
        if !joined.isEmpty || !rest.isEmpty {
            let label = NSTextField(labelWithString: "Same person")
            label.font = .systemFont(ofSize: 11, weight: .medium)
            label.textColor = .secondaryLabelColor
            stack.addArrangedSubview(label)
            stack.setCustomSpacing(14, after: field)
        }
        for (index, title) in (joined.map(\.name) + rest.map(\.name)).enumerated() {
            let box = HandButton(checkboxWithTitle: title, target: self, action: #selector(tick(_:)))
            (box.tag, box.state) = (index, index < joined.count ? .on : .off)
            stack.addArrangedSubview(box)
        }
        view = stack
    }

    override func viewDidAppear() { view.window?.makeFirstResponder(field) }
    @objc private func save() { done(.name(field.stringValue)) }
    @objc private func tick(_ box: NSButton) { done(box.tag < joined.count ? .separate(joined[box.tag]) : .join(others[box.tag - joined.count].key)) }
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
