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

    // MARK: Caret

    /// The system's own caret, with its soft blinking. AppKit makes it as tall as the line, whose air
    /// is all above the letters, so it seemed to float.
    let caret = NSTextInsertionIndicator(frame: .zero)
    /// Asked anew the indicator would begin to blink from the start.
    private(set) var isCaretShown = false { didSet { if isCaretShown != oldValue { caret.displayMode = isCaretShown ? .automatic : .hidden } } }
    private func placeCaret() {
        guard isEditable, shouldDrawInsertionPoint, selectedRange().length == 0, window?.isKeyWindow == true, window?.firstResponder === self,
              let rect = layout.caret(at: selectedRange().location, isUpstream: selectionAffinity == .upstream) else { return isCaretShown = false }
        if caret.superview == nil { caret.color = insertionPointColor; addSubview(caret) }
        let place = rect.offsetBy(dx: textContainerOrigin.x, dy: textContainerOrigin.y)
        if caret.frame != place { caret.frame = place }
        isCaretShown = true
    }
    public override func updateInsertionPointStateAndRestartTimer(_ restarts: Bool) {
        super.updateInsertionPointStateAndRestartTimer(restarts)
        placeCaret()
    }
    /// Only where dragged text would land. The caret is a view of its own.
    public override func drawInsertionPoint(in rect: NSRect, color: NSColor, turnedOn: Bool) {
        placeCaret()
        guard !isCaretShown || abs(rect.midX - caret.frame.midX) > 3 || !rect.intersects(caret.frame) else { return }
        super.drawInsertionPoint(in: rect, color: color, turnedOn: turnedOn)
    }
    // MARK: Search

    private var sought: [String] = []
    var found: [NSRange] { layout.found }
    /// Marks the words until others are searched for.
    func find(_ words: [String]) {
        sought = words
        findAgain()
    }
    private func findAgain() {
        let found = sought.isEmpty ? [] : MeetingSearch.places(sought, in: text)
        guard found != layout.found else { return }
        layout.found = found
        needsDisplay = true
    }
    /// Goes to a passage and to the first word found in it. False if it is not on this side.
    func reveal(_ block: String) -> Bool {
        derive()
        guard let whole = derived.paragraphs.first(where: { $0.tag.id == block })?.range, let container = textContainer, let scroll = enclosingScrollView else { return false }
        let place = found.first { NSIntersectionRange($0, whole).length > 0 } ?? NSRange(location: whole.location, length: 0)
        layout.ensureLayout(for: container)
        let clip = scroll.contentView, y = layout.boundingRect(forGlyphRange: layout.glyphRange(forCharacterRange: place, actualCharacterRange: nil), in: container).midY + textContainerOrigin.y
        // Where one reads, free of the buttons on top. From this view's own top: while the transcript
        // is away it grows upwards, so its frame need not begin at 0.
        clip.scroll(to: NSPoint(x: clip.bounds.minX, y: frame.minY + max(0, min(y - clip.bounds.height / 3, frame.height - clip.bounds.height))))
        scroll.reflectScrolledClipView(clip)
        return true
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
        layout.pointed = nil
        normalizing = true
        textStorage!.setAttributedString(model.load(document))
        normalizing = false
        derive()
        setSelectedRange(NSRange(location: 0, length: 0))
    }

    /// Tasks and decisions lead back to where they were said. Everything else only shows its time
    /// under the pointer: a page full of marks has none.
    private func findKeys() {
        var keys: [String: String] = [:], isDecided = false
        let people = Array(meta.people.values)
        for line in derived.paragraphs {
            let words = text.substring(with: line.range).trimmingCharacters(in: .whitespacesAndNewlines)
            switch line.tag.kind {
            case .heading: isDecided = ["Decisions", "Entscheidungen"].contains(words)
            case .todo where line.tag.start != nil, .bullet where isDecided && line.tag.start != nil: keys[line.tag.id] = KeyPhrase.find(in: words, people: people)
            default: break
            }
        }
        guard keys != layout.look.keys else { return }
        layout.look.keys = keys
        needsDisplay = true
    }

    private func derive() {
        refresh?.cancel()
        refresh = nil
        derived = model.derive(from: textStorage!, meta: meta)
        findAgain()
        guard form == .transcript else { return findKeys() }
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
        layout.side = side
        let inset = NSSize(width: side, height: form == .page ? (14 + 160) / 2 : 50)
        if textContainerInset != inset { textContainerInset = inset }
        if form == .transcript { first.frame = NSRect(x: 0, y: 0, width: bounds.width, height: textContainerOrigin.y); first.needsDisplay = true }
        fitTitle()
        placeCaret()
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
        return textContainerOrigin.y + (layout.extraLineFragmentRect.height > 0 ? layout.extraLineFragmentRect.minY : layout.usedRect(for: container).maxY)
    }

    public override func didChangeText() {
        endLastBlock()
        if form == .page { layout.pointed = nil; needsDisplay = true }
        normalize()
        super.didChangeText()
        clearPlayed()
        // At once: the marks would stand beside their words.
        findAgain()
        updateSlash()
        // Undo, or typing beside it: then the answer is part of the page like everything else.
        if trial != nil, !isTrialChange { endChange(keep: true) }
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
                if above == tag.id {
                    let whole = tag.id
                    tag = BlockTag(kind: tag.kind, person: tag.person)
                    // Half of a turn belongs to the same voice as the other half.
                    for index in meta.joined.indices where meta.joined[index].turns.contains(whole) { meta.joined[index].turns.append(tag.id) }
                }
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

    /// Text dropped behind everything has no break yet.
    private func endLastBlock() {
        guard text.length > 0, text.character(at: text.length - 1) != 10, let storage = textStorage else { return }
        let end = NSRange(location: text.length, length: 0)
        guard super.shouldChangeText(inRanges: [end as NSValue], replacementStrings: ["\n"]) else { return }
        storage.replaceCharacters(in: end, with: NSAttributedString(string: "\n", attributes: storage.attributes(at: text.length - 1, effectiveRange: nil)))
    }

    /// Whatever key it is, the last block keeps its break.
    public override func shouldChangeText(inRanges ranges: [NSValue], replacementStrings: [String]?) -> Bool {
        for (value, new) in zip(ranges, replacementStrings ?? []) {
            let range = value.rangeValue
            guard range.length > 0, NSMaxRange(range) == text.length, new.isEmpty else { continue }
            guard range.location > 0, text.character(at: range.location - 1) == 10 else { return false }
        }
        return super.shouldChangeText(inRanges: ranges, replacementStrings: replacementStrings)
    }

    /// The caret never stands behind the last break, and no selection takes it: that block stays one.
    public override func setSelectedRanges(_ ranges: [NSValue], affinity: NSSelectionAffinity, stillSelecting: Bool) {
        let last = max(0, text.length - 1)
        super.setSelectedRanges(ranges.map { value in
            let range = value.rangeValue, from = min(range.location, last)
            return NSRange(location: from, length: max(0, min(NSMaxRange(range), last) - from)) as NSValue
        }, affinity: affinity, stillSelecting: stillSelecting)
        updateSlash()
        if form == .page { needsDisplay = true }
        if stillSelecting { askButton.isHidden = true } else { placeAsk() }
    }

    /// Three clicks take the words of a block, not its break: typing must not swallow the next one.
    public override func selectionRange(forProposedRange range: NSRange, granularity: NSSelectionGranularity) -> NSRange {
        let whole = super.selectionRange(forProposedRange: range, granularity: granularity)
        guard granularity == .selectByParagraph, whole.length > 0, NSMaxRange(whole) <= text.length, text.character(at: NSMaxRange(whole) - 1) == 10 else { return whole }
        return NSRange(location: whole.location, length: whole.length - 1)
    }

    public override func setFrameSize(_ size: NSSize) {
        let isNew = size.width != frame.width
        super.setFrameSize(size)
        placeCaret()
        guard isNew, trial != nil else { return }
        placeAskBar()
        if shimmer.superview != nil, let trial { shimmer.frame = bounds; shimmer.show(over: rects(of: trial.range)) }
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

    public override var typingAttributes: [NSAttributedString.Key: Any] {
        get {
            guard storage != nil else { return super.typingAttributes }
            // What is typed belongs to its paragraph and to the turn it stands in.
            let present = super.typingAttributes
            guard text.length > 0, let tag = tag(at: paragraph(at: selectedRange().location).location) else { return present }
            return model.attributes(tag, origin: present[.origin] as? String)
        }
        set { super.typingAttributes = newValue }
    }

    // MARK: Keys

    /// macOS sends the same command for Return with and without Shift.
    private var isShiftDown = false
    public override func keyDown(with event: NSEvent) {
        isShiftDown = event.modifierFlags.contains(.shift)
        defer { isShiftDown = false }
        super.keyDown(with: event)
    }

    public override func insertNewline(_ sender: Any?) {
        if isShiftDown, slash == nil { return insertLineBreak(sender) }
        if let slash { return slash.choice.map(choose) ?? closeSlash() }
        let caret = selectedRange()
        guard caret.length == 0, let tag = tag(at: caret.location) else { return super.insertNewline(sender) }
        let whole = paragraph(at: caret.location), line = content(of: whole), isTask = tag.kind == .todo(done: false) || tag.kind == .todo(done: true)
        // Return on an empty point ends the list.
        if line.length == 0, tag.kind == .bullet || isTask { return become(.text, whole) }
        // At the beginning a new line comes above, and the block stays what it was, tick and time included.
        if caret.location == whole.location, line.length > 0, tag.kind != .title, tag.kind != .turn {
            let kind: BlockTag.Kind = tag.kind == .bullet ? .bullet : isTask ? .todo(done: false) : .text
            change(NSRange(location: caret.location, length: 0), to: NSAttributedString(string: "\n", attributes: model.attributes(BlockTag(kind: kind))), caret: caret.location + 1)
            return
        }
        switch tag.kind {
        case .turn, .title, .heading, .summary:
            guard caret.location == NSMaxRange(line) else { return super.insertNewline(sender) }
            // After what was said comes a note, not more of what was said.
            change(NSRange(location: NSMaxRange(whole), length: 0), to: NSAttributedString(string: "\n", attributes: model.attributes(BlockTag(kind: .text))), caret: NSMaxRange(whole))
        case .bullet, .todo, .text:
            super.insertNewline(sender)
            if tag.kind == .todo(done: true) { retag(paragraph(at: selectedRange().location)) { $0.with(kind: .todo(done: false)) } }
        }
    }

    /// Shift and Return: a new line in the same block.
    public override func insertLineBreak(_ sender: Any?) {
        guard let kind = tag(at: selectedRange().location)?.kind, kind != .turn, kind != .title else { return }
        insertText("\u{2028}", replacementRange: selectedRange())
    }
    public override func insertNewlineIgnoringFieldEditor(_ sender: Any?) { insertLineBreak(sender) }

    public override func insertTab(_ sender: Any?) { if let choice = slash?.choice { choose(choice) } }
    public override func insertBacktab(_ sender: Any?) {}
    public override func moveUp(_ sender: Any?) { if let slash { slash.step(-1) } else { super.moveUp(sender) } }
    public override func moveDown(_ sender: Any?) { if let slash { slash.step(1) } else { super.moveDown(sender) } }
    /// Escape would offer words to complete.
    public override func cancelOperation(_ sender: Any?) { closeSlash() }

    public override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard form == .page, window?.firstResponder === self, let kind = tag(at: selectedRange().location)?.kind else { return super.performKeyEquivalent(with: event) }
        let keys = event.modifierFlags.intersection([.command, .option, .control, .shift]), blocks = selectedBlocks
        if keys == .command, event.charactersIgnoringModifiers == "d" { duplicate(blocks); return true }
        if keys == .command, event.charactersIgnoringModifiers == "j" { if selectedRange().length < 2 { setSelectedRange(content(of: blocks)) }; askForChange(); return true }
        switch (keys, event.keyCode) {
        // As in Notes.
        case ([.command, .control], 126): shift(up: true)
        case ([.command, .control], 125): shift(up: false)
        case ([.command], 36) where kind == .todo(done: false) || kind == .todo(done: true): toggle(at: paragraph(at: selectedRange().location).location)
        case ([.command, .option], 29): become(.text, blocks)
        case ([.command, .option], 18): become(.heading, blocks)
        default: return super.performKeyEquivalent(with: event)
        }
        return true
    }

    /// The blocks the selection touches, whole.
    private var selectedBlocks: NSRange { text.paragraphRange(for: selectedRange()) }
    /// Of a grip inside a selection, all that is selected is meant.
    private func blocks(at block: Int) -> NSRange {
        let all = selectedBlocks, one = paragraph(at: block)
        return all.length > one.length && NSLocationInRange(one.location, all) ? all : one
    }

    func shift(up: Bool) {
        let blocks = selectedBlocks, selected = selectedRange()
        guard tag(at: blocks.location)?.kind != .title else { return }
        if up {
            guard blocks.location > 0 else { return }
            let above = paragraph(at: blocks.location - 1)
            guard tag(at: above.location)?.kind != .title else { return }
            move(blocks.location, before: above.location, length: blocks.length)
            setSelectedRange(NSRange(location: selected.location - above.length, length: selected.length))
        } else {
            guard NSMaxRange(blocks) < text.length else { return }
            let below = paragraph(at: NSMaxRange(blocks))
            move(blocks.location, before: NSMaxRange(below), length: blocks.length)
            setSelectedRange(NSRange(location: selected.location + below.length, length: selected.length))
        }
        scrollRangeToVisible(selectedRange())
    }

    func duplicate(_ blocks: NSRange) {
        guard tag(at: blocks.location)?.kind != .title else { return }
        let copy = NSMutableAttributedString(), caret = selectedRange()
        var at = blocks.location
        while at < NSMaxRange(blocks) {
            let one = paragraph(at: at)
            if let tag = tag(at: at) { copy.append(NSAttributedString(string: text.substring(with: one), attributes: model.attributes(tag.with(id: MeetingDocument.newID())))) }
            at = NSMaxRange(one)
        }
        breakUndoCoalescing()
        change(NSRange(location: NSMaxRange(blocks), length: 0), to: copy, caret: caret.location + blocks.length)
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

    public override func deleteForward(_ sender: Any?) {
        let caret = selectedRange()
        guard caret.length == 0, caret.location < text.length else { return super.deleteForward(sender) }
        let whole = paragraph(at: caret.location)
        // At the end of a line, before something that was said: it never becomes part of a note or of the title.
        guard caret.location == NSMaxRange(whole) - 1, NSMaxRange(whole) < text.length, tag(at: NSMaxRange(whole))?.kind == .turn, tag(at: whole.location)?.kind != .turn else { return super.deleteForward(sender) }
        if whole.location > 0, content(of: whole).length == 0 { super.deleteForward(sender) }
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
        guard let typed, typed.count == 1, !hasMarkedText(), slash == nil else { return }
        let caret = selectedRange().location, whole = paragraph(at: caret)
        guard let kind = tag(at: whole.location)?.kind, kind != .title, kind != .turn else { return }
        let start = text.substring(with: NSRange(location: whole.location, length: caret - whole.location))
        // The short forms people know from Markdown, in any block.
        let kinds: [String: BlockTag.Kind] = ["# ": .heading, "## ": .heading, "### ": .heading, "- ": .bullet, "* ": .bullet, "+ ": .bullet, "[] ": .todo(done: false), "[ ] ": .todo(done: false), "[x] ": .todo(done: true), "> ": .summary]
        if let new = kinds[start] { return turnLine(whole, into: new, removing: NSRange(location: 0, length: start.utf16.count)) }
        if typed == "/", start == "/" || start.dropLast().last?.isWhitespace == true { openSlash(at: caret - 1) }
    }

    /// Takes the short form away and changes the line in one step of undo.
    private func turnLine(_ whole: NSRange, into kind: BlockTag.Kind, removing short: NSRange) {
        guard let tag = tag(at: whole.location) else { return }
        breakUndoCoalescing()
        let rest = NSMutableAttributedString(attributedString: textStorage!.attributedSubstring(from: whole))
        rest.deleteCharacters(in: short)
        rest.addAttributes(model.attributes(tag.with(kind: kind)), range: NSRange(location: 0, length: rest.length))
        change(whole, to: rest, caret: whole.location + short.location)
    }

    // MARK: The choice after "/"

    private(set) var slash: SlashMenu?

    private func openSlash(at index: Int, isFromPlus: Bool = false) {
        let end = NSMaxRange(content(of: paragraph(at: index)))
        slash = SlashMenu(slash: index, tail: max(0, end - index - 1), isFromPlus: isFromPlus)
        slash?.onChoose = { [weak self] in self?.choose($0) }
        updateSlash()
    }

    /// What stands after the "/", as long as the caret is in it.
    private func query(_ slash: SlashMenu) -> NSRange? {
        guard slash.slash < text.length, text.character(at: slash.slash) == 47 else { return nil }
        let line = content(of: paragraph(at: slash.slash)), from = slash.slash + 1, to = NSMaxRange(line) - slash.tail, caret = selectedRange()
        guard to >= from, caret.location >= from, NSMaxRange(caret) <= to else { return nil }
        return NSRange(location: from, length: to - from)
    }

    private func updateSlash() {
        guard let slash else { return }
        guard let range = query(slash) else { return closeSlash() }
        let typed = text.substring(with: range), found = SlashMenu.found(typed)
        // "either / or" is no question, and neither is a sentence.
        if typed.first?.isWhitespace == true || (found.isEmpty && typed.contains(where: \.isWhitespace)) { return closeSlash() }
        slash.show(typed, below: firstRect(forCharacterRange: NSRange(location: slash.slash, length: 1), actualRange: nil), of: window)
        slash.connect()
    }

    private func closeSlash() {
        guard let slash else { return }
        self.slash = nil
        slash.close()
        // The plus had put the "/" there, so without a choice an empty line stays.
        guard slash.isFromPlus, slash.slash < text.length, text.substring(with: content(of: paragraph(at: slash.slash))) == "/" else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, slash.slash < text.length else { return }
            let line = content(of: paragraph(at: slash.slash))
            if text.substring(with: line) == "/" { change(line, to: NSAttributedString(string: "")) }
        }
    }

    func choose(_ choice: SlashMenu.Choice) {
        guard let slash, let range = query(slash) else { return closeSlash() }
        self.slash = nil
        slash.close()
        let whole = paragraph(at: slash.slash)
        turnLine(whole, into: choice.kind, removing: NSRange(location: slash.slash - whole.location, length: range.length + 1))
        window?.makeFirstResponder(self)
    }

    public override func resignFirstResponder() -> Bool {
        closeSlash()
        if form == .page { needsDisplay = true }
        return super.resignFirstResponder()
    }

    // MARK: Another way to say it

    /// Writes a passage again as somebody wishes. Without it there is no button.
    var onRewrite: ((_ passage: [MeetingDocument.Note], _ wish: String, _ refused: [MeetingDocument.Note]?) async throws -> [MeetingDocument.Note])?
    private(set) lazy var askButton = AskButton { [weak self] in self?.askForChange() }

    /// Under what is selected, where the bar will open, once the mouse is up; over the title there is nothing to say again.
    private func placeAsk() {
        let selected = selectedRange()
        guard canChange, window != nil else { return askButton.isHidden = true }
        if askButton.superview == nil { addSubview(askButton) }
        guard let last = rects(of: selected).last else { return askButton.isHidden = true }
        let size = askButton.fittingSize
        var at = NSPoint(x: min(last.minX, bounds.width - size.width - 12), y: last.maxY + 6)
        if at.y + size.height > bounds.height, let first = rects(of: selected).first { at.y = max(0, first.minY - size.height - 6) }
        askButton.frame = NSRect(origin: at, size: size)
        askButton.isHidden = false
    }

    /// The title is no passage, and neither is a line break.
    var canChange: Bool {
        guard form == .page, isEditable, onRewrite != nil, trial == nil, selectedRange().length > 1, let kind = tag(at: selectedRange().location)?.kind else { return false }
        return kind != .title && passage.notes.contains { !$0.text.allSatisfy(\.isWhitespace) }
    }

    /// Within one block the words that are selected, over several the whole blocks.
    var passage: (range: NSRange, notes: [MeetingDocument.Note]) {
        let selected = selectedRange(), all = selectedBlocks
        let isOne = paragraph(at: selected.location).length == all.length, range = isOne ? NSIntersectionRange(selected, content(of: all)) : all
        var out: [MeetingDocument.Note] = [], at = all.location
        while at < NSMaxRange(all) {
            let whole = paragraph(at: at), part = NSIntersectionRange(content(of: whole), range)
            if let tag = tag(at: at) {
                let kind: MeetingDocument.Note.Kind = switch tag.kind { case .title, .turn, .text: .text; case .heading: .heading; case .bullet: .bullet; case .todo(let done): .todo(done: done); case .summary: .summary }
                out.append(.init(id: tag.id, kind: kind, text: text.substring(with: part).replacing("\u{2028}", with: "\n"), start: tag.start))
            }
            at = NSMaxRange(whole)
        }
        return (range, out)
    }

    /// A passage somebody wants different: what it was, and what stands there for now.
    private struct Trial {
        var range: NSRange, before: String, old: NSAttributedString, length: Int, notes: [MeetingDocument.Note], bar: AskBar
        var answer: [MeetingDocument.Note] = [], wish = "", isApplied = false, work: Task<Void, Never>?
    }
    private var trial: Trial?, isTrialChange = false
    /// The mouse went down here.
    var onPress: (() -> Void)?
    private let shimmer = Shimmer()
    /// An answer stands in the page that nobody has kept yet.
    var isTrying: Bool { trial?.isApplied == true }
    var askBar: AskBar? { trial?.bar }

    func askForChange() {
        guard canChange, onRewrite != nil, trial == nil else { return }
        let (range, notes) = passage, bar = AskBar(hint: "Describe your change", wishes: MeetingRewrite.wishes)
        trial = Trial(range: range, before: text.substring(with: range), old: textStorage!.attributedSubstring(from: range), length: text.length, notes: notes, bar: bar)
        bar.onWish = { [weak self] in self?.write($0) }
        bar.onAnswer = { [weak self] in
            switch $0 {
            case .keep: self?.endChange(keep: true)
            case .discard: self?.endChange(keep: false)
            case .again: if let wish = self?.trial?.wish { self?.write(wish, again: true) }
            }
        }
        bar.onStop = { [weak self] in
            guard let self, let trial else { return }
            trial.work?.cancel()
            shimmer.removeFromSuperview()
            trial.bar.show(isTrying ? .written : .asking)
        }
        bar.onClose = { [weak self] in self?.endChange(keep: false) }
        bar.onSize = { [weak self] in self?.placeAskBar() }
        askButton.isHidden = true
        handle.isHidden = true
        addSubview(bar)
        placeAskBar()
        bar.arrive()
        bar.focus()
        bar.scrollToVisible(bar.bounds.insetBy(dx: 0, dy: -12))
    }

    private func rects(of range: NSRange) -> [NSRect] {
        var out: [NSRect] = []
        layout.enumerateEnclosingRects(forGlyphRange: layout.glyphRange(forCharacterRange: range, actualCharacterRange: nil), withinSelectedGlyphRange: NSRange(location: NSNotFound, length: 0), in: textContainer!) { rect, _ in
            out.append(rect.offsetBy(dx: self.textContainerOrigin.x, dy: self.textContainerOrigin.y))
        }
        return out
    }

    /// Right under the words, as wide as the text up to a point; above them where the page ends.
    private func placeAskBar() {
        guard let trial else { return }
        let lines = rects(of: trial.range), left = textContainerOrigin.x, width = min(520, bounds.width - 2 * left)
        guard let first = lines.first, let last = lines.last else { return }
        trial.bar.frame.size.width = max(280, width)
        let height = trial.bar.height
        var y = last.maxY + 8
        if y + height > bounds.height - 8, first.minY - height - 8 > 0 { y = first.minY - height - 8 }
        y = max(0, min(y, bounds.height - height - 8))
        trial.bar.frame = NSRect(x: left, y: y, width: max(280, width), height: height)
    }

    private func write(_ wish: String, again: Bool = false) {
        guard let trial, let onRewrite else { return }
        // A further wish goes on from the answer; another try starts from the words as they were.
        let from = again || trial.answer.isEmpty ? trial.notes : trial.answer
        let refused = again ? trial.answer : nil
        trial.bar.show(.writing)
        shimmer.frame = bounds
        addSubview(shimmer, positioned: .below, relativeTo: trial.bar)
        shimmer.show(over: rects(of: trial.range))
        self.trial?.work = Task { [weak self] in
            let out: Result<[MeetingDocument.Note], any Error>
            do { out = .success(try await onRewrite(from, again ? trial.wish : wish, refused)) } catch { out = .failure(error) }
            guard !Task.isCancelled, let self, self.trial != nil else { return }
            shimmer.removeFromSuperview()
            switch out {
            case .success(let answer): show(answer, wish)
            case .failure(let error) where error is CancellationError: trial.bar.show(isTrying ? .written : .asking)
            case .failure(let error): trial.bar.show(.failed((error as? LocalizedError)?.errorDescription ?? "That did not work out. Try it in other words."))
            }
        }
    }

    /// The answer in place of the words, tinted until somebody keeps it.
    private func show(_ answer: [MeetingDocument.Note], _ wish: String) {
        takeBack()
        guard var trial else { return }
        let before = text.length
        isTrialChange = true
        let isDone = replace(trial.range, was: trial.before, with: answer, of: trial.notes)
        isTrialChange = false
        guard isDone else { return trial.bar.show(.failed("The words have changed in the meantime.")) }
        (trial.answer, trial.wish, trial.isApplied) = (answer, wish, true)
        trial.range.length += text.length - before
        self.trial = trial
        setSelectedRange(NSRange(location: trial.range.location, length: 0))
        layout.addTemporaryAttribute(.backgroundColor, value: MeetingColors.accent.withAlphaComponent(0.13), forCharacterRange: trial.range)
        trial.bar.hasAnswer = true
        trial.bar.show(.written)
        trial.bar.focus()
        trial.bar.scrollToVisible(trial.bar.bounds.insetBy(dx: 0, dy: -12))
    }

    /// Puts back the words as they were. The answer can still be had with Redo.
    private func takeBack() {
        guard let trial, trial.isApplied else { return }
        isTrialChange = true
        let was = NSRange(location: trial.range.location, length: (trial.before as NSString).length)
        func isBack() -> Bool { NSMaxRange(was) <= text.length && text.length == trial.length && text.substring(with: was) == trial.before }
        undoManager?.undo()
        // Whatever else came onto the pile: the old words are what counts.
        if !isBack(), NSMaxRange(trial.range) <= text.length { change(trial.range, to: trial.old) }
        isTrialChange = false
        self.trial?.range = was
        trial.bar.hasAnswer = false
        self.trial?.isApplied = false
    }

    /// The end of it, with the answer or without. Clicking or typing elsewhere keeps it, as Undo does the rest.
    func endChange(keep: Bool) {
        guard let trial else { return }
        trial.work?.cancel()
        if !keep { takeBack() }
        let range = self.trial?.range ?? trial.range
        self.trial = nil
        shimmer.removeFromSuperview()
        trial.bar.removeFromSuperview()
        layout.removeTemporaryAttribute(.backgroundColor, forCharacterRange: NSRange(location: 0, length: text.length))
        window?.makeFirstResponder(self)
        if NSMaxRange(range) <= text.length { setSelectedRange(keep ? NSRange(location: NSMaxRange(range), length: 0) : range) }
        // What was typed before the bar opened waited to be saved.
        onChange?(document)
    }

    /// Takes an answer in one step of undo, if the passage is still what it was.
    @discardableResult
    func replace(_ range: NSRange, was: String, with answer: [MeetingDocument.Note], of old: [MeetingDocument.Note]) -> Bool {
        guard NSMaxRange(range) <= text.length, text.substring(with: range) == was, let first = answer.first else { return false }
        breakUndoCoalescing()
        undoManager?.beginUndoGrouping()
        defer { breakUndoCoalescing(); undoManager?.setActionName("Change"); undoManager?.endUndoGrouping() }
        window?.makeFirstResponder(self)
        if old.count == 1, answer.count == 1 {
            let new = first.text.replacing("\n", with: "\u{2028}")
            change(range, to: NSAttributedString(string: new, attributes: textStorage!.attributes(at: range.location, effectiveRange: nil)))
            setSelectedRange(NSRange(location: range.location, length: (new as NSString).length))
            return true
        }
        if old.count == 1 { setSelectedRange(range); paste(answer, isOwn: true); return true }
        let new = NSMutableAttributedString()
        for note in answer {
            let kind: BlockTag.Kind = switch note.kind { case .heading: .heading; case .text: .text; case .bullet: .bullet; case .todo(let done): .todo(done: done); case .summary: .summary }
            new.append(NSAttributedString(string: note.text.replacing("\n", with: "\u{2028}") + "\n", attributes: model.attributes(BlockTag(id: note.id, kind: kind, start: note.start))))
        }
        change(range, to: new)
        setSelectedRange(NSRange(location: range.location, length: new.length - 1))
        return true
    }

    public override func menu(for event: NSEvent) -> NSMenu? {
        let menu = super.menu(for: event)
        guard canChange else { return menu }
        let item = NSMenuItem(title: "Change…", action: #selector(changeFromMenu), keyEquivalent: "j")
        (item.target, item.image) = (self, NSImage(systemSymbolName: "sparkles", accessibilityDescription: nil))
        menu?.insertItem(item, at: 0)
        menu?.insertItem(.separator(), at: 1)
        return menu
    }
    @objc private func changeFromMenu() { askForChange() }

    // MARK: Plain text in

    public override var readablePasteboardTypes: [NSPasteboard.PasteboardType] { [.string] }
    public override func paste(_ sender: Any?) {
        guard form == .page, isEditable else { return pasteAsPlainText(sender) }
        paste(from: .general)
    }

    func paste(from board: NSPasteboard) {
        let line = content(of: paragraph(at: selectedRange().location))
        // Words within a line come as they are, with their spaces and signs. Dictation comes this way too.
        if board.data(forType: MeetingClipboard.type) == nil, let words = board.string(forType: .string), !words.contains(where: \.isNewline),
           line.length > 0 || MeetingClipboard.read(words).first?.kind ?? .text == .text {
            breakUndoCoalescing()
            insertText(words, replacementRange: selectedRange())
            return breakUndoCoalescing()
        }
        paste(MeetingClipboard.read(board, into: meta.id))
    }

    /// Puts blocks in: the first goes on with the line it comes into, the last takes the rest of it.
    func paste(_ notes: [MeetingDocument.Note], isOwn: Bool = false) {
        let selected = selectedRange()
        guard let first = notes.first, let last = notes.last, let tag = tag(at: selected.location) else { return }
        let from = paragraph(at: selected.location), to = paragraph(at: NSMaxRange(selected))
        let head = NSRange(location: from.location, length: selected.location - from.location), tail = NSRange(location: NSMaxRange(selected), length: NSMaxRange(content(of: to)) - NSMaxRange(selected))
        let isOpen = head.length == 0 && tag.kind != .title
        guard notes.count > 1 || (isOpen && tail.length == 0 && first.kind != .text) else { return insertText(first.text.replacing("\n", with: "\u{2028}"), replacementRange: selected) }
        func line(_ note: MeetingDocument.Note) -> NSMutableAttributedString {
            let kind: BlockTag.Kind = switch note.kind { case .heading: .heading; case .text: .text; case .bullet: .bullet; case .todo(let done): .todo(done: done); case .summary: .summary }
            return NSMutableAttributedString(string: note.text.replacing("\n", with: "\u{2028}") + "\n", attributes: model.attributes(isOwn ? BlockTag(id: note.id, kind: kind, start: note.start) : BlockTag(kind: kind, start: note.start)))
        }
        let new = NSMutableAttributedString()
        for note in notes { new.append(line(note)) }
        breakUndoCoalescing()
        defer { breakUndoCoalescing() }
        if isOpen, tail.length > 0, selected.length == 0 {
            // Before a block that stays as it is.
            change(NSRange(location: from.location, length: 0), to: new, caret: from.location + new.length - 1)
            return
        }
        let end = new.length - 1
        if tail.length > 0 { new.insert(NSAttributedString(string: text.substring(with: tail), attributes: new.attributes(at: max(0, end - (last.text.isEmpty ? 0 : 1)), effectiveRange: nil)), at: end) }
        if !isOpen {
            new.addAttributes(model.attributes(tag), range: NSRange(location: 0, length: (first.text as NSString).length + 1))
            new.insert(textStorage!.attributedSubstring(from: head), at: 0)
        }
        change(NSUnionRange(from, to), to: new, caret: from.location + (isOpen ? 0 : head.length) + end)
    }

    public override func copy(_ sender: Any?) {
        guard form == .page, selectedRange().length > 0 else { return super.copy(sender) }
        MeetingClipboard.write(selectedNotes, of: meta.id, to: .general)
    }
    public override func cut(_ sender: Any?) {
        guard form == .page, selectedRange().length > 0 else { return super.cut(sender) }
        copy(sender)
        insertText("", replacementRange: selectedRange())
    }

    /// What is selected, block by block; of the first and the last only the selected part.
    var selectedNotes: [MeetingDocument.Note] {
        let selected = selectedRange()
        var out: [MeetingDocument.Note] = [], at = paragraph(at: selected.location).location
        while at < NSMaxRange(selected) {
            let whole = paragraph(at: at), part = NSIntersectionRange(content(of: whole), selected)
            if let tag = tag(at: at) {
                let kind: MeetingDocument.Note.Kind = switch tag.kind { case .title, .heading: .heading; case .text, .turn: .text; case .bullet: .bullet; case .todo(let done): .todo(done: done); case .summary: .summary }
                out.append(.init(kind: kind, text: text.substring(with: part).replacing("\u{2028}", with: "\n"), start: tag.start))
            }
            at = NSMaxRange(whole)
        }
        return out
    }

    // MARK: The margin

    private func mark(at point: NSPoint) -> (mark: MeetingLayoutManager.Mark, rect: NSRect, index: Int)? {
        guard text.length > 0 else { return nil }
        let inside = NSPoint(x: point.x - textContainerOrigin.x, y: point.y - textContainerOrigin.y)
        let glyph = layout.glyphIndex(for: NSPoint(x: model.gutter + 30, y: inside.y), in: textContainer!)
        let start = paragraph(at: layout.characterIndexForGlyph(at: glyph)).location
        // Small marks, comfortable targets.
        return layout.marks(at: start).first { mark in
            // A time on the page is there only while it can be seen, and never where one clicks to write on.
            if form == .page, case .time = mark.mark { return layout.pointed?.paragraph == start && mark.rect.insetBy(dx: 0, dy: -4).contains(inside) }
            return mark.rect.insetBy(dx: -3, dy: -4).contains(inside)
        }
            .map { ($0.mark, $0.rect.offsetBy(dx: textContainerOrigin.x, dy: textContainerOrigin.y), start) }
    }

    public override func mouseDown(with event: NSEvent) {
        // Going on elsewhere keeps what stands there; Undo does the rest.
        onPress?()
        let wasAsking = trial != nil
        endChange(keep: isTrying)
        let point = convert(event.locationInWindow, from: nil)
        let hit = mark(at: point)
        guard let (mark, rect, index) = hit, !hit.isKey else {
            // Below everything a new line begins, as on paper.
            if form == .page, isEditable, event.clickCount == 1, text.length > 0, point.y > textEnd + 6 {
                window?.makeFirstResponder(self)
                return writeBelow()
            }
            super.mouseDown(with: event)
            if event.clickCount == 1, !wasAsking || form == .transcript { clicked(hit?.mark) }
            return
        }
        press(mark, rect, index)
    }

    /// After a plain click into the words. They can still be selected like all others.
    func clicked(_ mark: MeetingLayoutManager.Mark?) {
        guard selectedRange().length == 0 else { return }
        if case .key(let start) = mark { onPlay?(start) } else if let word = word(at: selectedRange().location) { onVisit?(word.start) }
    }

    func writeBelow() {
        let last = paragraph(at: text.length - 1)
        if content(of: last).length > 0 || last.location == 0 {
            change(NSRange(location: text.length, length: 0), to: NSAttributedString(string: "\n", attributes: model.attributes(BlockTag(kind: .text))))
        }
        setSelectedRange(NSRange(location: text.length - 1, length: 0))
    }

    private func press(_ mark: MeetingLayoutManager.Mark, _ rect: NSRect, _ index: Int) {
        switch mark {
        case .time(let start), .key(let start): onPlay?(start)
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
                // The time of the same line says it already.
                if case .key = mark { continue }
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
                case .key: break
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
        if over is NSTextField || over is NSTextView { return .iBeam }
        return over is VoiceLine || over is SlashList || (over as? NSButton)?.isEnabled == true ? .pointingHand : .arrow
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
        // By now it may know more turns than whoever asks.
        guard let index = meta.joined.firstIndex(where: { $0.person == one.person && $0.into == one.into }) else { return }
        let one = meta.joined[index]
        breakUndoCoalescing()
        undoManager?.beginUndoGrouping()
        derive()
        var people = meta.people, joined = meta.joined
        for line in derived.paragraphs where line.tag.person == one.into && one.turns.contains(line.tag.id) { retag(paragraph(at: line.range.location)) { $0.with(person: one.person) } }
        people[one.person] = one.name
        // Voices that had come to this one before are part of it again.
        for earlier in joined.indices where earlier < index && joined[earlier].into == one.into && !joined[earlier].turns.isEmpty && Set(joined[earlier].turns).isSubset(of: one.turns) { joined[earlier].into = one.person }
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
    /// Gives the notes in which the name is new; with `only`, no other notes are touched.
    @discardableResult
    func replaceName(_ old: String, with new: String, onlyFirst: Bool, only: Set<String>? = nil) -> [String] {
        let first = NSMaxRange(paragraph(at: 0))
        let had = Set(MeetingDocument.places(of: new, in: string).compactMap { tag(at: $0.location)?.id })
        var changed: Set<String> = []
        for place in MeetingDocument.places(of: old, in: string).reversed() where place.location >= first {
            guard !onlyFirst || paragraph(at: place.location).location == place.location, let id = tag(at: place.location)?.id, only?.contains(id) != false else { continue }
            changed.insert(id)
            change(place, to: NSAttributedString(string: new, attributes: textStorage!.attributes(at: place.location, effectiveRange: nil)))
        }
        return changed.subtracting(had).sorted()
    }

    /// Remembers with the voice that was joined last which notes got the other name.
    func joinedLast(changed notes: [String]) {
        guard !meta.joined.isEmpty, !notes.isEmpty else { return }
        meta.joined[meta.joined.count - 1].notes = notes
        derive()
    }

    // MARK: What clemii writes

    /// Adds notes below what is there, as one step that can be undone. What clemii wrote before
    /// makes room for it; what the person wrote stays.
    func add(_ notes: [MeetingDocument.Note], title: String? = nil) {
        guard form == .page, !notes.isEmpty else { return }
        breakUndoCoalescing()
        undoManager?.beginUndoGrouping()
        defer { undoManager?.endUndoGrouping() }
        let old = MeetingSummary.replaced(by: notes, in: document.notes ?? [])
        for start in starts.reversed() where tag(at: start).map({ old.contains($0.id) }) == true { delete(start) }
        if let title, let first = Optional(content(of: paragraph(at: 0))) { change(first, to: NSAttributedString(string: title, attributes: model.attributes(BlockTag(id: "title", kind: .title)))) }
        var writer = model
        var document = meta
        (document.title, document.notes) = ("", notes)
        // It begins with the break after its empty title, which now ends the line before.
        let text = NSMutableAttributedString(attributedString: writer.load(document))
        text.deleteCharacters(in: NSRange(location: 0, length: 1))
        // An empty line at the end was only a place to write.
        let last = paragraph(at: self.text.length - 1), isEmpty = last.location > 0 && content(of: last).length == 0
        change(isEmpty ? last : NSRange(location: self.text.length, length: 0), to: text)
        breakUndoCoalescing()
    }

    // MARK: The handle beside a block

    private let handle = BlockHandle()
    private var held: Int?

    private func hover(_ point: NSPoint) {
        guard text.length > 0, let container = textContainer, held == nil, trial == nil else { return }
        let inside = NSPoint(x: 1, y: point.y - textContainerOrigin.y)
        let start = paragraph(at: layout.characterIndexForGlyph(at: layout.glyphIndex(for: inside, in: container))).location
        guard inside.y > 0, inside.y < layout.usedRect(for: container).maxY + 8, let kind = tag(at: start)?.kind, kind != .title else { handle.isHidden = true; return self.point(at: nil) }
        self.point(at: (start, mark(at: point).isKey))
        let glyph = layout.glyphIndexForCharacter(at: start)
        let base = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil).minY + layout.location(forGlyphAt: glyph).y
        handle.block = start
        handle.frame = NSRect(x: textContainerOrigin.x - 54, y: textContainerOrigin.y + base - 20, width: 46, height: 28)
        handle.isHidden = false
    }

    /// Shows the time of the line under the pointer, and takes the one before away.
    private func point(at new: (paragraph: Int, isOnKey: Bool)?) {
        let old = layout.pointed
        guard old?.paragraph != new?.paragraph || old?.isOnKey != new?.isOnKey else { return }
        layout.pointed = new
        for at in Set([old, new].compactMap { $0?.paragraph }) where at < text.length {
            var rect = layout.boundingRect(forGlyphRange: layout.glyphRange(forCharacterRange: paragraph(at: at), actualCharacterRange: nil), in: textContainer!)
            (rect.origin.x, rect.size.width) = (0, bounds.width)
            setNeedsDisplay(rect.offsetBy(dx: 0, dy: textContainerOrigin.y).insetBy(dx: 0, dy: -6))
        }
    }

    public override func mouseExited(with event: NSEvent) {
        super.mouseExited(with: event)
        point(at: nil)
        if held == nil { handle.isHidden = true }
    }

    /// A new line below the block, with the choice of what it is.
    private func addBelow() {
        guard handle.block < text.length else { return }
        window?.makeFirstResponder(self)
        let whole = paragraph(at: handle.block), at = NSMaxRange(whole)
        change(NSRange(location: at, length: 0), to: NSAttributedString(string: "/\n", attributes: model.attributes(BlockTag(kind: .text))), caret: at + 1)
        handle.isHidden = true
        openSlash(at: at, isFromPlus: true)
    }

    /// Dragging moves the block, or all that are selected; a click without moving offers what else
    /// can be done. The block itself is under the pointer, near an edge the page goes on by itself,
    /// and Escape puts everything back.
    private func grip(_ event: NSEvent) {
        guard handle.block < text.length, let window else { return }
        let blocks = blocks(at: handle.block), from = event.locationInWindow, start = convert(from, from: nil)
        held = blocks.location
        let ghost = NSImageView()
        NSEvent.startPeriodicEvents(afterDelay: 0.1, withPeriod: 1.0 / 60)
        defer { NSEvent.stopPeriodicEvents(); ghost.removeFromSuperview(); held = nil; drop = nil }
        var target: Int?, last = event
        while let next = window.nextEvent(matching: [.leftMouseDragged, .leftMouseUp, .periodic, .keyDown]) {
            if next.type == .leftMouseUp { break }
            if next.type == .keyDown { if next.keyCode == 53 { return } else { continue } }
            if next.type == .leftMouseDragged { last = next }
            guard target != nil || abs(last.locationInWindow.y - from.y) > 4 else { continue }
            if target == nil, let picture = picture(of: blocks) {
                (ghost.image, ghost.frame, ghost.alphaValue) = (picture.image, picture.rect, 0.45)
                addSubview(ghost)
            }
            NSCursor.closedHand.set()
            autoscroll(with: last)
            let point = convert(last.locationInWindow, from: nil), place = nearest(point.y)
            if let size = ghost.image?.size { ghost.frame.origin = NSPoint(x: textContainerOrigin.x + (point.x - start.x), y: point.y - min(size.height, 28) / 2) }
            (target, drop) = (place.index, place.y)
        }
        if let target { move(blocks.location, before: target, length: blocks.length) } else { offer(blocks, event) }
    }

    private func picture(of blocks: NSRange) -> (image: NSImage, rect: NSRect)? {
        let glyphs = layout.glyphRange(forCharacterRange: blocks, actualCharacterRange: nil)
        var rect = layout.boundingRect(forGlyphRange: glyphs, in: textContainer!).offsetBy(dx: 0, dy: textContainerOrigin.y)
        (rect.origin.x, rect.size.width) = (textContainerOrigin.x, textContainer?.size.width ?? 0)
        rect.size.height = min(rect.height, 300)
        guard rect.width > 0, rect.height > 0, let image = bitmapImageRepForCachingDisplay(in: rect) else { return nil }
        cacheDisplay(in: rect, to: image)
        let out = NSImage(size: rect.size)
        out.addRepresentation(image)
        return (out, rect)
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

    /// Moves blocks in one step of undo.
    func move(_ block: Int, before target: Int, length: Int? = nil) {
        let one = NSRange(location: block, length: length ?? paragraph(at: block).length)
        guard target < one.location || target > NSMaxRange(one), tag(at: block)?.kind != .title else { return }
        let whole = NSUnionRange(one, NSRange(location: min(target, one.location), length: abs(target - one.location)))
        let moved = textStorage!.attributedSubstring(from: one), new = NSMutableAttributedString()
        if target < one.location {
            new.append(moved)
            new.append(textStorage!.attributedSubstring(from: NSRange(location: target, length: one.location - target)))
        } else {
            new.append(textStorage!.attributedSubstring(from: NSRange(location: NSMaxRange(one), length: target - NSMaxRange(one))))
            new.append(moved)
        }
        breakUndoCoalescing()
        change(whole, to: new)
        breakUndoCoalescing()
        handle.isHidden = true
    }

    private func offer(_ blocks: NSRange, _ event: NSEvent) {
        let menu = NSMenu()
        menu.addItem(.sectionHeader(title: "Turn Into"))
        for (index, choice) in SlashMenu.choices.enumerated() {
            let item = NSMenuItem(title: choice.title, action: #selector(turnBlock(_:)), keyEquivalent: "")
            item.image = NSImage(systemSymbolName: choice.symbol, accessibilityDescription: nil)
            (item.target, item.tag, item.representedObject) = (self, index, blocks as NSValue)
            item.state = tag(at: blocks.location)?.kind == choice.kind ? .on : .off
            menu.addItem(item)
        }
        menu.addItem(.separator())
        for (title, symbol, action, key) in [("Duplicate", "plus.square.on.square", #selector(duplicateBlock(_:)), "d"), ("Delete", "trash", #selector(deleteBlock(_:)), "")] {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            (item.target, item.representedObject, item.image) = (self, blocks as NSValue, NSImage(systemSymbolName: symbol, accessibilityDescription: nil))
            menu.addItem(item)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: handle.frame.minX, y: handle.frame.maxY + 4), in: self)
    }
    private func blocks(_ item: NSMenuItem) -> NSRange? {
        guard let range = (item.representedObject as? NSValue)?.rangeValue, NSMaxRange(range) <= text.length else { return nil }
        return range
    }
    @objc private func turnBlock(_ sender: NSMenuItem) {
        guard let blocks = blocks(sender) else { return }
        breakUndoCoalescing()
        become(SlashMenu.choices[sender.tag].kind, blocks)
    }
    @objc private func duplicateBlock(_ sender: NSMenuItem) { if let blocks = blocks(sender) { duplicate(blocks) } }
    @objc private func deleteBlock(_ sender: NSMenuItem) { if let blocks = blocks(sender) { delete(blocks.location, length: blocks.length) } }

    func delete(_ block: Int, length: Int? = nil) {
        guard block < text.length, tag(at: block)?.kind != .title else { return }
        breakUndoCoalescing()
        change(NSRange(location: block, length: length ?? paragraph(at: block).length), to: NSAttributedString(string: ""))
        breakUndoCoalescing()
        handle.isHidden = true
    }

    /// An empty block with the caret says what can be written there.
    private func drawHint() {
        guard form == .page, isEditable, window?.firstResponder === self, selectedRange().length == 0, text.length > 0, slash == nil else { return }
        let whole = paragraph(at: selectedRange().location)
        guard content(of: whole).length == 0, let tag = tag(at: whole.location) else { return }
        let hint = switch tag.kind { case .title: "Title"; case .heading: "Heading"; case .bullet: "List"; case .todo: "Task"; case .summary: "Highlight"; case .text: "Write, or press / to choose"; case .turn: "" }
        let glyph = layout.glyphIndexForCharacter(at: whole.location), line = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil), at = layout.location(forGlyphAt: glyph)
        let looks = model.attributes(tag), font = looks[.font] as? NSFont ?? .systemFont(ofSize: 15)
        (hint as NSString).draw(at: NSPoint(x: textContainerOrigin.x + line.minX + at.x + 2, y: textContainerOrigin.y + line.minY + at.y - font.ascender), withAttributes: [.font: font, .foregroundColor: NSColor.placeholderTextColor])
    }

    public override func draw(_ dirty: NSRect) {
        // It leaves only its column to draw in.
        NSGraphicsContext.saveGraphicsState()
        super.draw(dirty)
        NSGraphicsContext.restoreGraphicsState()
        layout.drawTimes(at: textContainerOrigin, in: dirty)
        drawHint()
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

/// "Change", under what is selected.
final class AskButton: NSView {
    private let action: () -> Void, button = HandButton(title: "Change", target: nil, action: nil)
    init(_ action: @escaping () -> Void) {
        self.action = action
        super.init(frame: .zero)
        wantsLayer = true
        (button.target, button.action, button.isBordered) = (self, #selector(press), false)
        (button.image, button.imagePosition) = (NSImage(systemSymbolName: "sparkles", accessibilityDescription: nil), .imageLeading)
        (button.font, button.contentTintColor) = (.systemFont(ofSize: 12.5, weight: .medium), .labelColor)
        button.symbolConfiguration = .init(pointSize: 12, weight: .medium)
        button.setAccessibilityLabel("Change what is selected")
        toolTip = "Change what is selected (⌘J)"
        button.setAccessibilityIdentifier("clemii.meeting.change")
        button.translatesAutoresizingMaskIntoConstraints = false
        addSubview(button)
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: topAnchor), button.bottomAnchor.constraint(equalTo: bottomAnchor), button.heightAnchor.constraint(equalToConstant: 28),
            button.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10), button.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
    override var wantsUpdateLayer: Bool { true }
    override func updateLayer() {
        guard let layer else { return }
        layer.backgroundColor = MeetingColors.card.cgColor
        layer.borderColor = NSColor.separatorColor.cgColor
        (layer.borderWidth, layer.cornerRadius, layer.cornerCurve, layer.masksToBounds) = (0.5, 9, .continuous, false)
        (layer.shadowOpacity, layer.shadowRadius, layer.shadowOffset) = (0.16, 7, CGSize(width: 0, height: -2))
    }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
    @objc private func press() { action() }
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

private extension Optional where Wrapped == (mark: MeetingLayoutManager.Mark, rect: NSRect, index: Int) {
    var isKey: Bool { if case .key = self?.mark { true } else { false } }
}
