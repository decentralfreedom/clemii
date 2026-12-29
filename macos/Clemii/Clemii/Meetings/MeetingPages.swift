import AppKit
import ClemiiMeetings
import Combine

/// Takes transcripts that are dropped on it.
private final class DropView: NSView {
    var onFiles: ([URL]) -> Void = { _ in }
    override init(frame: NSRect) { super.init(frame: frame); registerForDraggedTypes([.fileURL]) }
    required init?(coder: NSCoder) { fatalError() }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { TranscriptImport.files(sender).isEmpty ? [] : .copy }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let files = TranscriptImport.files(sender)
        onFiles(files)
        return !files.isEmpty
    }
}

/// The side of the window while meetings are open: the way back, a plus, and all meetings.
@MainActor
final class MeetingsSidebarController: NSViewController {
    private let meetings: Meetings, onBack: () -> Void, onOpen: (String) -> Void
    private lazy var list = MeetingListController(open: { [onOpen] in onOpen($0.id) }, delete: { [weak self] in self?.delete($0.map(\.id)) })
    private lazy var back = QuietButton("chevron.backward", "Back to clemii", target: self, action: #selector(goBack))
    private lazy var plus = QuietButton("plus", "Add a transcript or record", size: 15, target: self, action: #selector(showPlus))
    /// Only while something is recorded.
    private let stop = HandButton()
    private var stopHeight: NSLayoutConstraint!
    private var subscription: AnyCancellable?
    var selected: String? { get { list.selected } set { list.selected = newValue } }
    /// The open meeting went to the Trash.
    var onGone: () -> Void = {}

    init(meetings: Meetings, onBack: @escaping () -> Void, onOpen: @escaping (String) -> Void) {
        self.meetings = meetings
        self.onBack = onBack
        self.onOpen = onOpen
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        back.setAccessibilityIdentifier("meetings.back")
        plus.setAccessibilityIdentifier("meetings.add")
        ClemiiShortcuts.bind(back, to: .back)
        let title = NSTextField(labelWithString: "Meetings")
        title.font = .systemFont(ofSize: 15, weight: .semibold)
        (stop.title, stop.image, stop.imagePosition, stop.alignment, stop.isBordered) = (" Stop Recording", NSImage(systemSymbolName: "stop.circle.fill", accessibilityDescription: nil), .imageLeading, .left, false)
        (stop.font, stop.contentTintColor, stop.target, stop.action) = (.systemFont(ofSize: 13, weight: .medium), .systemRed, self, #selector(toggle))
        stop.setAccessibilityIdentifier("meetings.stop")
        let root = DropView()
        root.onFiles = { [meetings] in meetings.add($0) }
        list.onRead = { [meetings] entry in
            // What was typed a moment ago belongs to it.
            meetings.openPage?.flushUnlessTrying()
            return try? await meetings.open(entry.id)?.document
        }
        list.onNotes = { [weak self] in if let self { MeetingNotesSheetController.show(over: self) } }
        list.onSearch = { [meetings] in await meetings.find($0) }
        list.onWords = { [meetings] in meetings.sought = ($0, nil) }
        list.onResult = { [meetings] in meetings.sought.passage = ($0.id, $1) }
        list.onSummarise = { [meetings] in meetings.summarise($0.id, focus: $1) }
        addChild(list)
        for view in [back, title, plus, stop, list.view] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        stopHeight = stop.heightAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            back.topAnchor.constraint(equalTo: root.topAnchor, constant: 2), back.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 10),
            title.centerYAnchor.constraint(equalTo: back.centerYAnchor), title.leadingAnchor.constraint(equalTo: back.trailingAnchor, constant: 4),
            plus.centerYAnchor.constraint(equalTo: back.centerYAnchor), plus.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -12),
            stop.topAnchor.constraint(equalTo: back.bottomAnchor, constant: 8), stop.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 18), stop.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -16), stopHeight,
            list.view.topAnchor.constraint(equalTo: stop.bottomAnchor, constant: 6), list.view.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 10), list.view.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -10),
            list.view.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -10),
        ])
        view = root
        subscription = meetings.changed.sink { [weak self] in self?.refresh() }
        refresh()
    }

    private func refresh() {
        stop.isHidden = !meetings.isRecording
        stopHeight.constant = meetings.isRecording ? 30 : 0
        Task {
            let entries = await meetings.list()
            list.show(entries, writing: Set(entries.map(\.id).filter { meetings.state(of: $0) != nil }))
        }
    }

    func delete(_ ids: [String]) {
        ids.forEach(meetings.delete)
        if let selected, ids.contains(selected) { onGone() }
    }
    /// One plus for everything new. A transcript that is there comes first; a call asks by itself.
    @objc private func showPlus() { plus.show(plusMenu()) }
    func plusMenu() -> NSMenu {
        let menu = NSMenu()
        func add(_ title: String, _ symbol: String, _ action: Selector) {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
            (item.target, item.image) = (self, NSImage(systemSymbolName: symbol, accessibilityDescription: nil))
        }
        add("Add File…", "doc.badge.plus", #selector(choose))
        add(meetings.isRecording ? "Stop Recording" : "Record Now", meetings.isRecording ? "stop.circle" : "record.circle", #selector(toggle))
        menu.addItem(.separator())
        add("Add Example Meeting", "sparkles", #selector(addExample))
        return menu
    }
    @objc private func toggle() { meetings.toggle() }
    @objc private func choose() { meetings.chooseFiles(for: view.window) }
    @objc private func addExample() { meetings.addExample() }
    @objc private func goBack() { list.endSearch(); onBack() }
}

/// What stands beside the list before a meeting is open: the newest one opens by itself.
@MainActor
final class MeetingsViewController: NSViewController {
    private let meetings: Meetings, onOpen: (String) -> Void
    private let empty = NSStackView(), record = HandButton()
    private var setup: MeetingSetupViewController?, isSetUp = false
    private var subscription: AnyCancellable?

    init(meetings: Meetings, onOpen: @escaping (String) -> Void) {
        self.meetings = meetings
        self.onOpen = onOpen
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = NSView()
        let drop = DropView(frame: view.bounds)
        drop.autoresizingMask = [.width, .height]
        drop.onFiles = { [meetings] in meetings.add($0) }
        view.addSubview(drop)
        let title = NSTextField(labelWithString: "Your first meeting"), detail = NSTextField(labelWithString: "Record one, or add a recording or a transcript." + (MeetingNotes.chosen == .chatGPT ? "" : " It stays on this Mac."))
        title.font = .systemFont(ofSize: 22, weight: .semibold)
        detail.font = .systemFont(ofSize: 14)
        detail.textColor = .secondaryLabelColor
        record.bezelStyle = .rounded
        record.controlSize = .large
        record.imagePosition = .imageLeading
        record.target = self
        record.action = #selector(toggle)
        let add = HandButton(title: "Add File", target: self, action: #selector(choose)), example = HandButton(title: "Try an example", target: self, action: #selector(tryExample))
        ClemiiShortcuts.bind(add, to: .confirmDialog)
        add.bezelStyle = .rounded
        add.controlSize = .large
        example.isBordered = false
        example.contentTintColor = .secondaryLabelColor
        let ways = NSStackView(views: [add, record])
        ways.spacing = 10
        empty.setViews([title, detail, ways, example], in: .center)
        empty.orientation = .vertical
        empty.spacing = 6
        empty.setCustomSpacing(18, after: detail)
        empty.setCustomSpacing(14, after: ways)
        empty.isHidden = true
        empty.translatesAutoresizingMaskIntoConstraints = false
        drop.addSubview(empty)
        NSLayoutConstraint.activate([empty.centerXAnchor.constraint(equalTo: view.centerXAnchor), empty.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -20)])
        subscription = meetings.changed.sink { [weak self] in self?.refresh() }
        refresh()
    }

    private func refresh() {
        record.title = meetings.isRecording ? "Stop Recording" : "Record"
        record.image = NSImage(systemSymbolName: meetings.isRecording ? "stop.fill" : "record.circle", accessibilityDescription: nil)
        Task {
            let newest = await meetings.list().first
            // Left in the meantime: then it is not for this page to say what is shown.
            guard parent != nil || view.window != nil else { return }
            if let newest { return onOpen(newest.id) }
            if !isSetUp, setup == nil { if await meetings.setup() == .ready { isSetUp = true } else { showSetup() } }
            empty.isHidden = !isSetUp
        }
    }
    private func showSetup() {
        guard setup == nil else { return }
        let new = MeetingSetupViewController(model: MeetingSetupModel(meetings: meetings) { [weak self] in
            guard let self else { return }
            isSetUp = true
            setup?.view.removeFromSuperview()
            setup?.removeFromParent()
            setup = nil
            empty.isHidden = false
        })
        setup = new
        addChild(new)
        new.view.frame = view.bounds
        new.view.autoresizingMask = [.width, .height]
        view.addSubview(new.view)
    }
    @objc private func toggle() { meetings.toggle() }
    @objc private func choose() { meetings.chooseFiles(for: view.window) }
    @objc private func tryExample() { meetings.addExample() }
}

/// One meeting: its page, or what happens until there is one.
@MainActor
final class MeetingViewController: NSViewController {
    let id: String
    private let meetings: Meetings
    /// Written before the page was there.
    private var waitingNotes: (notes: [MeetingDocument.Note], title: String)?
    private var page: MeetingPageController?
    private let heading = NSTextField(labelWithString: ""), detail = NSTextField(labelWithString: "")
    private let bar = NSProgressIndicator(), retry = HandButton(title: "Write It Down", target: nil, action: nil)
    private let waiting = NSStackView()
    private var subscription: AnyCancellable?, choice: AnyCancellable?

    init(id: String, meetings: Meetings) {
        self.id = id
        self.meetings = meetings
        super.init(nibName: nil, bundle: nil)
        meetings.openPage = self
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = NSView()
        heading.font = .systemFont(ofSize: 22, weight: .semibold)
        detail.font = .systemFont(ofSize: 14)
        detail.textColor = .secondaryLabelColor
        bar.style = .bar
        bar.minValue = 0
        bar.maxValue = 1
        bar.widthAnchor.constraint(equalToConstant: 220).isActive = true
        retry.target = self
        retry.action = #selector(write)
        retry.bezelStyle = .rounded
        waiting.setViews([heading, detail, bar, retry], in: .center)
        waiting.orientation = .vertical
        waiting.spacing = 6
        waiting.setCustomSpacing(18, after: detail)
        waiting.isHidden = true
        waiting.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(waiting)
        NSLayoutConstraint.activate([waiting.centerXAnchor.constraint(equalTo: view.centerXAnchor), waiting.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -20)])
        subscription = meetings.changed.sink { [weak self] in self?.refresh() }
        // Chosen, or the model has arrived: the summary that waited for it is written.
        choice = MeetingNotes.changes.merge(with: LLMRuntime.shared.stateChange, ChatGPTAccount.shared.changes).receive(on: RunLoop.main).sink { [weak self] in
            guard let self else { return }
            guard case .undecided = meetings.summaries[id], !MeetingNotes.engines.isEmpty else { return }
            meetings.summarise(id)
        }
        refresh()
    }

    /// Notes clemii wrote for this meeting.
    func add(_ notes: [MeetingDocument.Note], title: String) {
        guard let page else { waitingNotes = (notes, title); return }
        page.add(notes, title: Meetings.isUnnamed(page.document.title) && !title.isEmpty ? title : nil)
    }

    /// Shows what is searched for. A passage is gone to once.
    func find() {
        guard let page else { return }
        let sought = meetings.sought
        guard sought.passage?.meeting == id else { return page.find(sought.words) }
        page.find(sought.words, goTo: sought.passage?.block)
        meetings.sought.passage = nil
    }

    /// Saves what was typed a moment ago.
    func flush() { page?.flush() }
    func flushUnlessTrying() { page?.flushUnlessTrying() }

    @objc private func write() { meetings.write(id) }

    private func refresh() {
        if let page { return page.show(meetings.summaries[id] ?? .none) }
        Task {
            let found = try? await meetings.open(id)
            guard page == nil else { return }
            guard let found else { return show("This meeting cannot be opened.", "It may be in the Trash.", nil, retry: false) }
            if found.entry.isUnwritten {
                switch meetings.state(of: id) {
                case .downloading(let done): show("Getting ready", "Only the first time.", done, retry: false)
                case .writing: show("Writing it down", "You can close this page.", -1, retry: false)
                case nil: show("Not written down yet.", "The recording is safe on this Mac.", nil, retry: true)
                }
            } else { show(found.document, MeetingWriter.sound(in: found.entry.folder)) }
        }
    }

    /// `progress` below zero is a bar without an end in sight.
    private func show(_ title: String, _ detail: String, _ progress: Double?, retry: Bool) {
        waiting.isHidden = false
        heading.stringValue = title
        self.detail.stringValue = detail
        self.retry.isHidden = !retry
        bar.isHidden = progress == nil
        bar.isIndeterminate = (progress ?? 0) < 0
        if bar.isIndeterminate { bar.startAnimation(nil) } else { bar.stopAnimation(nil); bar.doubleValue = progress ?? 0 }
    }

    private func show(_ document: MeetingDocument, _ sound: [URL]) {
        waiting.isHidden = true
        bar.stopAnimation(nil)
        let page = MeetingPageController(document, sound: sound) { [meetings] in meetings.save($0) }
        self.page = page
        page.onFiles = { [meetings] in meetings.add($0) }
        page.onAsk = { [meetings] in try await meetings.ask($0, $1, $2, freedom: $3) }
        page.room = { MeetingNotes.engines.last?.room ?? MeetingSummary.partLength }
        page.onSummarise = { [weak self, meetings, id] focus in
            // It is written as soon as somebody is there to write it.
            meetings.summarise(id, focus: focus)
            if let self, MeetingNotes.engines.isEmpty { MeetingNotesSheetController.show(over: self) }
        }
        page.onSettings = { [weak self] in if let self { MeetingNotesSheetController.show(over: self) } }
        addChild(page)
        page.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(page.view)
        NSLayoutConstraint.activate([
            page.view.topAnchor.constraint(equalTo: view.topAnchor), page.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            page.view.leadingAnchor.constraint(equalTo: view.leadingAnchor), page.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        if let (notes, title) = waitingNotes { waitingNotes = nil; add(notes, title: title) }
        // From before there were summaries, or cut off: nobody has to ask for one. Notes that were
        // emptied by hand are not nil, so they stay empty.
        else if document.notes == nil, MeetingNotes.isOn, MeetingSummary.isWorthwhile(document) { meetings.summarise(id) }
        refresh()
        if !meetings.sought.words.isEmpty { find() }
    }
}
