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

/// The side of the window while meetings are open: the way back, Record, and all meetings.
@MainActor
final class MeetingsSidebarController: NSViewController {
    private let meetings: Meetings, onBack: () -> Void, onOpen: (String) -> Void
    private lazy var list = MeetingListController(open: { [onOpen] in onOpen($0.id) }, delete: { [weak self] in self?.delete($0.id) })
    private let record = NSButton(), add = NSButton(), back = NSButton(), options = NSPopUpButton(frame: .zero, pullsDown: true)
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
        for (button, title, symbol, action, name) in [(back, "clemii", "chevron.backward", #selector(goBack), "meetings.back"), (record, "Record", "record.circle", #selector(toggle), "meetings.record"), (add, "Add Transcript", "square.and.arrow.down", #selector(choose), "meetings.add")] {
            button.title = " " + title
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
            button.symbolConfiguration = .init(pointSize: 13, weight: .medium)
            button.imagePosition = .imageLeading
            button.alignment = .left
            button.isBordered = false
            button.font = .systemFont(ofSize: 13, weight: .medium)
            button.target = self
            button.action = action
            button.setAccessibilityIdentifier(name)
        }
        back.setAccessibilityLabel("Back to clemii")
        back.toolTip = "Back to clemii"
        ClemiiShortcuts.bind(back, to: .back)
        options.isBordered = false
        options.menu = NSMenu()
        options.menu?.delegate = self
        (options.cell as? NSPopUpButtonCell)?.arrowPosition = .noArrow
        options.setAccessibilityLabel("Options")
        options.toolTip = "Options"

        add.toolTip = "Add a transcript from Teams, Zoom, Meet or a text file"
        let root = DropView()
        root.onFiles = { [meetings] in meetings.add($0) }
        addChild(list)
        for view in [back, record, add, list.view, options] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        NSLayoutConstraint.activate([
            back.topAnchor.constraint(equalTo: root.topAnchor), back.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 20), back.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -16), back.heightAnchor.constraint(equalToConstant: 30),
            record.topAnchor.constraint(equalTo: back.bottomAnchor, constant: 6), record.leadingAnchor.constraint(equalTo: back.leadingAnchor), record.trailingAnchor.constraint(equalTo: back.trailingAnchor), record.heightAnchor.constraint(equalToConstant: 30),
            add.topAnchor.constraint(equalTo: record.bottomAnchor), add.leadingAnchor.constraint(equalTo: back.leadingAnchor), add.trailingAnchor.constraint(equalTo: back.trailingAnchor), add.heightAnchor.constraint(equalToConstant: 30),
            list.view.topAnchor.constraint(equalTo: add.bottomAnchor, constant: 10), list.view.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 10), list.view.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -10),
            list.view.bottomAnchor.constraint(equalTo: options.topAnchor, constant: -10),
            options.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 14), options.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -12),
        ])
        view = root
        menuNeedsUpdate(options.menu!)
        subscription = meetings.changed.sink { [weak self] in self?.refresh() }
        refresh()
    }

    private func refresh() {
        record.title = meetings.isRecording ? " Stop Recording" : " Record"
        record.image = NSImage(systemSymbolName: meetings.isRecording ? "stop.circle.fill" : "record.circle", accessibilityDescription: nil)
        record.contentTintColor = meetings.isRecording ? .systemRed : nil
        // The one thing to do here has the one colour.
        record.symbolConfiguration = .init(pointSize: 13, weight: .medium).applying(.init(paletteColors: [.systemRed]))
        Task {
            let entries = await meetings.list()
            list.show(entries, writing: Set(entries.map(\.id).filter { meetings.state(of: $0) != nil }))
        }
    }

    func delete(_ id: String) {
        meetings.delete(id)
        if id == selected { onGone() }
    }
    @objc private func toggle() { meetings.toggle() }
    @objc private func choose() { meetings.chooseFiles(for: view.window) }
    @objc private func goBack() { onBack() }
}

/// What stands beside the list before a meeting is open: the newest one opens by itself.
@MainActor
final class MeetingsViewController: NSViewController {
    private let meetings: Meetings, onOpen: (String) -> Void
    private let empty = NSStackView(), record = NSButton()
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
        let title = NSTextField(labelWithString: "Your first meeting"), detail = NSTextField(labelWithString: "Record one, or add a transcript. It stays on this Mac.")
        title.font = .systemFont(ofSize: 22, weight: .semibold)
        detail.font = .systemFont(ofSize: 14)
        detail.textColor = .secondaryLabelColor
        record.bezelStyle = .rounded
        record.controlSize = .large
        record.imagePosition = .imageLeading
        record.target = self
        record.action = #selector(toggle)
        let add = NSButton(title: "Add Transcript", target: self, action: #selector(choose)), example = NSButton(title: "Try an example", target: self, action: #selector(tryExample))
        add.bezelStyle = .rounded
        add.controlSize = .large
        example.isBordered = false
        example.contentTintColor = .secondaryLabelColor
        let ways = NSStackView(views: [record, add])
        ways.spacing = 10
        empty.setViews([title, detail, ways, example], in: .center)
        empty.orientation = .vertical
        empty.spacing = 6
        empty.setCustomSpacing(18, after: detail)
        empty.setCustomSpacing(14, after: ways)
        empty.isHidden = true
        empty.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(empty)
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
            if let newest { onOpen(newest.id) } else { empty.isHidden = false }
        }
    }
    @objc private func toggle() { meetings.toggle() }
    @objc private func choose() { meetings.chooseFiles(for: view.window) }
    @objc private func tryExample() { meetings.addExample() }
}

extension MeetingsSidebarController: NSMenuDelegate {
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        // The first item of a pull-down is what the button shows.
        let face = NSMenuItem(title: "", action: nil, keyEquivalent: "")
        face.image = NSImage(systemSymbolName: "ellipsis.circle", accessibilityDescription: "Options")?.withSymbolConfiguration(.init(pointSize: 16, weight: .regular))
        menu.addItem(face)
        let ask = NSMenuItem(title: "Ask When a Call Starts", action: #selector(toggleAsking), keyEquivalent: "")
        ask.state = meetings.asksForCalls ? .on : .off
        ask.target = self
        menu.addItem(ask)
        let example = NSMenuItem(title: "Add an Example Meeting", action: #selector(addExample), keyEquivalent: "")
        example.target = self
        menu.addItem(example)
        guard meetings.asksForCalls, !meetings.neverAsked.isEmpty else { return }
        menu.addItem(.separator())
        for name in meetings.neverAsked {
            let item = NSMenuItem(title: "Ask for \(name) Again", action: #selector(askAgain(_:)), keyEquivalent: "")
            item.representedObject = name
            item.target = self
            menu.addItem(item)
        }
    }
    @objc private func addExample() { meetings.addExample() }
    @objc private func toggleAsking() { meetings.asksForCalls.toggle() }
    @objc private func askAgain(_ item: NSMenuItem) { meetings.neverAsked.removeAll { $0 == item.representedObject as? String } }
}

/// One meeting: its page, or what happens until there is one.
@MainActor
final class MeetingViewController: NSViewController {
    let id: String
    private let meetings: Meetings, onDelete: (String) -> Void
    /// Written before the page was there.
    private var waitingNotes: (notes: [MeetingDocument.Note], title: String)?
    private var page: MeetingPageController?
    private let heading = NSTextField(labelWithString: ""), detail = NSTextField(labelWithString: "")
    private let bar = NSProgressIndicator(), retry = NSButton(title: "Write It Down", target: nil, action: nil)
    private let waiting = NSStackView()
    private var subscription: AnyCancellable?

    init(id: String, meetings: Meetings, onDelete: @escaping (String) -> Void = { _ in }) {
        self.id = id
        self.meetings = meetings
        self.onDelete = onDelete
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
        refresh()
    }

    /// For the right end of the window's header.
    private(set) lazy var headerItems: [NSButton] = [("square.and.arrow.up", "Copy or save", #selector(share(_:))), ("ellipsis", "More", #selector(more(_:))), ("sidebar.right", "Transcript", #selector(toggleTranscript))].map { symbol, name, action in
        let button = NSButton(image: NSImage(systemSymbolName: symbol, accessibilityDescription: name)!, target: self, action: action)
        // Quiet until the pointer is there.
        button.bezelStyle = .accessoryBar
        button.showsBorderOnlyWhileMouseInside = true
        button.contentTintColor = .secondaryLabelColor
        button.symbolConfiguration = .init(pointSize: 14, weight: .medium)
        button.toolTip = name
        button.widthAnchor.constraint(equalToConstant: 32).isActive = true
        button.heightAnchor.constraint(equalToConstant: 28).isActive = true
        return button
    }
    private func showItems() { for (index, item) in headerItems.enumerated() where index != 1 { item.isHidden = page == nil } }
    @objc private func toggleTranscript() { page?.toggleTranscript() }
    @objc private func share(_ sender: NSButton) { page?.share(from: sender) }
    /// What is rarely needed stands behind one button, and nothing that deletes beside Share.
    @objc private func more(_ sender: NSButton) {
        let menu = NSMenu()
        func item(_ title: String, _ symbol: String, _ action: Selector) {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
            (item.target, item.image) = (self, NSImage(systemSymbolName: symbol, accessibilityDescription: nil))
            menu.addItem(item)
        }
        if let page, page.summary != .working, MeetingSummary.isWorthwhile(page.document) { item(page.hasSummary ? "Summarise Again" : "Summarise", "sparkles", #selector(summarise)) }
        item("Show in Finder", "folder", #selector(reveal))
        menu.addItem(.separator())
        item("Move to Trash", "trash", #selector(trash))
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.isFlipped ? sender.bounds.maxY + 6 : -6), in: sender)
    }
    @objc private func summarise() { meetings.summarise(id) }
    @objc private func reveal() {
        Task { if let entry = try? await meetings.open(id)?.entry { NSWorkspace.shared.activateFileViewerSelecting([entry.folder]) } }
    }
    @objc private func trash() { onDelete(id) }

    /// Notes clemii wrote for this meeting.
    func add(_ notes: [MeetingDocument.Note], title: String) {
        guard let page else { waitingNotes = (notes, title); return }
        page.add(notes, title: Meetings.isUnnamed(page.document.title) && !title.isEmpty ? title : nil)
    }

    /// Saves what was typed a moment ago.
    func flush() { page?.flush() }

    @objc private func write() { meetings.write(id) }

    private func refresh() {
        showItems()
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
        page.onSummarise = { [meetings, id] in meetings.summarise(id) }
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
        else if document.notes == nil, MeetingSummary.isWorthwhile(document) { meetings.summarise(id) }
        refresh()
    }
}
