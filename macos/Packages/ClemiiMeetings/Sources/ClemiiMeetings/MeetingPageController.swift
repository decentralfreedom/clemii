import AppKit

/// The free strip on top moves the window, as a title bar does.
private final class WindowStrip: NSView {
    override func draw(_ dirty: NSRect) { NSColor.textBackgroundColor.setFill(); bounds.fill() }
    override func mouseDown(with event: NSEvent) { event.clickCount == 2 ? window?.performZoom(nil) : window?.performDrag(with: event) }
}

/// An open meeting: in the middle its page with the summary and what the person adds,
/// at the right what was said. There is one document; each side changes its own part of it.
public final class MeetingPageController: NSViewController {
    /// What a page says about its summary. It is never asked for: it comes by itself.
    public enum Summary: Equatable { case none, working, failed(String), undecided(String) }

    private var meta: MeetingDocument
    private let sound: [URL], save: @MainActor (MeetingDocument) -> Void
    public private(set) var page: MeetingTextView!
    public private(set) var transcript: MeetingTextView!
    private let scroll = NSScrollView(), side = NSView(), sideScroll = NSScrollView(), player = MeetingPlayer()
    private(set) lazy var bar = PlayerBar(target: self, action: #selector(togglePlay))
    private var voices: VoiceLine { bar.voices }
    private let offer = NSStackView(), offerButton = HandButton(), offerText = NSTextField(labelWithString: ""), spinner = NSProgressIndicator()
    private var pageEnd: NSLayoutConstraint!, sideStart: NSLayoutConstraint!
    private var link: CADisplayLink?
    private var changed = false
    private var now = 0.0

    /// Asked for a summary, with what matters most to the person if they said so.
    public var onSummarise: ((String?) -> Void)?
    /// Asked who sums up, and how. The page itself never says it: what counts is the summary.
    public var onSettings: (() -> Void)?
    /// The model on this Mac, for a passage that should be different.
    /// How many letters the model behind `onAsk` takes in at once.
    public var room: () -> Int = { MeetingSummary.partLength }
    public var onAsk: MeetingRewrite.Ask? { didSet { if isViewLoaded { connect() } } }
    private func connect() {
        guard let onAsk else { return page.onRewrite = nil }
        page.onRewrite = { [weak self] passage, wish, refused in
            guard let self else { throw CancellationError() }
            return try await MeetingRewrite.write(passage, wish: wish, instead: refused, of: document, room: room(), ask: onAsk)
        }
    }
    /// Transcripts dropped on the page.
    public var onFiles: (([URL]) -> Void)?

    private lazy var share = QuietButton("square.and.arrow.up", "Share", size: 14, target: self, action: #selector(showShare))
    private lazy var sparkle = QuietButton("sparkles", "Summary", size: 14, target: self, action: #selector(showSparkle))
    /// All that belongs to the page stands together at its left edge: share, summary, pause, what goes on.
    private let tools = NSStackView()
    private lazy var toggle = QuietButton("sidebar.right", "Transcript", size: 14, target: self, action: #selector(toggleTranscript))
    /// Out of sight while it plays, the player leaves a button in the free strip on top, beside the others.
    private(set) lazy var mini = QuietButton("pause.fill", "Pause", target: self, action: #selector(togglePlay))
    private let news = NSStackView(), newsText = NSTextField(labelWithString: "Updating the summary"), newsSpinner = NSProgressIndicator()

    /// Beside the page the choice holds for every meeting. Over the page, in a narrow window, it would
    /// hide the notes of the next one, so there it is asked for each time.
    public var isTranscriptShown: Bool { !meta.turns.isEmpty && (isBeside ? isLed || defaults.object(forKey: Self.shown) as? Bool ?? true : isOver) }
    /// Opened by a click on key words, until it is closed: no answer to whether one wants to see it always.
    private var isLed = false, onShown: (() -> Void)?
    private var isBeside: Bool { view.bounds.width >= Self.narrow }
    private var isOver = false
    static let shown = "meetings.showsTranscript"
    var defaults = UserDefaults.standard
    /// From 0, away, to 1, there. In between it slides.
    private var openness: CGFloat = 0, slide: CADisplayLink?, slideFrom: (openness: CGFloat, time: CFTimeInterval) = (0, 0)
    /// Free of text at the top, for the buttons and to move the window.
    private static let head: CGFloat = 46
    private static let sideWidth: CGFloat = 340, narrow: CGFloat = 760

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
        (document.blocks, document.people, document.joined) = (said.blocks, said.people, said.joined)
        return document
    }

    static func subtitle(_ document: MeetingDocument) -> String {
        let date = MeetingStore.date(document.created).map { $0.formatted(.dateTime.weekday(.wide).day().month(.wide).hour().minute()) }
        return [date, document.hasTimes ? length(document.seconds) : nil].compactMap(\.self).joined(separator: "  ·  ")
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
            view.onEdit = { [weak self] in self?.changed = true; self?.placeBar(); self?.placeOffer() }
            view.onPlay = { [weak self] time in
                guard let self else { return }
                // Without a recording the words are there to read.
                if !player.isReady, !isTranscriptShown, !meta.turns.isEmpty { showTranscriptForNow() }
                seek(time)
                play()
            }
            view.onSeparate = { [weak self] in self?.separate($0) }
            view.onFiles = { [weak self] in self?.onFiles?($0) }
            view.onRename = { [weak self] in self?.rename($0, to: $1) }
            scroll.documentView = view
            scroll.hasVerticalScroller = true
            scroll.autohidesScrollers = true
            scroll.backgroundColor = .textBackgroundColor
            scroll.automaticallyAdjustsContentInsets = false
        }
        transcript.onPress = { [weak self] in if let page = self?.page { page.endChange(keep: page.isTrying) } }
        transcript.onVisit = { [weak self] time in if self?.player.isPlaying == false { self?.seek(time, mark: false) } }
        transcript.onPeople = { [weak self] _ in self?.showPeople() }

        // Under the title, and only if there is something to listen to.
        bar.isHidden = sound.isEmpty || meta.turns.isEmpty
        page.playerRoom = bar.isHidden ? 0 : PlayerBar.height + 14
        bar.button.isEnabled = false
        voices.seconds = max(1, meta.seconds)
        voices.onSeek = { [weak self] in self?.seek($0) }
        page.addSubview(bar)
        scroll.contentView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(moved), name: NSView.boundsDidChangeNotification, object: scroll.contentView)

        offerButton.bezelStyle = .rounded
        offerButton.controlSize = .large
        offerButton.title = "Try Again"
        offerButton.target = self
        offerButton.action = #selector(summarise)
        offerButton.setAccessibilityIdentifier("clemii.meeting.summarise")
        offerText.font = .systemFont(ofSize: 14)
        offerText.textColor = .secondaryLabelColor
        spinner.style = .spinning
        spinner.controlSize = .small
        offer.setViews([spinner, offerText, offerButton], in: .leading)
        offer.spacing = 10
        offer.isHidden = true
        page.addSubview(offer)

        let title = NSTextField(labelWithString: "Transcript")
        title.font = .systemFont(ofSize: 13, weight: .semibold)
        title.textColor = .secondaryLabelColor
        sideScroll.drawsBackground = false
        side.wantsLayer = true
        let line = NSBox()
        line.boxType = .separator
        for view in [title, sideScroll, line] {
            view.translatesAutoresizingMaskIntoConstraints = false
            side.addSubview(view)
        }

        let root = PageRoot()
        root.onLayout = { [weak self] in self?.arrange() }
        root.clipsToBounds = true
        newsSpinner.style = .spinning
        newsSpinner.controlSize = .small
        newsText.font = .systemFont(ofSize: 12)
        newsText.textColor = .secondaryLabelColor
        news.setViews([newsSpinner, newsText], in: .leading)
        news.spacing = 6
        news.isHidden = true
        toggle.isHidden = meta.turns.isEmpty
        toggle.setAccessibilityIdentifier("clemii.meeting.showsTranscript")
        share.setAccessibilityIdentifier("clemii.meeting.share")
        sparkle.setAccessibilityIdentifier("clemii.meeting.summary")
        sparkle.isHidden = meta.turns.isEmpty
        tools.setViews([GlassGroup([share, sparkle]), mini, news], in: .leading)
        tools.spacing = 8
        tools.setCustomSpacing(10, after: mini)
        let strip = WindowStrip(), corner = GlassGroup([toggle])
        for view in [scroll, strip, tools, side, corner] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        mini.isHidden = true
        corner.isHidden = meta.turns.isEmpty
        pageEnd = scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor)
        sideStart = side.leadingAnchor.constraint(equalTo: root.trailingAnchor, constant: 0)
        NSLayoutConstraint.activate([
            strip.topAnchor.constraint(equalTo: root.topAnchor), strip.leadingAnchor.constraint(equalTo: root.leadingAnchor), strip.trailingAnchor.constraint(equalTo: root.trailingAnchor), strip.heightAnchor.constraint(equalToConstant: Self.head),
            // Opens and closes from one spot, so the pointer need not follow.
            corner.topAnchor.constraint(equalTo: root.topAnchor, constant: 11), corner.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -14),
            tools.centerYAnchor.constraint(equalTo: toggle.centerYAnchor), tools.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 14),
            scroll.topAnchor.constraint(equalTo: root.topAnchor, constant: Self.head), scroll.bottomAnchor.constraint(equalTo: root.bottomAnchor), scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor), pageEnd,
            side.topAnchor.constraint(equalTo: root.topAnchor), side.bottomAnchor.constraint(equalTo: root.bottomAnchor), sideStart, side.widthAnchor.constraint(equalToConstant: Self.sideWidth),
            title.centerYAnchor.constraint(equalTo: toggle.centerYAnchor), title.leadingAnchor.constraint(equalTo: side.leadingAnchor, constant: 18),
            line.leadingAnchor.constraint(equalTo: side.leadingAnchor), line.topAnchor.constraint(equalTo: side.topAnchor), line.bottomAnchor.constraint(equalTo: side.bottomAnchor), line.widthAnchor.constraint(equalToConstant: 1),
            sideScroll.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 10), sideScroll.bottomAnchor.constraint(equalTo: side.bottomAnchor), sideScroll.leadingAnchor.constraint(equalTo: side.leadingAnchor), sideScroll.trailingAnchor.constraint(equalTo: side.trailingAnchor, constant: -2),
        ])
        view = root
        connect()
        showPeople()
        showVoices()
        showBar()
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
            bar.button.isEnabled = player.isReady
            if player.isReady { voices.seconds = max(meta.seconds, player.seconds) }
            showBar()
            voices.levels = await levels
        }
    }

    private func arrange() {
        let isBeside = isBeside
        // Until the person chooses, it goes and comes with the room there is.
        if slide == nil { openness = isTranscriptShown ? 1 : 0 }
        side.isHidden = openness == 0
        side.alphaValue = min(1, openness * 2)
        sideStart.constant = -Self.sideWidth * openness
        pageEnd.constant = isBeside ? sideStart.constant : 0
        let isShown = isTranscriptShown
        toggle.show(isOn: isShown, isShown ? "rectangle.trailingthird.inset.filled" : "sidebar.right", isShown ? "Hide transcript" : "Show transcript")
        // The scroll views inside get their size only now.
        for part in [scroll, side] { part.layoutSubtreeIfNeeded() }
        side.layer?.backgroundColor = view.effectiveAppearance.performed { MeetingColors.back.cgColor }
        // Over the page it needs to stand out from it.
        side.shadow = isBeside ? nil : NSShadow()
        side.layer?.shadowOpacity = isBeside ? 0 : 0.18
        side.layer?.shadowRadius = 18

        fit(page, scroll)
        // A line of text that is comfortable to read, in the middle of whatever width there is.
        let side = max(62, (scroll.contentSize.width - 720) / 2)
        page.setSide(side)
        fit(transcript, sideScroll)
        transcript.setSide(18)
        bar.side = side
        placeBar()
        placeOffer()
    }

    private func fit(_ text: MeetingTextView, _ scroll: NSScrollView) {
        text.minSize = scroll.contentSize
        if text.frame.width != scroll.contentSize.width { text.setFrameSize(NSSize(width: scroll.contentSize.width, height: text.frame.height)) }
    }

    private func placeBar() {
        guard !bar.isHidden else { return }
        bar.frame = NSRect(x: 0, y: page.playerTop, width: page.bounds.width, height: PlayerBar.height)
        moved()
    }

    @objc private func moved() {
        mini.isHidden = !player.isPlaying || scroll.contentView.bounds.minY < bar.frame.midY
    }

    public override func viewWillDisappear() {
        super.viewWillDisappear()
        slide?.invalidate()
        slide = nil
        pause()
        flush()
        // The next meeting shares the window: Undo there must not reach into this one.
        view.window?.undoManager?.removeAllActions()
    }

    private func changedAtPause() {
        // What nobody has kept yet is not saved.
        guard changed, page.askBar == nil else { return }
        showVoices()
        showPeople()
        flush()
    }

    /// Saves what was typed since the last pause, on both sides at once.
    public func flush() {
        page.endChange(keep: false)
        guard changed else { return }
        changed = false
        meta = document
        save(meta)
    }

    /// The same for somebody who only wants to read: an answer still being looked at stays.
    public func flushUnlessTrying() { if page?.askBar == nil { flush() } }

    // MARK: People

    /// One step of undo for the transcript and the notes together.
    private func rename(_ person: String, to name: String) {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let old = transcript.document.people[person], !name.isEmpty, old != name else { return }
        let undo = view.window?.undoManager
        undo?.beginUndoGrouping()
        let joined = transcript.document.joined.count
        transcript.rename(person, to: name)
        let changed = page.replaceName(old, with: name, onlyFirst: person == MeetingWriter.me)
        if transcript.document.joined.count > joined { transcript.joinedLast(changed: changed) }
        undo?.setActionName("Rename")
        undo?.endUndoGrouping()
    }

    /// Two voices again, in what was said and in the notes.
    private func separate(_ one: MeetingDocument.Joined) {
        let said = transcript.document
        guard let one = said.joined.first(where: { $0.person == one.person && $0.into == one.into }), let now = said.people[one.into] else { return }
        let undo = view.window?.undoManager
        undo?.beginUndoGrouping()
        transcript.separate(one)
        if let notes = one.notes { page.replaceName(now, with: one.name, onlyFirst: false, only: Set(notes)) }
        undo?.setActionName("Separate")
        undo?.endUndoGrouping()
    }

    private func showPeople() {
        let said = transcript.document
        page.show(people: said.people, order: said.order, joined: said.joined)
        placeBar()
        placeOffer()
    }

    // MARK: The summary

    public private(set) var summary = Summary.none
    public func show(_ summary: Summary) {
        loadViewIfNeeded()
        self.summary = summary
        placeOffer()
    }

    /// Whether there is a summary that a new one would replace.
    public var hasSummary: Bool { page.map { !MeetingSummary.written($0.document.notes ?? []).isEmpty } == true }

    /// Adds what clemii wrote below what the person wrote, and gives a meeting without a name of its own one.
    public func add(_ notes: [MeetingDocument.Note], title: String?) {
        summary = .none
        // It comes up like ink, not like a slap.
        if view.window != nil {
            let fade = CATransition()
            (fade.type, fade.duration, fade.timingFunction) = (.fade, 0.4, .init(name: .easeOut))
            page.layer?.add(fade, forKey: "summary")
        }
        page.add(notes, title: title)
        placeOffer()
        flush()
    }

    @objc private func summarise() { onSummarise?(nil) }

    /// All about the summary in one place, beside Share.
    @objc private func showSparkle() { sparkle.show(summaryMenu()) }
    func summaryMenu() -> NSMenu {
        let menu = NSMenu()
        func add(_ title: String, _ symbol: String, _ action: Selector) {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
            (item.target, item.image) = (self, NSImage(systemSymbolName: symbol, accessibilityDescription: nil))
        }
        if summary != .working { add(hasSummary ? "Summarise Again…" : "Summarise", hasSummary ? "arrow.clockwise" : "sparkles", hasSummary ? #selector(summariseAgain) : #selector(summarise)) }
        if onSettings != nil { add("Summary Settings…", "slider.horizontal.3", #selector(showSettings)) }
        return menu
    }
    @objc private func showSettings() { onSettings?() }
    @objc private func summariseAgain() { AskController.askForFocus(at: sparkle.bounds, of: sparkle, edge: .maxY) { [weak self] in self?.onSummarise?($0) } }

    private func placeOffer() {
        guard page != nil else { return }
        // A new summary for a page that has one: the old one stays until then, and it says so on top.
        let isEmpty = page.string.dropFirst(page.derived.paragraphs.first?.range.length ?? 0).allSatisfy(\.isWhitespace)
        news.isHidden = summary != .working || isEmpty
        if news.isHidden { newsSpinner.stopAnimation(nil) } else { newsSpinner.startAnimation(nil) }
        let text: String? = switch summary {
        case .none: nil
        case .working: "Writing the summary"
        case .failed(let why), .undecided(let why): why
        }
        if case .undecided = summary { offerButton.title = "Choose…" } else { offerButton.title = "Try Again" }
        offer.isHidden = text == nil || !news.isHidden
        guard !offer.isHidden else { return }
        offerText.stringValue = text ?? ""
        let isWorking = summary == .working
        spinner.isHidden = !isWorking
        isWorking ? spinner.startAnimation(nil) : spinner.stopAnimation(nil)
        offerButton.isHidden = isWorking
        let size = offer.fittingSize
        offer.frame = NSRect(x: page.textContainerOrigin.x, y: max(page.textEnd + 18, page.headBottom + 22), width: min(size.width, page.bounds.width - 2 * page.textContainerOrigin.x), height: size.height)
    }

    // MARK: The transcript

    @objc public func toggleTranscript() { turnTranscript(slides: view.window?.isVisible == true && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion) }

    func turnTranscript(slides: Bool) {
        let now = openness
        if isBeside { let shows = !isTranscriptShown; isLed = false; defaults.set(shows, forKey: Self.shown) } else { isOver.toggle() }
        turn(from: now, slides: slides)
    }

    /// Marks what is searched for on both sides and, for a result that was chosen, goes to it. A
    /// transcript that is away comes for it, as for key words; the choice to see it stays as it was.
    public func find(_ words: [String], goTo block: String? = nil) {
        loadViewIfNeeded()
        page.find(words)
        transcript.find(words)
        guard let block else { return }
        view.layoutSubtreeIfNeeded()
        if page.reveal(block) { return }
        guard meta.turns.contains(where: { $0.id == block }) else { return }
        let go = { [weak self] in _ = self?.transcript.reveal(block) }
        if isTranscriptShown { go() } else { showTranscriptForNow(then: go) }
    }

    private func showTranscriptForNow(then go: (() -> Void)? = nil) {
        let now = openness
        if isBeside { isLed = true } else { isOver = true }
        // It had no size to scroll in before.
        onShown = go ?? { [weak self] in if let transcript = self?.transcript, let played = transcript.played { transcript.scrollRangeToVisible(played) } }
        turn(from: now, slides: view.window?.isVisible == true && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    }

    private func turn(from now: CGFloat, slides: Bool) {
        slide?.invalidate()
        slide = nil
        guard slides else { return settle() }
        openness = now
        slideFrom = (now, CACurrentMediaTime())
        slide = view.displayLink(target: self, selector: #selector(glide))
        slide?.add(to: .main, forMode: .common)
    }

    /// Fast at first, then it comes to rest. The text is set anew in every picture, so nothing is stretched.
    @objc private func glide() { slide(CACurrentMediaTime() - slideFrom.time) }
    func slide(_ seconds: Double) {
        let part = min(1, seconds / 0.36), eased = 1 - pow(1 - part, 4)
        guard part < 1 else { return settle() }
        openness = slideFrom.openness + ((isTranscriptShown ? 1 : 0) - slideFrom.openness) * eased
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
    }
    private func settle() {
        slide?.invalidate()
        slide = nil
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
        onShown?()
        onShown = nil
    }

    private func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    private func showVoices() {
        let said = transcript.derived.document, order = said.order
        var pieces: [VoiceLine.Piece] = []
        for turn in said.turns {
            guard let first = turn.words.first, let last = turn.words.last else { continue }
            let number = turn.person.flatMap { order[$0] } ?? 0
            // A breath is no gap: what one person says in a row is one piece.
            if let before = pieces.last, before.person == number, first.start - before.end < max(1.5, voices.seconds / 300) {
                pieces[pieces.count - 1] = .init(start: before.start, end: max(before.end, last.end), person: number)
            } else { pieces.append(.init(start: first.start, end: last.end, person: number)) }
        }
        voices.pieces = pieces
    }

    // MARK: Playing

    @objc public func togglePlay() { player.isPlaying ? pause() : play() }

    private func play() {
        guard player.isReady else { return }
        if now >= player.seconds - 0.2 { seek(0) }
        player.play()
        showBar()
        // Runs with the screen, and only while something is heard.
        link?.invalidate()
        link = view.displayLink(target: self, selector: #selector(tick))
        link?.add(to: .main, forMode: .common)
    }

    private func pause() {
        player.pause()
        link?.invalidate()
        link = nil
        showBar()
    }

    @objc private func tick() { show(player.time) }

    func seek(_ seconds: Double, mark: Bool = true) {
        let seconds = min(max(0, seconds), voices.seconds)
        player.seek(seconds)
        show(seconds, mark: mark)
    }

    private func show(_ seconds: Double, mark: Bool = true) {
        let second = Int(seconds) != Int(now)
        now = seconds
        voices.now = seconds
        if second { showBar() }
        transcript.mark(mark ? seconds : nil, follow: isTranscriptShown)
    }

    private func showBar() {
        bar.show(now: now, seconds: voices.seconds, isPlaying: player.isPlaying)
        placeBar()
    }

    // MARK: Taking it along

    @objc private func showShare() { share.show(menu()) }
    private lazy var sharing = MeetingShare(document: { [weak self] in self?.document }, place: { [weak self] in self.map { ($0.share, $0.share.bounds) } })

    func menu() -> NSMenu {
        let menu = NSMenu()
        sharing.add(to: menu)
        return menu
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
