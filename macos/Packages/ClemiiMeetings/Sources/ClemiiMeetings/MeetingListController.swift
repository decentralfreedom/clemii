import AppKit

/// All meetings, newest first, by day. One click opens a page.
public final class MeetingListController: NSViewController, NSTableViewDataSource, NSTableViewDelegate {
    private enum Row { case day(String), meeting(MeetingStore.Entry) }
    private let table = NSTableView(), scroll = NSScrollView(), empty = NSStackView()
    private var rows: [Row] = [], writing: Set<String> = []
    private let open: (MeetingStore.Entry) -> Void, delete: (MeetingStore.Entry) -> Void

    public init(open: @escaping (MeetingStore.Entry) -> Void, delete: @escaping (MeetingStore.Entry) -> Void) {
        self.open = open
        self.delete = delete
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    public override func loadView() {
        table.addTableColumn(NSTableColumn(identifier: .init("meeting")))
        table.headerView = nil
        table.style = .plain
        table.backgroundColor = .clear
        table.selectionHighlightStyle = .regular
        table.intercellSpacing = NSSize(width: 0, height: 2)
        table.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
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
        scroll.drawsBackground = false
        scroll.automaticallyAdjustsContentInsets = false
        scroll.contentInsets = NSEdgeInsets(top: 20, left: 0, bottom: 20, right: 0)

        let title = NSTextField(labelWithString: "Nothing said yet.")
        title.font = .systemFont(ofSize: 22, weight: .semibold)
        let detail = NSTextField(labelWithString: "Your meetings appear here. They stay on this Mac.")
        detail.font = .systemFont(ofSize: 14)
        detail.textColor = .secondaryLabelColor
        empty.setViews([title, detail], in: .center)
        empty.orientation = .vertical
        empty.spacing = 6

        let root = NSView()
        for view in [scroll, empty] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        let width = scroll.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -48)
        width.priority = .defaultHigh
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: root.topAnchor), scroll.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            scroll.centerXAnchor.constraint(equalTo: root.centerXAnchor), width, scroll.widthAnchor.constraint(lessThanOrEqualToConstant: 820),
            empty.centerXAnchor.constraint(equalTo: root.centerXAnchor), empty.centerYAnchor.constraint(equalTo: root.centerYAnchor, constant: -20),
        ])
        view = root
        show([])
    }

    /// `writing` are the ones whose text is being written right now.
    public func show(_ meetings: [MeetingStore.Entry], writing: Set<String> = []) {
        loadViewIfNeeded()
        self.writing = writing
        var last = ""
        rows = meetings.flatMap { entry -> [Row] in
            let day = Self.day(entry.created)
            defer { last = day }
            return (day == last ? [] : [.day(day)]) + [.meeting(entry)]
        }
        empty.isHidden = !rows.isEmpty
        scroll.isHidden = rows.isEmpty
        table.reloadData()
    }

    static func day(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        let year = calendar.isDate(date, equalTo: .now, toGranularity: .year)
        return date.formatted(year ? .dateTime.weekday(.wide).day().month(.wide) : .dateTime.day().month(.wide).year())
    }

    public func numberOfRows(in tableView: NSTableView) -> Int { rows.count }
    public func tableView(_ tableView: NSTableView, heightOfRow row: Int) -> CGFloat {
        if case .day = rows[row] { row == 0 ? 32 : 52 } else { 60 }
    }
    public func tableView(_ tableView: NSTableView, shouldSelectRow row: Int) -> Bool { if case .meeting = rows[row] { true } else { false } }

    public func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
        let cell = NSTableCellView()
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
        switch rows[row] {
        case .day(let day):
            let name = label(day, 13, .semibold, .secondaryLabelColor)
            NSLayoutConstraint.activate([name.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 12), name.bottomAnchor.constraint(equalTo: cell.bottomAnchor, constant: -8)])
        case .meeting(let entry):
            let title = label(entry.title.isEmpty ? "Untitled" : entry.title, 16, .semibold, .labelColor)
            let people = label(state(entry), 13, .regular, .secondaryLabelColor)
            let time = label("\(entry.created.formatted(date: .omitted, time: .shortened))  ·  \(MeetingPageController.length(entry.seconds))", 13, .regular, .secondaryLabelColor)
            time.setContentCompressionResistancePriority(.required, for: .horizontal)
            NSLayoutConstraint.activate([
                title.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 12), title.topAnchor.constraint(equalTo: cell.topAnchor, constant: 10),
                title.trailingAnchor.constraint(lessThanOrEqualTo: time.leadingAnchor, constant: -16),
                people.leadingAnchor.constraint(equalTo: title.leadingAnchor), people.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 2),
                people.trailingAnchor.constraint(lessThanOrEqualTo: time.leadingAnchor, constant: -16),
                time.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -12), time.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
            ])
        }
        return cell
    }

    private func state(_ entry: MeetingStore.Entry) -> String {
        if writing.contains(entry.id) { return "Writing it down" }
        if entry.isUnwritten { return "Not written down yet" }
        return entry.people.isEmpty ? "Nobody spoke" : entry.people.joined(separator: ", ")
    }

    private func entry(_ row: Int) -> MeetingStore.Entry? {
        guard rows.indices.contains(row), case .meeting(let entry) = rows[row] else { return nil }
        return entry
    }
    @objc private func openClicked() { if let entry = entry(table.clickedRow) { open(entry) } }
    @objc private func reveal() { if let entry = entry(table.clickedRow) { NSWorkspace.shared.activateFileViewerSelecting([entry.folder]) } }
    @objc private func trash() { if let entry = entry(table.clickedRow) { delete(entry) } }
    /// Return opens, as a click does.
    public override func keyDown(with event: NSEvent) {
        if event.keyCode == 36, let entry = entry(table.selectedRow) { open(entry) } else { super.keyDown(with: event) }
    }
}
