import AppKit

/// All meetings, newest first, for the side of the window. One click opens one, and it stays marked.
public final class MeetingListController: NSViewController, NSTableViewDataSource, NSTableViewDelegate, NSSearchFieldDelegate, NSMenuDelegate {
    private let table = MeetingTable(), scroll = NSScrollView(), search = NSSearchField(), nothing = NSTextField(labelWithString: "")
    private var all: [MeetingStore.Entry] = [], rows: [MeetingStore.Entry] = [], writing: Set<String> = []
    private let open: (MeetingStore.Entry) -> Void, delete: ([MeetingStore.Entry]) -> Void
    /// Reads a meeting, to send, copy or save it from here.
    public var onRead: (@MainActor (MeetingStore.Entry) async -> MeetingDocument?)?
    /// Asks for a new summary of a meeting.
    public var onSummarise: ((_ entry: MeetingStore.Entry, _ focus: String?) -> Void)?
    /// Finds meetings by anything in them.
    public var onSearch: ((String) async -> [String: MeetingSearch.Found])?
    /// What is searched for has changed; nothing when the field is empty.
    public var onWords: (([String]) -> Void)?
    /// A result was chosen: the passage it leads to.
    public var onResult: ((_ entry: MeetingStore.Entry, _ block: String) -> Void)?
    private var asked = "", found: [String: MeetingSearch.Found]?, looking: Task<Void, Never>?
    /// The one that is open.
    public var selected: String? { didSet { if selected != oldValue { mark() } } }

    public init(open: @escaping (MeetingStore.Entry) -> Void, delete: @escaping ([MeetingStore.Entry]) -> Void) {
        self.open = open
        self.delete = delete
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    public override func loadView() {
        search.placeholderString = "Search"
        search.setAccessibilityLabel("Search meetings")
        // The cross in the field does not count as typing.
        (search.target, search.action, search.sendsSearchStringImmediately) = (self, #selector(searched), true)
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
        // Command or Shift and a click select several, as in Finder.
        table.allowsMultipleSelection = true
        let menu = NSMenu()
        menu.delegate = self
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
        if !asked.isEmpty { look() }
        filter()
    }

    public func controlTextDidChange(_: Notification) { searched() }
    @objc private func searched() {
        let wanted = search.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard wanted != asked else { return }
        asked = wanted
        onWords?(MeetingSearch.words(wanted))
        looking?.cancel()
        looking = nil
        guard !wanted.isEmpty else { found = nil; return filter() }
        look()
    }
    /// Away from the main thread. Until the answer is there the list stays as it is.
    private func look() {
        looking?.cancel()
        looking = Task { [weak self, asked] in
            guard let answer = await self?.onSearch?(asked), let self, !Task.isCancelled else { return }
            looking = nil
            found = answer
            filter()
        }
    }
    public func search(for words: String) {
        search.stringValue = words
        searched()
    }
    public func endSearch() { search(for: "") }
    /// Return opens the first result, the arrow goes on into the list.
    public func control(_: NSControl, textView _: NSTextView, doCommandBy selector: Selector) -> Bool {
        switch selector {
        case #selector(NSResponder.insertNewline) where !asked.isEmpty && looking == nil && !rows.isEmpty: choose(rows[0])
        case #selector(NSResponder.moveDown) where !rows.isEmpty:
            table.selectRowIndexes([0], byExtendingSelection: false)
            view.window?.makeFirstResponder(table)
        case #selector(NSResponder.cancelOperation) where !asked.isEmpty: endSearch()
        default: return false
        }
        return true
    }
    private func choose(_ entry: MeetingStore.Entry) {
        open(entry)
        if let block = found?[entry.id]?.block { onResult?(entry, block) }
    }

    private func filter() {
        let chosen = table.numberOfSelectedRows > 1 ? Set(table.selectedRowIndexes.compactMap { entry($0)?.id }) : []
        rows = found.map { found in all.filter { found[$0.id] != nil } } ?? all
        nothing.stringValue = all.isEmpty ? "No meetings yet" : "Nothing found"
        nothing.isHidden = !rows.isEmpty
        table.reloadData()
        // Several that are selected stay so while the list is read again.
        let still = IndexSet(rows.indices.filter { chosen.contains(rows[$0].id) })
        if still.count > 1 { table.selectRowIndexes(still, byExtendingSelection: false) } else { mark() }
    }

    private func mark() {
        guard isViewLoaded else { return }
        if let row = rows.firstIndex(where: { $0.id == selected }) { table.selectRowIndexes([row], byExtendingSelection: false); table.scrollRowToVisible(row) }
        else { table.deselectAll(nil) }
    }

    nonisolated static func day(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        let year = calendar.isDate(date, equalTo: .now, toGranularity: .year)
        return date.formatted(year ? .dateTime.weekday(.abbreviated).day().month(.abbreviated) : .dateTime.day().month(.abbreviated).year())
    }

    private func detail(_ entry: MeetingStore.Entry) -> String {
        if writing.contains(entry.id) { return "Writing it down" }
        if entry.isUnwritten { return "Not written down yet" }
        return "\(Self.day(entry.created)), \(entry.created.formatted(date: .omitted, time: .shortened))\(entry.seconds > 0 ? "  ·  \(MeetingPageController.length(entry.seconds))" : "")"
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
        let title = label(entry.title.isEmpty ? "Untitled" : entry.title, 13, .medium, .labelColor), below = label(detail(entry), 11.5, .regular, .secondaryLabelColor)
        cell.textField = title
        if let found = found?[entry.id], found.block != nil { below.attributedStringValue = Self.passage(found, on: Self.day(entry.created)) }
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 12), title.trailingAnchor.constraint(lessThanOrEqualTo: cell.trailingAnchor, constant: -10), title.topAnchor.constraint(equalTo: cell.topAnchor, constant: 10),
            below.leadingAnchor.constraint(equalTo: title.leadingAnchor), below.trailingAnchor.constraint(lessThanOrEqualTo: cell.trailingAnchor, constant: -10), below.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 2),
        ])
        return cell
    }

    /// What was found, in place of the time and the length.
    private static func passage(_ found: MeetingSearch.Found, on day: String) -> NSAttributedString {
        let line = NSMutableParagraphStyle(), text = NSMutableAttributedString()
        line.lineBreakMode = .byTruncatingTail
        for (part, isHit) in [(day + "  ", false), (found.before, false), (found.hit, true), (found.after, false)] {
            text.append(NSAttributedString(string: part, attributes: [.font: NSFont.systemFont(ofSize: 11.5, weight: isHit ? .semibold : .regular), .foregroundColor: isHit ? NSColor.labelColor : .secondaryLabelColor, .paragraphStyle: line]))
        }
        return text
    }

    private func entry(_ row: Int) -> MeetingStore.Entry? { rows.indices.contains(row) ? rows[row] : nil }
    @objc private func openClicked() {
        // Selecting several opens none of them.
        guard table.numberOfSelectedRows < 2, NSApp.currentEvent?.modifierFlags.isDisjoint(with: [.command, .shift]) != false else { return }
        if let entry = entry(table.clickedRow) { choose(entry) } else { mark() }
    }

    /// A right click means the row under it, or all that are selected if it is one of them.
    func meant(_ row: Int) -> [MeetingStore.Entry] {
        (table.selectedRowIndexes.contains(row) ? table.selectedRowIndexes : IndexSet(rows.indices.filter { $0 == row })).compactMap(entry)
    }
    public func menuNeedsUpdate(_ menu: NSMenu) { fill(menu, for: meant(table.asked)) }
    func fill(_ menu: NSMenu, for entries: [MeetingStore.Entry]) {
        menu.removeAllItems()
        guard !entries.isEmpty else { return }
        func add(_ title: String, _ action: Selector) {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
            (item.target, item.representedObject) = (self, entries)
        }
        if entries.count == 1, !entries[0].isUnwritten {
            let entry = entries[0]
            MeetingShare(document: { [weak self] in await self?.onRead?(entry) }, place: { [weak self] in
                guard let self, let row = rows.firstIndex(where: { $0.id == entry.id }) else { return nil }
                return (table, table.rect(ofRow: row))
            }).add(to: menu)
            menu.addItem(.separator())
            add("Summarise Again…", #selector(summariseClicked))
            if onNotes != nil { add("Summary Settings…", #selector(notesClicked)) }
            menu.addItem(.separator())
        }
        add(entries.count == 1 ? "Delete" : "Delete \(entries.count) Meetings", #selector(deleteClicked))
    }
    @objc private func deleteClicked(_ item: NSMenuItem) { if let entries = item.representedObject as? [MeetingStore.Entry] { delete(entries) } }
    @objc private func summariseClicked(_ item: NSMenuItem) { if let entry = (item.representedObject as? [MeetingStore.Entry])?.first { askForFocus(entry) } }

    /// Asked to choose who writes.
    public var onNotes: (() -> Void)?
    @objc private func notesClicked() { onNotes?() }

    /// A new summary, with what matters most to the person first.
    private func askForFocus(_ entry: MeetingStore.Entry) {
        guard let row = rows.firstIndex(where: { $0.id == entry.id }) else { return }
        AskController.askForFocus(at: table.rect(ofRow: row), of: table, edge: .maxX) { [weak self] in self?.onSummarise?(entry, $0) }
    }
    func select(_ rows: IndexSet) { table.selectRowIndexes(rows, byExtendingSelection: false) }
    /// Return opens, as a click does; Delete deletes.
    public override func keyDown(with event: NSEvent) {
        let chosen = table.selectedRowIndexes.compactMap(entry)
        switch event.keyCode {
        case 36 where chosen.count == 1: choose(chosen[0])
        case 51 where !chosen.isEmpty, 117 where !chosen.isEmpty: delete(chosen)
        default: super.keyDown(with: event)
        }
    }
}

/// macOS draws a square frame round the row of a right click. Here it is as round as the row, as in
/// Notes, and stands round every row that is meant as long as the menu is open.
final class MeetingTable: NSTableView {
    /// The row under the right click.
    private(set) var asked = -1

    override func menu(for event: NSEvent) -> NSMenu? {
        asked = row(at: convert(event.locationInWindow, from: nil))
        guard asked >= 0 else { return nil }
        for row in selectedRowIndexes.contains(asked) ? selectedRowIndexes : [asked] { (rowView(atRow: row, makeIfNecessary: false) as? MeetingRow)?.isAsked = true }
        return menu
    }
    override func didCloseMenu(_ menu: NSMenu, with event: NSEvent?) {
        super.didCloseMenu(menu, with: event)
        enumerateAvailableRowViews { row, _ in (row as? MeetingRow)?.isAsked = false }
    }
}

/// The open meeting stands on a quiet ground, whether the window is in front or not.
private final class MeetingRow: NSTableRowView {
    var isAsked = false { didSet { needsDisplay = true } }
    // Over the ground of a selection, and under the words.
    override func drawBackground(in dirty: NSRect) { if !isSelected { frame() } }
    private func frame() {
        guard isAsked else { return }
        MeetingColors.accent.setStroke()
        let line = NSBezierPath(roundedRect: bounds.insetBy(dx: 1, dy: 1), xRadius: 8, yRadius: 8)
        line.lineWidth = 2
        line.stroke()
    }
    override var isSelected: Bool { didSet { needsDisplay = true } }
    // Otherwise the texts turn white on it.
    override var isEmphasized: Bool { get { false } set {} }
    override func drawSelection(in dirty: NSRect) {
        NSColor.labelColor.withAlphaComponent(0.09).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 9, yRadius: 9).fill()
        frame()
    }
}
