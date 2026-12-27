import AppKit

/// An open meeting: the page, and below it the sound.
public final class MeetingPageController: NSViewController {
    private let start: MeetingDocument, sound: [URL], save: @MainActor (MeetingDocument) -> Void
    public private(set) var page: MeetingTextView!
    private let scroll = NSScrollView(), strip = VoiceStrip(), player = MeetingPlayer()
    private let button = NSButton(), clock = NSTextField(labelWithString: "")
    private var link: CADisplayLink?
    private var changed = false
    private var now = 0.0

    /// `save` is called at a pause and once more when the page closes.
    public init(_ document: MeetingDocument, sound: [URL], save: @escaping @MainActor (MeetingDocument) -> Void) {
        start = document
        self.sound = sound
        self.save = save
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    static func subtitle(_ document: MeetingDocument) -> String {
        let date = MeetingStore.date(document.created).map { $0.formatted(.dateTime.weekday(.wide).day().month(.wide).hour().minute()) }
        return [date, length(document.seconds)].compactMap(\.self).joined(separator: "  ·  ")
    }
    static func length(_ seconds: Double) -> String {
        let units: Set<Duration.UnitsFormatStyle.Unit> = seconds < 60 ? [.seconds] : [.hours, .minutes]
        return Duration.seconds(max(1, seconds.rounded())).formatted(.units(allowed: units, width: .abbreviated))
    }

    public override func loadView() {
        page = MeetingTextView(start, subtitle: Self.subtitle(start))
        page.autoresizingMask = [.width]
        page.onChange = { [weak self] document in
            self?.changed = false
            self?.showVoices()
            self?.save(document)
        }
        page.onEdit = { [weak self] in self?.changed = true }
        page.onPlay = { [weak self] time in self?.seek(time); self?.play() }
        page.onVisit = { [weak self] time in if self?.player.isPlaying == false { self?.seek(time, mark: false) } }

        scroll.documentView = page
        scroll.hasVerticalScroller = true
        scroll.backgroundColor = .textBackgroundColor
        scroll.automaticallyAdjustsContentInsets = false

        button.isBordered = false
        button.imagePosition = .imageOnly
        button.target = self
        button.action = #selector(togglePlay)
        button.contentTintColor = .labelColor
        button.symbolConfiguration = .init(pointSize: 30, weight: .regular)
        clock.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        clock.textColor = .secondaryLabelColor
        clock.setContentHuggingPriority(.required, for: .horizontal)
        clock.setContentCompressionResistancePriority(.required, for: .horizontal)
        strip.seconds = start.seconds
        strip.onSeek = { [weak self] in self?.seek($0) }

        let share = NSButton(image: NSImage(systemSymbolName: "square.and.arrow.up", accessibilityDescription: "Take along")!, target: self, action: #selector(takeAlong(_:)))
        share.isBordered = false
        share.contentTintColor = .secondaryLabelColor
        share.symbolConfiguration = .init(pointSize: 16, weight: .regular)
        share.toolTip = "Copy or save"
        let bar = NSStackView(views: [button, strip, clock, share])
        bar.spacing = 14
        bar.edgeInsets = NSEdgeInsets(top: 10, left: 24, bottom: 10, right: 24)
        let line = NSBox()
        line.boxType = .separator

        let root = NSView()
        for view in [scroll, line, bar] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: root.topAnchor), scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            line.topAnchor.constraint(equalTo: scroll.bottomAnchor), line.leadingAnchor.constraint(equalTo: root.leadingAnchor), line.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            bar.topAnchor.constraint(equalTo: line.bottomAnchor), bar.leadingAnchor.constraint(equalTo: root.leadingAnchor), bar.trailingAnchor.constraint(equalTo: root.trailingAnchor), bar.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            bar.heightAnchor.constraint(equalToConstant: 60), button.widthAnchor.constraint(equalToConstant: 36),
        ])
        view = root
        button.isHidden = true
        showVoices()
        showTime()
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        player.onEnd = { [weak self] in self?.pause() }
        Task { [weak self, sound] in
            guard let self else { return }
            await player.load(sound)
            button.isHidden = !player.isReady
            showButton()
            if player.isReady { strip.seconds = max(start.seconds, player.seconds) }
            showTime()
        }
    }

    public override func viewDidLayout() {
        super.viewDidLayout()
        // A line of text that is comfortable to read, in the middle of whatever width there is.
        let side = max(32, (scroll.contentSize.width - 760) / 2)
        let inset = NSSize(width: side, height: 40)
        if page.textContainerInset != inset { page.textContainerInset = inset }
        page.minSize = scroll.contentSize
        if page.frame.width != scroll.contentSize.width { page.setFrameSize(NSSize(width: scroll.contentSize.width, height: page.frame.height)) }
    }

    public override func viewWillDisappear() {
        super.viewWillDisappear()
        pause()
        flush()
    }

    /// Saves what was typed since the last pause.
    public func flush() {
        guard changed else { return }
        changed = false
        save(page.document)
    }

    private func showVoices() {
        var order: [String: Int] = [:], pieces: [VoiceStrip.Piece] = []
        for turn in page.derived.document.turns {
            guard let first = turn.words.first, let last = turn.words.last else { continue }
            let person = turn.person ?? ""
            let number = order[person] ?? order.count
            order[person] = number
            // A breath is no gap: what one person says in a row is one piece.
            if let before = pieces.last, before.person == number, first.start - before.end < max(1.5, strip.seconds / 300) {
                pieces[pieces.count - 1] = .init(start: before.start, end: max(before.end, last.end), person: number)
            } else { pieces.append(.init(start: first.start, end: last.end, person: number)) }
        }
        strip.pieces = pieces
    }

    private func showTime() { clock.stringValue = "\(MeetingDocument.clock(now)) / \(MeetingDocument.clock(strip.seconds))" }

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
        let seconds = min(max(0, seconds), strip.seconds)
        player.seek(seconds)
        show(seconds, mark: mark)
    }

    private func show(_ seconds: Double, mark: Bool = true) {
        let second = Int(seconds) != Int(now)
        now = seconds
        strip.now = seconds
        if second { showTime() }
        page.mark(mark ? seconds : nil)
    }

    private func showButton() {
        let playing = player.isPlaying
        button.image = NSImage(systemSymbolName: playing ? "pause.circle.fill" : "play.circle.fill", accessibilityDescription: playing ? "Pause" : "Play")
        button.toolTip = playing ? "Pause" : "Play"
    }

    // MARK: Taking it along

    @objc private func takeAlong(_ sender: NSButton) {
        let menu = NSMenu()
        for (title, action) in [("Copy Text", #selector(copyText)), ("Save as Markdown…", #selector(saveMarkdown)), ("Save as Text with Times…", #selector(saveText))] {
            menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = self
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: -6), in: sender)
    }

    @objc private func copyText() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(page.document.plainText, forType: .string)
    }
    @objc private func saveMarkdown() { let document = page.document; write(document.markdown, named: "\(document.title).md") }
    @objc private func saveText() { let document = page.document; write(document.timedText, named: "\(document.title).txt") }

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
