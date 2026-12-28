import AppKit
import ClemiiMeetings
import Combine

/// The Meetings page: a button to record, and what was recorded.
@MainActor
final class MeetingsViewController: NSViewController {
    private let meetings: Meetings
    private lazy var list = MeetingListController(open: { [onOpen] in onOpen($0.id) }, delete: { [meetings] in meetings.delete($0.id) })
    private let onOpen: (String) -> Void
    private let button = NSButton(), options = NSPopUpButton(frame: .zero, pullsDown: true)
    private var subscription: AnyCancellable?

    init(meetings: Meetings, onOpen: @escaping (String) -> Void) {
        self.meetings = meetings
        self.onOpen = onOpen
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        button.bezelStyle = .rounded
        button.controlSize = .large
        button.imagePosition = .imageLeading
        button.target = self
        button.action = #selector(toggle)
        button.setAccessibilityIdentifier("meetings.record")
        options.isBordered = false
        options.menu = NSMenu()
        options.menu?.delegate = self
        (options.cell as? NSPopUpButtonCell)?.arrowPosition = .noArrow
        options.setAccessibilityLabel("Options")
        options.toolTip = "Options"

        let bar = NSStackView(views: [button, NSView(), options])
        let root = ControlCenterBackgroundView()
        addChild(list)
        for view in [bar, list.view] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        // The bar stands over the list, which keeps to a width that is comfortable to read.
        let width = bar.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -72)
        width.priority = .defaultHigh
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: root.topAnchor, constant: 24), bar.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            width, bar.widthAnchor.constraint(lessThanOrEqualToConstant: 796),
            list.view.topAnchor.constraint(equalTo: bar.bottomAnchor, constant: 4), list.view.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            list.view.leadingAnchor.constraint(equalTo: root.leadingAnchor), list.view.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        ])
        view = root
        menuNeedsUpdate(options.menu!)
        subscription = meetings.changed.sink { [weak self] in self?.refresh() }
        refresh()
    }

    private func refresh() {
        button.title = meetings.isRecording ? "Stop Recording" : "Record"
        button.image = NSImage(systemSymbolName: meetings.isRecording ? "stop.fill" : "record.circle", accessibilityDescription: nil)
        Task {
            let entries = await meetings.list()
            list.show(entries, writing: Set(entries.map(\.id).filter { meetings.state(of: $0) != nil }))
        }
    }

    @objc private func toggle() { meetings.toggle() }
}

extension MeetingsViewController: NSMenuDelegate {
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
        guard meetings.asksForCalls, !meetings.neverAsked.isEmpty else { return }
        menu.addItem(.separator())
        for name in meetings.neverAsked {
            let item = NSMenuItem(title: "Ask for \(name) Again", action: #selector(askAgain(_:)), keyEquivalent: "")
            item.representedObject = name
            item.target = self
            menu.addItem(item)
        }
    }
    @objc private func toggleAsking() { meetings.asksForCalls.toggle() }
    @objc private func askAgain(_ item: NSMenuItem) { meetings.neverAsked.removeAll { $0 == item.representedObject as? String } }
}

/// One meeting: its page, or what happens until there is one.
@MainActor
final class MeetingViewController: NSViewController {
    private let id: String, meetings: Meetings
    private var page: MeetingPageController?
    private let heading = NSTextField(labelWithString: ""), detail = NSTextField(labelWithString: "")
    private let bar = NSProgressIndicator(), retry = NSButton(title: "Write It Down", target: nil, action: nil)
    private let waiting = NSStackView()
    private var subscription: AnyCancellable?

    init(id: String, meetings: Meetings) {
        self.id = id
        self.meetings = meetings
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = ControlCenterBackgroundView()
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

    /// Saves what was typed a moment ago.
    func flush() { page?.flush() }

    @objc private func write() { meetings.write(id) }

    private func refresh() {
        guard page == nil else { return }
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
        addChild(page)
        page.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(page.view)
        NSLayoutConstraint.activate([
            page.view.topAnchor.constraint(equalTo: view.topAnchor), page.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            page.view.leadingAnchor.constraint(equalTo: view.leadingAnchor), page.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
    }
}
