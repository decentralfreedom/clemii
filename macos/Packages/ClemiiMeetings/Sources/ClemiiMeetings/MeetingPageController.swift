import AppKit

/// An open meeting: in the middle its page with the voices, the summary and what the person adds,
/// at the right what was said. There is one document; each side changes its own part of it.
public final class MeetingPageController: NSViewController {
    /// What stands on a page that has no summary yet.
    public enum Summary: Equatable { case none, offered, working, failed(String) }

    private var meta: MeetingDocument
    private let sound: [URL], save: @MainActor (MeetingDocument) -> Void
    public private(set) var page: MeetingTextView!
    public private(set) var transcript: MeetingTextView!
    private let scroll = NSScrollView(), side = NSView(), sideScroll = NSScrollView(), cover = MeetingCover(), player = MeetingPlayer()
    private lazy var button = PlayPill(target: self, action: #selector(togglePlay))
    private let offer = NSStackView(), offerButton = NSButton(), offerText = NSTextField(labelWithString: ""), spinner = NSProgressIndicator()
    private var pageEnd: NSLayoutConstraint!, sideStart: NSLayoutConstraint!
    private var link: CADisplayLink?
    private var changed = false
    private var now = 0.0

    public var onSummarise: (() -> Void)?
    /// The person's choice; a narrow window lets the transcript stand over the page.
    public private(set) var isTranscriptShown = true
    private static let sideWidth: CGFloat = 344, narrow: CGFloat = 760

    /// `save` is called at a pause and once more when the page closes.
    public init(_ document: MeetingDocument, sound: [URL], save: @escaping @MainActor (MeetingDocument) -> Void) {
        meta = document
        self.sound = sound
        self.save = save
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    /// The document as it stands now, both sides of it.
    public var document: MeetingDocument { joined(page.document, transcript.document) }

    private func joined(_ page: MeetingDocument, _ said: MeetingDocument) -> MeetingDocument {
        var document = meta
        (document.title, document.notes) = (page.title, page.notes)
        (document.blocks, document.people) = (said.blocks, said.people)
        return document
    }

    static func subtitle(_ document: MeetingDocument) -> String {
        let date = MeetingStore.date(document.created).map { $0.formatted(.dateTime.weekday(.wide).day().month(.wide).hour().minute()) }
        return [date, length(document.seconds)].compactMap(\.self).joined(separator: "  ·  ")
    }
    static func length(_ seconds: Double) -> String {
        let units: Set<Duration.UnitsFormatStyle.Unit> = seconds < 60 ? [.seconds] : [.hours, .minutes]
        return Duration.seconds(max(1, seconds.rounded())).formatted(.units(allowed: units, width: .abbreviated))
    }

    public override func loadView() {
        page = MeetingTextView(meta, form: .page, subtitle: Self.subtitle(meta))
        transcript = MeetingTextView(meta, form: .transcript)
        for (view, scroll) in [(page!, scroll), (transcript!, sideScroll)] {
            view.autoresizingMask = [.width]
            view.onChange = { [weak self] _ in self?.changedAtPause() }
            view.onEdit = { [weak self] in self?.changed = true; self?.placeOffer() }
            view.onPlay = { [weak self] time in self?.seek(time); self?.play() }
            view.onRename = { [weak self] in self?.rename($0, to: $1) }
            scroll.documentView = view
            scroll.hasVerticalScroller = true
            scroll.autohidesScrollers = true
            scroll.backgroundColor = .textBackgroundColor
            scroll.automaticallyAdjustsContentInsets = false
        }
        transcript.onVisit = { [weak self] time in if self?.player.isPlaying == false { self?.seek(time, mark: false) } }
        transcript.onPeople = { [weak self] _ in self?.showPeople() }

        // The picture belongs to the page and scrolls with it.
        page.headroom = meta.turns.isEmpty ? 0 : 196
        cover.isHidden = meta.turns.isEmpty
        cover.seconds = meta.seconds
        cover.onSeek = { [weak self] in self?.seek($0) }
        button.isHidden = true
        page.addSubview(cover)
        page.addSubview(button)

        offerButton.bezelStyle = .rounded
        offerButton.controlSize = .large
        offerButton.title = "Summarise"
        offerButton.image = NSImage(systemSymbolName: "sparkles", accessibilityDescription: nil)
        offerButton.imagePosition = .imageLeading
        offerButton.target = self
        offerButton.action = #selector(summarise)
        offerButton.setAccessibilityIdentifier("clemii.meeting.summarise")
        offerText.font = .systemFont(ofSize: 14)
        offerText.textColor = .secondaryLabelColor
        spinner.style = .spinning
        spinner.controlSize = .small
        offer.setViews([spinner, offerButton, offerText], in: .leading)
        offer.spacing = 10
        offer.isHidden = true
        page.addSubview(offer)

        let title = NSTextField(labelWithString: "Transcript"), hint = NSTextField(labelWithString: "Click words to correct them, or a name to change it.")
        title.font = .systemFont(ofSize: 15, weight: .semibold)
        hint.font = .systemFont(ofSize: 12)
        hint.textColor = .secondaryLabelColor
        hint.lineBreakMode = .byTruncatingTail
        func small(_ symbol: String, _ name: String, _ action: Selector) -> NSButton {
            let button = NSButton(image: NSImage(systemSymbolName: symbol, accessibilityDescription: name)!, target: self, action: action)
            button.isBordered = false
            button.contentTintColor = .secondaryLabelColor
            button.symbolConfiguration = .init(pointSize: 13, weight: .medium)
            button.toolTip = name
            button.widthAnchor.constraint(equalToConstant: 28).isActive = true
            return button
        }
        let bar = NSStackView(views: [title, NSView(), small("doc.on.doc", "Copy transcript", #selector(copyTranscript)), small("xmark", "Close transcript", #selector(toggleTranscript))])
        bar.spacing = 4
        let line = NSBox()
        line.boxType = .separator
        side.wantsLayer = true
        for view in [bar, hint, sideScroll, line] {
            view.translatesAutoresizingMaskIntoConstraints = false
            side.addSubview(view)
        }

        let root = PageRoot()
        root.onLayout = { [weak self] in self?.arrange() }
        for view in [scroll, side] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        pageEnd = scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor)
        sideStart = side.leadingAnchor.constraint(equalTo: root.trailingAnchor, constant: -Self.sideWidth)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: root.topAnchor), scroll.bottomAnchor.constraint(equalTo: root.bottomAnchor), scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor), pageEnd,
            side.topAnchor.constraint(equalTo: root.topAnchor), side.bottomAnchor.constraint(equalTo: root.bottomAnchor), sideStart, side.widthAnchor.constraint(equalToConstant: Self.sideWidth),
            line.leadingAnchor.constraint(equalTo: side.leadingAnchor), line.topAnchor.constraint(equalTo: side.topAnchor), line.bottomAnchor.constraint(equalTo: side.bottomAnchor), line.widthAnchor.constraint(equalToConstant: 1),
            bar.topAnchor.constraint(equalTo: side.topAnchor, constant: 14), bar.leadingAnchor.constraint(equalTo: side.leadingAnchor, constant: 18), bar.trailingAnchor.constraint(equalTo: side.trailingAnchor, constant: -10),
            hint.topAnchor.constraint(equalTo: bar.bottomAnchor, constant: 4), hint.leadingAnchor.constraint(equalTo: side.leadingAnchor, constant: 18), hint.trailingAnchor.constraint(equalTo: side.trailingAnchor, constant: -14),
            sideScroll.topAnchor.constraint(equalTo: hint.bottomAnchor, constant: 8), sideScroll.bottomAnchor.constraint(equalTo: side.bottomAnchor), sideScroll.leadingAnchor.constraint(equalTo: line.trailingAnchor), sideScroll.trailingAnchor.constraint(equalTo: side.trailingAnchor),
        ])
        view = root
        isTranscriptShown = !meta.turns.isEmpty
        side.isHidden = !isTranscriptShown
        showPeople()
        showVoices()
        showButton()
    }

    /// Tells its controller when it has a new size, also when only the view was resized.
    private final class PageRoot: NSView {
        var onLayout: () -> Void = {}
        override func layout() { super.layout(); onLayout() }
        override func updateLayer() { layer?.backgroundColor = NSColor.textBackgroundColor.cgColor }
        override var wantsUpdateLayer: Bool { true }
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        player.onEnd = { [weak self] in self?.pause(); self?.seek(0, mark: false) }
        Task { [weak self, sound] in
            async let levels = MeetingLevels.read(sound)
            guard let self else { return }
            await player.load(sound)
            button.isHidden = !player.isReady
            if player.isReady { cover.seconds = max(meta.seconds, player.seconds) }
            showButton()
            let heard = await levels
            cover.levels = heard
            transcript.levels = heard
        }
    }

    private func arrange() {
        let width = view.bounds.width, isBeside = isTranscriptShown && width >= Self.narrow
        let end = isBeside ? -Self.sideWidth : 0
        pageEnd.constant = end
        // The scroll views inside get their size only now.
        for part in [scroll, side] { part.layoutSubtreeIfNeeded() }
        side.layer?.backgroundColor = view.effectiveAppearance.performed { NSColor.textBackgroundColor.cgColor }
        // Over the page it needs to stand out from it.
        side.shadow = isBeside ? nil : NSShadow()
        side.layer?.shadowOpacity = isBeside ? 0 : 0.18
        side.layer?.shadowRadius = 18

        fit(page, scroll)
        // A line of text that is comfortable to read, in the middle of whatever width there is.
        let side = max(62, (scroll.contentSize.width - 720) / 2)
        page.setSide(side)
        fit(transcript, sideScroll)
        transcript.setSide(14)
        cover.side = side
        cover.frame = NSRect(x: 0, y: 0, width: page.bounds.width, height: page.headroom)
        placeButton()
        placeOffer()
    }

    private func fit(_ text: MeetingTextView, _ scroll: NSScrollView) {
        text.minSize = scroll.contentSize
        if text.frame.width != scroll.contentSize.width { text.setFrameSize(NSSize(width: scroll.contentSize.width, height: text.frame.height)) }
    }

    private func placeButton() {
        button.frame = NSRect(origin: NSPoint(x: cover.side, y: page.headroom - 20), size: button.intrinsicContentSize)
    }

    public override func viewWillDisappear() {
        super.viewWillDisappear()
        pause()
        flush()
    }

    private func changedAtPause() {
        guard changed else { return }
        showVoices()
        showPeople()
        flush()
    }

    /// Saves what was typed since the last pause, on both sides at once.
    public func flush() {
        guard changed else { return }
        changed = false
        meta = document
        save(meta)
    }

    // MARK: People

    /// One step of undo for the transcript and the notes together.
    private func rename(_ person: String, to name: String) {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let old = transcript.document.people[person], !name.isEmpty, old != name else { return }
        let undo = view.window?.undoManager
        undo?.beginUndoGrouping()
        transcript.rename(person, to: name)
        page.replaceName(old, with: name, onlyFirst: person == MeetingWriter.me)
        undo?.setActionName("Rename")
        undo?.endUndoGrouping()
    }

    private func showPeople() {
        let said = transcript.document
        page.show(people: said.people, order: said.order)
        placeOffer()
    }

    // MARK: The summary

    public private(set) var summary = Summary.none
    public func show(_ summary: Summary) {
        loadViewIfNeeded()
        self.summary = summary
        placeOffer()
    }

    /// Adds what clemii wrote below what is there already, and gives a meeting without a name of its own one.
    public func add(_ notes: [MeetingDocument.Note], title: String?) {
        summary = .none
        page.add(notes, title: title)
        placeOffer()
        flush()
    }

    @objc private func summarise() { onSummarise?() }

    private func placeOffer() {
        guard page != nil else { return }
        let isEmpty = page.string.dropFirst(page.derived.paragraphs.first?.range.length ?? 0).allSatisfy(\.isWhitespace)
        let text: String? = switch summary {
        case .none: nil
        case .offered: ""
        case .working: "Writing the summary"
        case .failed(let why): why
        }
        offer.isHidden = text == nil || summary == .offered && !isEmpty
        guard !offer.isHidden else { return }
        offerText.stringValue = text ?? ""
        offerText.isHidden = text?.isEmpty != false
        let isWorking = summary == .working
        spinner.isHidden = !isWorking
        isWorking ? spinner.startAnimation(nil) : spinner.stopAnimation(nil)
        offerButton.isHidden = isWorking
        let size = offer.fittingSize
        offer.frame = NSRect(x: page.textContainerOrigin.x, y: page.textEnd + 14, width: min(size.width, page.bounds.width - 2 * page.textContainerOrigin.x), height: size.height)
    }

    // MARK: The transcript

    @objc public func toggleTranscript() {
        isTranscriptShown.toggle()
        side.isHidden = !isTranscriptShown
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
    }

    @objc private func copyTranscript() {
        var said = document
        said.notes = nil
        copy(said.plainText)
    }
    private func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    private func showVoices() {
        let said = transcript.derived.document, order = said.order
        var pieces: [MeetingCover.Piece] = []
        for turn in said.turns {
            guard let first = turn.words.first, let last = turn.words.last else { continue }
            let number = turn.person.flatMap { order[$0] } ?? 0
            // A breath is no gap: what one person says in a row is one piece.
            if let before = pieces.last, before.person == number, first.start - before.end < max(1.5, cover.seconds / 300) {
                pieces[pieces.count - 1] = .init(start: before.start, end: max(before.end, last.end), person: number)
            } else { pieces.append(.init(start: first.start, end: last.end, person: number)) }
        }
        cover.pieces = pieces
    }

    // MARK: Playing

    @objc public func togglePlay() { player.isPlaying ? pause() : play() }

    private func play() {
        guard player.isReady else { return }
        if now >= player.seconds - 0.2 { seek(0) }
        player.play()
        showButton()
        // Runs with the screen, and only while something is heard.
        link?.invalidate()
        link = view.displayLink(target: self, selector: #selector(tick))
        link?.add(to: .main, forMode: .common)
    }

    private func pause() {
        player.pause()
        link?.invalidate()
        link = nil
        showButton()
    }

    @objc private func tick() { show(player.time) }

    func seek(_ seconds: Double, mark: Bool = true) {
        let seconds = min(max(0, seconds), cover.seconds)
        player.seek(seconds)
        show(seconds, mark: mark)
    }

    private func show(_ seconds: Double, mark: Bool = true) {
        let second = Int(seconds) != Int(now)
        now = seconds
        cover.now = seconds
        if second { showButton() }
        transcript.mark(mark ? seconds : nil, follow: isTranscriptShown)
    }

    private func showButton() {
        let playing = player.isPlaying, isAtStart = !playing && now <= 0
        button.image = NSImage(systemSymbolName: playing ? "pause.fill" : "play.fill", accessibilityDescription: nil)
        button.title = isAtStart ? "  Play recording" : "  \(MeetingDocument.clock(now)) / \(MeetingDocument.clock(cover.seconds))"
        button.setAccessibilityLabel(playing ? "Pause" : "Play recording")
        placeButton()
    }

    // MARK: Taking it along

    /// Offers the ways to take the meeting along, below `sender`.
    public func share(from sender: NSView) {
        let menu = NSMenu()
        for (title, action) in [("Copy Text", #selector(copyText)), ("Save as Markdown…", #selector(saveMarkdown)), ("Save as Text with Times…", #selector(saveText))] {
            menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = self
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.isFlipped ? sender.bounds.maxY + 6 : -6), in: sender)
    }

    @objc private func copyText() {
        copy(document.plainText)
    }
    @objc private func saveMarkdown() { let document = document; write(document.markdown, named: "\(document.title).md") }
    @objc private func saveText() { let document = document; write(document.timedText, named: "\(document.title).txt") }

    private func write(_ text: String, named name: String) {
        guard let window = view.window else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name.replacingOccurrences(of: "/", with: "-")
        panel.beginSheetModal(for: window) { answer in
            guard answer == .OK, let file = panel.url else { return }
            do { try Data(text.utf8).write(to: file, options: .atomic) } catch { NSAlert(error: error).beginSheetModal(for: window) }
        }
    }
}

private extension NSAppearance {
    /// Colours that depend on light and dark, as this appearance has them.
    func performed<T>(_ body: () -> T) -> T {
        var out: T!
        performAsCurrentDrawingAppearance { out = body() }
        return out
    }
}
