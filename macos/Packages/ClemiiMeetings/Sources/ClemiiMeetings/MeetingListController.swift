import AppKit

/// All meetings, newest first, for the side of the window. One click opens one, and it stays marked.
public final class MeetingListController: NSViewController, NSTableViewDataSource, NSTableViewDelegate, NSSearchFieldDelegate {
    private let table = NSTableView(), scroll = NSScrollView(), search = NSSearchField(), nothing = NSTextField(labelWithString: "")
    private var all: [MeetingStore.Entry] = [], rows: [MeetingStore.Entry] = [], writing: Set<String> = []
    private let open: (MeetingStore.Entry) -> Void, delete: (MeetingStore.Entry) -> Void
    /// The one that is open.
    public var selected: String? { didSet { if selected != oldValue { mark() } } }

    public init(open: @escaping (MeetingStore.Entry) -> Void, delete: @escaping (MeetingStore.Entry) -> Void) {
        self.open = open
        self.delete = delete
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    public override func loadView() {
        search.placeholderString = "Search meetings"
        search.font = .systemFont(ofSize: 12.5)
        search.delegate = self
        search.setAccessibilityIdentifier("meetings.search")
        table.addTableColumn(NSTableColumn(identifier: .init("meeting")))
        table.headerView = nil
        table.style = .plain
        table.backgroundColor = .clear
        table.rowHeight = 54
        table.intercellSpacing = NSSize(width: 0, height: 2)
        table.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
        table.focusRingType = .none
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.action = #selector(openClicked)
        table.setAccessibilityLabel("Meetings")
        let menu = NSMenu()
        menu.addItem(withTitle: "Show in Finder", action: #selector(reveal), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Move to Trash", action: #selector(trash), keyEquivalent: "").target = self
        table.menu = menu
        scroll.documentView = table
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false
        nothing.font = .systemFont(ofSize: 12.5)
        nothing.textColor = .secondaryLabelColor

        let root = NSView()
        for view in [search, scroll, nothing] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        NSLayoutConstraint.activate([
            search.topAnchor.constraint(equalTo: root.topAnchor), search.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 6), search.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -6), search.heightAnchor.constraint(equalToConstant: 30),
            scroll.topAnchor.constraint(equalTo: search.bottomAnchor, constant: 12), scroll.bottomAnchor.constraint(equalTo: root.bottomAnchor), scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            nothing.topAnchor.constraint(equalTo: scroll.topAnchor, constant: 6), nothing.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 12),
        ])
        view = root
        show([])
    }

    /// `writing` are the ones whose text is being written right now.
    public func show(_ meetings: [MeetingStore.Entry], writing: Set<String> = []) {
        loadViewIfNeeded()
        (all, self.writing) = (meetings, writing)
        filter()
    }

    /// By title, person or day, as people remember a meeting.
    private func filter() {
        let words = search.stringValue.lowercased().split(separator: " ")
        rows = all.filter { entry in
            let text = ([entry.title, Self.day(entry.created)] + entry.people).joined(separator: " ").lowercased()
            return words.allSatisfy { text.contains($0) }
        }
        nothing.stringValue = all.isEmpty ? "No meetings yet" : "Nothing found"
        nothing.isHidden = !rows.isEmpty
        table.reloadData()
        mark()
    }
    public func controlTextDidChange(_: Notification) { filter() }

    private func mark() {
        guard isViewLoaded else { return }
        if let row = rows.firstIndex(where: { $0.id == selected }) { table.selectRowIndexes([row], byExtendingSelection: false); table.scrollRowToVisible(row) }
        else { table.deselectAll(nil) }
    }

    static func day(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        let year = calendar.isDate(date, equalTo: .now, toGranularity: .year)
        return date.formatted(year ? .dateTime.weekday(.abbreviated).day().month(.abbreviated) : .dateTime.day().month(.abbreviated).year())
    }

    private func detail(_ entry: MeetingStore.Entry) -> String {
        if writing.contains(entry.id) { return "Writing it down" }
        if entry.isUnwritten { return "Not written down yet" }
        return "\(Self.day(entry.created)), \(entry.created.formatted(date: .omitted, time: .shortened))  ·  \(MeetingPageController.length(entry.seconds))"
    }

    public func numberOfRows(in tableView: NSTableView) -> Int { rows.count }
    public func tableView(_ tableView: NSTableView, rowViewForRow row: Int) -> NSTableRowView? { MeetingRow() }
    public func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
        let cell = NSTableCellView(), entry = rows[row]
        func label(_ text: String, _ size: CGFloat, _ weight: NSFont.Weight, _ color: NSColor) -> NSTextField {
            let label = NSTextField(labelWithString: text)
            label.font = .systemFont(ofSize: size, weight: weight)
            label.textColor = color
            label.lineBreakMode = .byTruncatingTail
            label.translatesAutoresizingMaskIntoConstraints = false
            label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            cell.addSubview(label)
            return label
        }
        let title = label(entry.title.isEmpty ? "Untitled" : entry.title, 13, .semibold, .labelColor), below = label(detail(entry), 12, .regular, .secondaryLabelColor)
        cell.textField = title
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 12), title.trailingAnchor.constraint(lessThanOrEqualTo: cell.trailingAnchor, constant: -10), title.topAnchor.constraint(equalTo: cell.topAnchor, constant: 10),
            below.leadingAnchor.constraint(equalTo: title.leadingAnchor), below.trailingAnchor.constraint(lessThanOrEqualTo: cell.trailingAnchor, constant: -10), below.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 2),
        ])
        return cell
    }

    private func entry(_ row: Int) -> MeetingStore.Entry? { rows.indices.contains(row) ? rows[row] : nil }
    @objc private func openClicked() { if let entry = entry(table.clickedRow) { open(entry) } else { mark() } }
    @objc private func reveal() { if let entry = entry(table.clickedRow) { NSWorkspace.shared.activateFileViewerSelecting([entry.folder]) } }
    @objc private func trash() { if let entry = entry(table.clickedRow) { delete(entry) } }
    /// Return opens, as a click does.
    public override func keyDown(with event: NSEvent) {
        if event.keyCode == 36, let entry = entry(table.selectedRow) { open(entry) } else { super.keyDown(with: event) }
    }
}

/// The open meeting stands on the deep green, whether the window is in front or not.
private final class MeetingRow: NSTableRowView {
    override var isSelected: Bool { didSet { colour(); needsDisplay = true } }
    override func didAddSubview(_ subview: NSView) { super.didAddSubview(subview); colour() }
    override func drawSelection(in dirty: NSRect) {
        MeetingColors.accent.setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 9, yRadius: 9).fill()
    }
    private func colour() {
        for case let cell as NSTableCellView in subviews {
            for case let label as NSTextField in cell.subviews { label.textColor = isSelected ? (label === cell.textField ? .white : .white.withAlphaComponent(0.8)) : label === cell.textField ? .labelColor : .secondaryLabelColor }
        }
    }
}
