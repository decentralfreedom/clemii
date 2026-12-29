import AppKit

enum ClemiiDestination: Hashable {
    case dashboard
    case timeSaved(range: ActivityRange = .sevenDays)
    case activity(range: ActivityRange = .sevenDays)
    case history(recordID: UUID? = nil)
    case meetings
    case meeting(id: String)
    case general
    case transcription
    case vocabulary
    case transcriptionEngine(SpeechEngine)
    case liveWrite(focusEnableAI: Bool = false)
    case ai
    case assistant
    case interface
    case verifiedMessages
    case permissions(focusFirstMissing: Bool = false)
    case about

    var title: String {
        switch self {
        case .dashboard: return "Dashboard"
        case .timeSaved: return "Time Saved"
        case .activity: return "Activity"
        case .history: return "History"
        case .meetings: return "Meetings"
        case .meeting: return "Meeting"
        case .general: return "General"
        case .transcription: return "Transcription"
        case .vocabulary: return "Vocabulary"
        case .transcriptionEngine(let engine): return engine.familyName
        case .liveWrite: return "Updraft"
        case .ai: return "clemii AI"
        case .assistant: return "Orbit"
        case .interface: return "HUD & Menu"
        case .verifiedMessages: return "Verified Messages"
        case .permissions: return "Permissions"
        case .about: return "About"
        }
    }

    /// Drill-in pages return to their parent through the header's back button.
    var parent: ClemiiDestination? {
        switch self {
        case .liveWrite, .assistant: return .ai
        case .timeSaved, .activity, .history: return .dashboard
        case .interface: return .general
        case .meeting: return .meetings
        case .transcriptionEngine: return .transcription
        default: return nil
        }
    }

    var identity: String {
        switch self {
        case .dashboard: return "dashboard"
        case .timeSaved: return "time-saved"
        case .activity: return "activity"
        case .history: return "history"
        case .meetings: return "meetings"
        case .meeting: return "meeting"
        case .general: return "general"
        case .transcription: return "transcription"
        case .vocabulary: return "vocabulary"
        case .transcriptionEngine: return "transcription-engine"
        case .liveWrite: return "live-write"
        case .ai: return "ai"
        case .assistant: return "assistant"
        case .interface: return "interface"
        case .verifiedMessages: return "verified-messages"
        case .permissions: return "permissions"
        case .about: return "about"
        }
    }
}

@MainActor
final class ClemiiControlCenterViewController: NSViewController {
    private weak var coordinator: DictationCoordinator?
    private let previewMode: Bool, meetings: Meetings
    private let updateCheckPreference: UpdateCheckPreference?
    private let sidebar = NSVisualEffectView()
    private let searchField = NSSearchField()
    private let navigationStack = NSStackView()
    private let detailHost = NSView()
    private let titleLabel = NSTextField(labelWithString: "Dashboard")
    private let backButton = NSButton()
    private let contentHost = NSView(), header = NSVisualEffectView(), paper = NSBox()
    private let navigationScroll = NSScrollView()
    /// Meetings have the whole window: their list takes the place of the sidebar.
    private lazy var meetingsSidebar = MeetingsSidebarController(meetings: meetings, onBack: { [weak self] in self.map { $0.navigate(to: $0.outside) } }, onOpen: { [weak self] in self?.navigate(to: .meeting(id: $0)) })
    /// Where the way back from the meetings leads.
    private var outside: ClemiiDestination = .dashboard
    private lazy var belowHeader: NSLayoutConstraint = self.contentHost.topAnchor.constraint(equalTo: self.header.bottomAnchor)
    private lazy var toTheTop: NSLayoutConstraint = self.contentHost.topAnchor.constraint(equalTo: self.detailHost.topAnchor)
    private var navigationRows: [String: SidebarRowView] = [:]
    private var currentController: NSViewController?
    private var dashboardRange: ActivityRange = .sevenDays
    private(set) var destination: ClemiiDestination = .dashboard
    /// clemii AI covers the whole window and brings its own menu.
    private lazy var aiPlace: AIPlaceViewController = {
        let isNew = ProcessInfo.processInfo.arguments.contains("--preview-assistant-setup-flow")
        // A preview keeps nothing for the real app.
        let model = previewMode ? AIPlaceModel(mac: .pretended(isNew: isNew), coordinator: coordinator, defaults: Self.forgetful()) : AIPlaceModel(coordinator: coordinator)
        model.onBack = { [weak self] in self.map { $0.navigate(to: $0.outside) } }
        return AIPlaceViewController(model: model)
    }()
    private static func forgetful() -> UserDefaults {
        UserDefaults.standard.removePersistentDomain(forName: "clemii.preview")
        return UserDefaults(suiteName: "clemii.preview") ?? .standard
    }

    var onDestinationChanged: ((ClemiiDestination) -> Void)?

    init(
        coordinator: DictationCoordinator?,
        previewMode: Bool = false,
        updateCheckPreference: UpdateCheckPreference? = nil,
        meetings: Meetings? = nil
    ) {
        self.meetings = meetings ?? .shared
        self.coordinator = coordinator
        self.previewMode = previewMode
        self.updateCheckPreference = updateCheckPreference
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let root = NSView(frame: NSRect(x: 0, y: 0, width: 1040, height: 720))
        root.wantsLayer = true
        view = root

        sidebar.material = .sidebar
        sidebar.blendingMode = .behindWindow
        sidebar.state = .active
        sidebar.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(sidebar)

        detailHost.wantsLayer = true
        detailHost.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(detailHost)

        NSLayoutConstraint.activate([
            sidebar.topAnchor.constraint(equalTo: root.topAnchor),
            sidebar.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            sidebar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            sidebar.widthAnchor.constraint(equalToConstant: ControlCenterStyle.sidebarWidth),
            detailHost.topAnchor.constraint(equalTo: root.topAnchor),
            detailHost.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            detailHost.leadingAnchor.constraint(equalTo: sidebar.trailingAnchor),
            detailHost.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        ])

        buildSidebar()
        buildDetail()
        navigate(to: .dashboard)
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        // The window would otherwise focus the sidebar search field and draw its
        // focus ring on open; search starts when the user clicks or types into it.
        view.window?.makeFirstResponder(nil)
    }

    func navigate(to destination: ClemiiDestination) {
        loadViewIfNeeded()
        // The same meeting again would lose the place on its page.
        if case .meeting(let id) = destination, (currentController as? MeetingViewController)?.id == id { return }
        let was = self.destination
        self.destination = destination
        if Self.isAI(destination) {
            goIntoAI(destination)
            onDestinationChanged?(destination)
            return
        }
        defer { if Self.isAI(was) { goOutOfAI() } }
        titleLabel.stringValue = destination.title
        var isMeetings = destination == .meetings
        if case .meeting(let id) = destination { isMeetings = true; meetingsSidebar.selected = id; titleLabel.stringValue = "" }
        else if isMeetings { meetingsSidebar.selected = nil } else { outside = destination }
        showMeetingsSidebar(isMeetings)
        // A meeting is one sheet of paper up to the top of the window, with its own buttons.
        header.isHidden = isMeetings
        paper.isHidden = !isMeetings
        (belowHeader.isActive, toTheTop.isActive) = (false, false)
        (isMeetings ? toTheTop : belowHeader).isActive = true
        let selectedIdentity = destination.parent?.identity ?? destination.identity
        for (identity, row) in navigationRows { row.isSelected = identity == selectedIdentity }
        if !isMeetings, let parent = destination.parent {
            backButton.title = parent.title
            backButton.toolTip = "Back to \(parent.title)"
            backButton.image = NSImage(
                systemSymbolName: "chevron.backward",
                accessibilityDescription: "Back to \(parent.title)"
            )
            backButton.isHidden = false
        } else {
            backButton.isHidden = true
        }

        let controller = makeController(for: destination)
        let old = currentController?.view, place = old.map { detailHost.convert($0.bounds, from: $0) }
        if let currentController {
            currentController.view.removeFromSuperview()
            currentController.removeFromParent()
        }
        addChild(controller)
        controller.view.translatesAutoresizingMaskIntoConstraints = false
        contentHost.addSubview(controller.view)
        NSLayoutConstraint.activate([
            controller.view.topAnchor.constraint(equalTo: contentHost.topAnchor),
            controller.view.bottomAnchor.constraint(equalTo: contentHost.bottomAnchor),
            controller.view.leadingAnchor.constraint(equalTo: contentHost.leadingAnchor),
            controller.view.trailingAnchor.constraint(equalTo: contentHost.trailingAnchor),
        ])
        currentController = controller
        arrive(from: was, over: old, at: place)
        onDestinationChanged?(destination)
    }

    // MARK: Going into clemii AI

    private static func isAI(_ destination: ClemiiDestination) -> Bool { destination == .ai || destination.parent == .ai }

    private func goIntoAI(_ destination: ClemiiDestination) {
        let wish: AIFeature? = switch destination { case .assistant: .orbit; case .liveWrite: .updraft; default: nil }
        let isThere = aiPlace.parent != nil
        aiPlace.model.open(wish)
        guard !isThere else { return }
        flush()
        addChild(aiPlace)
        aiPlace.view.frame = view.bounds
        aiPlace.view.autoresizingMask = [.width, .height]
        aiPlace.view.wantsLayer = true
        view.addSubview(aiPlace.view)
        view.window?.makeFirstResponder(nil)
        zoom(aiPlace.view, isComing: true) { [weak self] in
            guard let self, Self.isAI(self.destination) else { return }
            // What is covered neither draws nor works.
            for view in [sidebar, detailHost] { view.isHidden = true }
            currentController?.view.removeFromSuperview()
            currentController?.removeFromParent()
            currentController = nil
        }
    }
    private func goOutOfAI() {
        for view in [sidebar, detailHost] { view.isHidden = false }
        aiPlace.removeFromParent()
        zoom(aiPlace.view, isComing: false) { [weak self] in
            if let self, !Self.isAI(destination) { aiPlace.view.removeFromSuperview() }
        }
    }
    private func zoom(_ place: NSView, isComing: Bool, then: @escaping @MainActor () -> Void) {
        guard let layer = place.layer, view.window?.isVisible == true else { return then() }
        let isStill = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        CATransaction.begin()
        CATransaction.setCompletionBlock { MainActor.assumeIsolated { then() } }
        func animate(_ path: String, _ from: Any, _ to: Any) {
            let change = CABasicAnimation(keyPath: path)
            (change.fromValue, change.toValue, change.duration) = (isComing ? from : to, isComing ? to : from, isStill ? 0.2 : 0.5)
            change.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1)
            // It stays away until it is taken out, or it would flash once more.
            (change.fillMode, change.isRemovedOnCompletion) = (.forwards, isComing)
            layer.add(change, forKey: "zoom." + path)
        }
        animate("opacity", 0, 1)
        if !isStill {
            let x = layer.bounds.width * (0.5 - layer.anchorPoint.x), y = layer.bounds.height * (0.5 - layer.anchorPoint.y)
            let far = CATransform3DTranslate(CATransform3DScale(CATransform3DMakeTranslation(x, y, 0), 0.93, 0.93, 1), -x, -y, 0)
            animate("transform", far, CATransform3DIdentity)
        }
        CATransaction.commit()
    }

    // MARK: Going into Meetings

    private static func isMeetings(_ destination: ClemiiDestination) -> Bool { destination == .meetings || destination.parent == .meetings }
    private var leaving: NSView?

    /// Meetings is a room of its own: going in, the page before comes towards you and dissolves while
    /// the new one rises from behind it into focus. Going back is the same the other way round.
    /// The old page itself leaves, for a moment longer on the screen. A picture of it, as before, took
    /// more than two seconds for the dashboard and held everything up.
    private func arrive(from: ClemiiDestination, over before: NSView?, at place: NSRect?) {
        let goesIn = Self.isMeetings(destination), wasIn = Self.isMeetings(from)
        guard let before, let place, let layer = contentHost.layer, view.window?.isVisible == true, goesIn != wasIn else { return }
        leaving?.removeFromSuperview()
        leaving = nil
        let isStill = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, long = isStill ? 0.2 : 0.5
        // A meeting saves when its page goes, so that one goes at once.
        if goesIn {
            before.translatesAutoresizingMaskIntoConstraints = true
            before.frame = place
            before.autoresizingMask = []
            let gone = GonePage(frame: detailHost.bounds)
            gone.wantsLayer = true
            gone.addSubview(before)
            detailHost.addSubview(gone)
            leaving = gone
        }

        func animate(_ layer: CALayer, _ path: String, _ values: (Any, Any), _ long: Double) {
            let change = CABasicAnimation(keyPath: path)
            (change.fromValue, change.toValue, change.duration) = (values.0, values.1, long)
            change.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1)
            layer.add(change, forKey: "arrive." + path)
        }
        /// Around the middle, wherever the layer has its anchor.
        func scaled(_ layer: CALayer, _ by: CGFloat) -> CATransform3D {
            let x = layer.bounds.width * (0.5 - layer.anchorPoint.x), y = layer.bounds.height * (0.5 - layer.anchorPoint.y)
            return CATransform3DTranslate(CATransform3DScale(CATransform3DMakeTranslation(x, y, 0), by, by, 1), -x, -y, 0)
        }
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak self, weak leaving] in MainActor.assumeIsolated {
            guard let leaving, self?.leaving === leaving else { return }
            leaving.removeFromSuperview()
            self?.leaving = nil
        } }
        let old = leaving?.layer
        if let old {
            old.opacity = 0
            animate(old, "opacity", (1, 0), long * 0.6)
        }
        animate(layer, "opacity", (0, 1), long * 0.8)
        if !isStill {
            if let old { animate(old, "transform", (CATransform3DIdentity, scaled(old, 1.09)), long) }
            animate(layer, "transform", (scaled(layer, goesIn ? 0.93 : 1.06), CATransform3DIdentity), long)
            for side in goesIn ? [meetingsSidebar.view] : [navigationScroll, searchField] {
                guard let layer = side.layer else { continue }
                animate(layer, "opacity", (0, 1), long * 0.7)
                animate(layer, "transform", (CATransform3DMakeTranslation(goesIn ? 26 : -26, 0, 0), CATransform3DIdentity), long)
            }
        }
        CATransaction.commit()
    }

    /// Hands over what was typed a moment ago, before the app ends.
    func flush() { (currentController as? MeetingViewController)?.flush() }

    private func showMeetingsSidebar(_ isShown: Bool) {
        for view in [searchField, navigationScroll] { view.isHidden = isShown }
        if isShown, meetingsSidebar.parent == nil {
            meetingsSidebar.onGone = { [weak self] in self?.navigate(to: .meetings) }
            addChild(meetingsSidebar)
            meetingsSidebar.view.translatesAutoresizingMaskIntoConstraints = false
            sidebar.addSubview(meetingsSidebar.view)
            NSLayoutConstraint.activate([
                meetingsSidebar.view.topAnchor.constraint(equalTo: sidebar.safeAreaLayoutGuide.topAnchor, constant: 14), meetingsSidebar.view.bottomAnchor.constraint(equalTo: sidebar.bottomAnchor),
                meetingsSidebar.view.leadingAnchor.constraint(equalTo: sidebar.leadingAnchor), meetingsSidebar.view.trailingAnchor.constraint(equalTo: sidebar.trailingAnchor),
            ])
        }
        if meetingsSidebar.isViewLoaded { meetingsSidebar.view.isHidden = !isShown }
    }

    private func buildSidebar() {
        searchField.placeholderString = "Search clemii"
        searchField.font = .systemFont(ofSize: 12.5)
        searchField.translatesAutoresizingMaskIntoConstraints = false
        searchField.target = self
        searchField.action = #selector(searchChanged(_:))
        sidebar.addSubview(searchField)

        navigationStack.orientation = .vertical
        navigationStack.alignment = .leading
        navigationStack.spacing = 3
        navigationStack.translatesAutoresizingMaskIntoConstraints = false
        navigationScroll.translatesAutoresizingMaskIntoConstraints = false
        navigationScroll.drawsBackground = false
        navigationScroll.hasVerticalScroller = true
        navigationScroll.autohidesScrollers = true
        let navigationDocument = ControlCenterFlippedDocumentView()
        navigationDocument.translatesAutoresizingMaskIntoConstraints = false
        navigationScroll.documentView = navigationDocument
        sidebar.addSubview(navigationScroll)
        navigationDocument.addSubview(navigationStack)

        NSLayoutConstraint.activate([
            navigationScroll.topAnchor.constraint(equalTo: searchField.bottomAnchor, constant: 16),
            navigationScroll.leadingAnchor.constraint(equalTo: sidebar.leadingAnchor),
            navigationScroll.trailingAnchor.constraint(equalTo: sidebar.trailingAnchor),
            navigationScroll.bottomAnchor.constraint(equalTo: sidebar.bottomAnchor, constant: -14),
            navigationDocument.widthAnchor.constraint(equalTo: navigationScroll.contentView.widthAnchor),
            navigationStack.topAnchor.constraint(equalTo: navigationDocument.topAnchor),
            navigationStack.bottomAnchor.constraint(equalTo: navigationDocument.bottomAnchor),
            navigationStack.leadingAnchor.constraint(equalTo: navigationDocument.leadingAnchor, constant: 10),
            navigationStack.trailingAnchor.constraint(equalTo: navigationDocument.trailingAnchor, constant: -10),
        ])

        addNavigation(.dashboard, symbol: "chart.bar.xaxis")
        addNavigation(.meetings, symbol: "person.2.wave.2")
        // Reached from the Dashboard and General; here only when somebody searches for them.
        addNavigation(.activity(), symbol: "square.grid.2x2", onlyFound: true)
        addNavigation(.history(), symbol: "clock.arrow.circlepath", onlyFound: true)
        addNavigation(.interface, symbol: "menubar.rectangle", onlyFound: true)

        addGroupHeader("Workflow")
        addNavigation(.transcription, symbol: "waveform")
        addNavigation(.vocabulary, symbol: "character.book.closed.fill")
        addNavigation(.ai, symbol: "sparkles")

        addGroupHeader("Privacy")
        addNavigation(.verifiedMessages, symbol: "checkmark.seal.fill")
        addNavigation(.permissions(), symbol: "hand.raised.fill")

        addGroupHeader("App")
        addNavigation(.general, symbol: "gearshape.fill")
        addNavigation(.about, symbol: "info.circle.fill")

        NSLayoutConstraint.activate([
            searchField.topAnchor.constraint(equalTo: sidebar.safeAreaLayoutGuide.topAnchor, constant: 18),
            searchField.leadingAnchor.constraint(equalTo: sidebar.leadingAnchor, constant: 16),
            searchField.trailingAnchor.constraint(equalTo: sidebar.trailingAnchor, constant: -16),
            searchField.heightAnchor.constraint(equalToConstant: 30),
        ])
    }

    private func buildDetail() {
        (paper.boxType, paper.titlePosition, paper.borderWidth, paper.fillColor) = (.custom, .noTitle, 0, .textBackgroundColor)
        paper.frame = detailHost.bounds
        paper.autoresizingMask = [.width, .height]
        paper.isHidden = true
        detailHost.addSubview(paper)
        header.material = .headerView
        header.blendingMode = .withinWindow
        header.state = .active
        header.translatesAutoresizingMaskIntoConstraints = false
        detailHost.addSubview(header)

        titleLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        titleLabel.textColor = .labelColor
        titleLabel.alignment = .center
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        header.addSubview(titleLabel)

        backButton.title = "Dashboard"
        backButton.image = NSImage(
            systemSymbolName: "chevron.backward",
            accessibilityDescription: "Back to Dashboard"
        )
        backButton.imagePosition = .imageLeading
        backButton.font = .systemFont(ofSize: 13, weight: .medium)
        backButton.bezelStyle = .accessoryBarAction
        backButton.isBordered = false
        backButton.target = self
        backButton.action = #selector(navigateBack(_:))
        ClemiiShortcuts.bind(backButton, to: .back)
        backButton.toolTip = "Back to Dashboard"
        backButton.isHidden = true
        backButton.setAccessibilityIdentifier("control-center-back")
        backButton.translatesAutoresizingMaskIntoConstraints = false
        header.addSubview(backButton)

        let separator = NSBox()
        separator.boxType = .separator
        separator.translatesAutoresizingMaskIntoConstraints = false
        header.addSubview(separator)

        contentHost.wantsLayer = true
        detailHost.clipsToBounds = true
        contentHost.translatesAutoresizingMaskIntoConstraints = false
        detailHost.addSubview(contentHost)

        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: detailHost.topAnchor),
            header.leadingAnchor.constraint(equalTo: detailHost.leadingAnchor),
            header.trailingAnchor.constraint(equalTo: detailHost.trailingAnchor),
            header.heightAnchor.constraint(equalToConstant: 52),
            backButton.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 16),
            backButton.centerYAnchor.constraint(equalTo: header.centerYAnchor, constant: 1),
            titleLabel.centerXAnchor.constraint(equalTo: header.centerXAnchor),
            titleLabel.centerYAnchor.constraint(equalTo: header.centerYAnchor, constant: 1),
            separator.leadingAnchor.constraint(equalTo: header.leadingAnchor),
            separator.trailingAnchor.constraint(equalTo: header.trailingAnchor),
            separator.bottomAnchor.constraint(equalTo: header.bottomAnchor),
            contentHost.bottomAnchor.constraint(equalTo: detailHost.bottomAnchor),
            contentHost.leadingAnchor.constraint(equalTo: detailHost.leadingAnchor),
            contentHost.trailingAnchor.constraint(equalTo: detailHost.trailingAnchor),
        ])
    }

    private func addNavigation(_ destination: ClemiiDestination, symbol: String, badge: String? = nil, onlyFound: Bool = false) {
        let row = SidebarRowView(title: destination.title, symbol: symbol, badge: badge)
        row.onClick = { [weak self] in self?.navigate(to: destination) }
        navigationRows[destination.identity] = row
        (row.isOnlyFound, row.isHidden) = (onlyFound, onlyFound)
        navigationStack.addArrangedSubview(row)
        row.widthAnchor.constraint(equalTo: navigationStack.widthAnchor).isActive = true
    }

    private func addGroupHeader(_ title: String) {
        let label = NSTextField(labelWithString: title)
        label.font = .systemFont(ofSize: 10, weight: .semibold)
        label.textColor = .tertiaryLabelColor
        label.translatesAutoresizingMaskIntoConstraints = false

        let host = NSView()
        host.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(label)
        NSLayoutConstraint.activate([
            host.heightAnchor.constraint(equalToConstant: 28),
            label.leadingAnchor.constraint(equalTo: host.leadingAnchor, constant: 12),
            label.bottomAnchor.constraint(equalTo: host.bottomAnchor, constant: -4),
        ])
        navigationStack.addArrangedSubview(host)
        host.widthAnchor.constraint(equalTo: navigationStack.widthAnchor).isActive = true
    }

    private func makeController(for destination: ClemiiDestination) -> NSViewController {
        switch destination {
        case .dashboard:
            return DashboardViewController(
                previewMode: previewMode,
                initialRange: dashboardRange,
                onNavigate: { [weak self] in self?.navigate(to: $0) },
                onRangeChanged: { [weak self] in self?.dashboardRange = $0 }
            )
        case .timeSaved(let range):
            dashboardRange = range
            return TimeSavedInsightsViewController(
                initialRange: range,
                previewMode: previewMode,
                onRangeChanged: { [weak self] in self?.dashboardRange = $0 }
            )
        case .activity(let range):
            return ActivityBreakdownViewController(
                initialRange: range,
                previewMode: previewMode
            )
        case .history:
            return HistoryViewController(previewMode: previewMode)
        case .meetings:
            return MeetingsViewController(meetings: meetings, onOpen: { [weak self] in self?.navigate(to: .meeting(id: $0)) })
        case .meeting(let id):
            return MeetingViewController(id: id, meetings: meetings)
        case .general:
            return GeneralSettingsPageViewController(
                coordinator: coordinator,
                onOpenHUD: { [weak self] in self?.navigate(to: .interface) },
                onShowShortcuts: { [weak self] in self?.showKeyboardShortcuts() }
            )
        case .transcription:
            return TranscriptionSettingsPageViewController(
                coordinator: coordinator,
                onOpenEngine: { [weak self] in self?.navigate(to: .transcriptionEngine($0)) }
            )
        case .vocabulary:
            return VocabularyPageViewController(coordinator: coordinator, previewMode: previewMode)
        case .transcriptionEngine(let engine):
            return TranscriptionEngineModelsViewController(engine: engine, coordinator: coordinator)
        case .ai, .assistant, .liveWrite:
            return aiPlace
        case .interface:
            return InterfaceSettingsPageViewController()
        case .verifiedMessages:
            return VerifiedMessagesSettingsPageViewController(coordinator: coordinator)
        case .permissions(let focusFirstMissing):
            return PermissionsSettingsPageViewController(focusFirstMissing: focusFirstMissing)
        case .about:
            return AboutSettingsPageViewController(updateCheckPreference: updateCheckPreference)
        }
    }

    /// The rows of the sidebar as they stand.
    var shownNavigation: [String] { navigationStack.arrangedSubviews.compactMap { $0 as? SidebarRowView }.filter { !$0.isHidden }.compactMap { $0.accessibilityLabel() } }

    @objc private func searchChanged(_ sender: NSSearchField) { search(sender.stringValue) }
    func search(_ text: String) {
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        for row in navigationRows.values {
            row.isHidden = query.isEmpty ? row.isOnlyFound : !row.searchText.contains(query)
        }
    }

    /// KS-001: the list of every shortcut, as a sheet on this window. One at a time.
    @objc func showKeyboardShortcuts() {
        loadViewIfNeeded()
        guard !(presentedViewControllers ?? []).contains(where: { $0 is KeyboardShortcutsSheetController }) else { return }
        presentAsSheet(KeyboardShortcutsSheetController())
    }

    @objc private func navigateBack(_ sender: Any?) {
        navigate(to: destination.parent ?? .dashboard)
    }
}

@MainActor
private final class SidebarRowView: NSView {
    let searchText: String
    var isOnlyFound = false
    var onClick: (() -> Void)?
    var isSelected = false { didSet { updateBackground() } }

    private let iconView = NSImageView()
    private let titleLabel = NSTextField(labelWithString: "")
    private let badgeLabel = NSTextField(labelWithString: "")
    private var trackingArea: NSTrackingArea?
    private var isHovered = false { didSet { updateBackground() } }

    init(title: String, symbol: String, badge: String? = nil) {
        searchText = (title + " " + (badge ?? "") + (title == "clemii AI" ? " orbit updraft live write personas assistant screen recording models voice chatgpt quiet apps" : title == "Meetings" ? " record call transcript notes summary summaries" : "")).lowercased()
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        layer?.cornerRadius = 7
        layer?.cornerCurve = .continuous

        iconView.image = NSImage(systemSymbolName: symbol, accessibilityDescription: title)
        iconView.symbolConfiguration = .init(pointSize: 13, weight: .medium)
        iconView.contentTintColor = .labelColor
        iconView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(iconView)

        titleLabel.stringValue = title
        titleLabel.font = .systemFont(ofSize: 13, weight: .medium)
        titleLabel.textColor = .labelColor
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        addSubview(titleLabel)

        badgeLabel.stringValue = badge ?? ""
        badgeLabel.font = .systemFont(ofSize: 10, weight: .medium)
        badgeLabel.textColor = .secondaryLabelColor
        badgeLabel.translatesAutoresizingMaskIntoConstraints = false
        addSubview(badgeLabel)

        NSLayoutConstraint.activate([
            badgeLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
            badgeLabel.centerYAnchor.constraint(equalTo: centerYAnchor),
            heightAnchor.constraint(equalToConstant: 34),
            iconView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            iconView.centerYAnchor.constraint(equalTo: centerYAnchor),
            iconView.widthAnchor.constraint(equalToConstant: 18),
            iconView.heightAnchor.constraint(equalToConstant: 18),
            titleLabel.leadingAnchor.constraint(equalTo: iconView.trailingAnchor, constant: 9),
            titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: badgeLabel.leadingAnchor, constant: -6),
            titleLabel.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])

        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel(title)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let trackingArea { removeTrackingArea(trackingArea) }
        let area = NSTrackingArea(rect: bounds, options: [.activeAlways, .mouseEnteredAndExited], owner: self)
        addTrackingArea(area)
        trackingArea = area
    }

    override func mouseEntered(with event: NSEvent) { isHovered = true }
    override func mouseExited(with event: NSEvent) { isHovered = false }
    override func mouseDown(with event: NSEvent) { onClick?() }
    override func accessibilityPerformPress() -> Bool { onClick?(); return true }

    private func updateBackground() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            if isSelected {
                layer?.backgroundColor = NSColor.controlAccentColor.withAlphaComponent(0.82).cgColor
                titleLabel.textColor = .white
                badgeLabel.textColor = .white
                iconView.contentTintColor = .white
            } else {
                layer?.backgroundColor = isHovered
                    ? NSColor.labelColor.withAlphaComponent(0.07).cgColor
                    : NSColor.clear.cgColor
                titleLabel.textColor = .labelColor
                badgeLabel.textColor = .secondaryLabelColor
                iconView.contentTintColor = .labelColor
            }
        }
    }
}

/// A page on its way out: it is only looked at, clicks go to the new one below.
private final class GonePage: NSView {
    override func hitTest(_: NSPoint) -> NSView? { nil }
}
