import AppKit
import Combine

/// clemii AI: its features side by side as rows you can switch on right here, with
/// where each stands and the one next step, the way System Settings lists features.
@MainActor
final class ClemiiAIPageViewController: ControlCenterPageViewController {
    private let onNavigate: (ClemiiDestination) -> Void
    private var subscriptions = Set<AnyCancellable>()
    private var timer: Timer?
    private let liveWrite = AIFeatureSwitchCard(
        title: "Live Write",
        description: "Talk naturally. Ask for a text and clemii writes it; anything else is cleaned up in your words.",
        symbol: "text.bubble.fill",
        colors: AIFeatureIcon.liveWrite,
        identifier: "clemii.ai.livewrite"
    )
    private let assistant = AIFeatureSwitchCard(
        title: "Assistant",
        description: "A voice coworker that sees the window you\u{2019}re in and makes changes with you.",
        symbol: "cursorarrow.rays",
        colors: AIFeatureIcon.assistant,
        badge: "BETA",
        identifier: "clemii.ai.assistant"
    )

    private let notes = AIFeatureSwitchCard(
        title: "Meeting Notes",
        description: "Sums up every new meeting: what matters, who does what, what was decided.",
        symbol: "text.alignleft",
        colors: AIFeatureIcon.meetings,
        identifier: "clemii.ai.meetingnotes"
    )
    private let icon = NSImageView(), privacy = NSTextField(wrappingLabelWithString: "")
    private var header: AIPageHeader!

    init(coordinator: DictationCoordinator?, onNavigate: @escaping (ClemiiDestination) -> Void) {
        self.onNavigate = onNavigate
        super.init(nibName: nil, bundle: nil)
        if let coordinator { AIModelLibrary.shared.coordinator = coordinator }
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        super.loadView()
        stack.spacing = 12
        LLMRuntime.shared.refreshAppleAvailability()
        header = aiPageHeader(title: "clemii AI", detail: "")
        addFullWidth(header)
        stack.setCustomSpacing(22, after: stack.arrangedSubviews.last!)
        for card in [liveWrite, notes, assistant] {
            card.toggle.controlSize = .small
            addFullWidth(card)
        }
        liveWrite.onOpen = { [weak self] in self?.onNavigate(.liveWrite()) }
        liveWrite.onToggle = { [weak self] on in
            if !LiveWriteStatus.setEnabled(on) { self?.onNavigate(.liveWrite(focusEnableAI: true)) }
            self?.refresh()
        }
        liveWrite.onAction = { [weak self] in
            if !LiveWriteStatus.downloadRecommendedEngine() { self?.onNavigate(.liveWrite(focusEnableAI: true)) }
            self?.refresh()
        }
        notes.onOpen = { [weak self] in self?.onNavigate(.meetingNotes) }
        notes.onAction = notes.onOpen
        notes.onToggle = { [weak self] on in
            MeetingNotes.isOn = on
            if on, MeetingNotes.engines.isEmpty { self?.onNavigate(.meetingNotes) }
            self?.refresh()
        }
        assistant.onOpen = { [weak self] in self?.onNavigate(.assistant) }
        assistant.onToggle = { [weak self] on in AssistantStatus.setEnabled(on); self?.refresh() }
        assistant.onSecondaryAction = { [weak self] in AssistantSetupFlow.shared.cancel(); self?.refresh() }
        assistant.onAction = { [weak self] in
            AssistantStatus.performNextStep()
            self?.onNavigate(.assistant)
        }

        icon.contentTintColor = .secondaryLabelColor
        privacy.font = .systemFont(ofSize: 12); privacy.textColor = .secondaryLabelColor
        let footer = NSStackView(views: [icon, privacy]); footer.spacing = 9; footer.alignment = .top
        stack.setCustomSpacing(18, after: assistant)
        addFullWidth(footer)
        AIModelLibrary.shared.changes.merge(with: AssistantSetupFlow.shared.changes)
            .merge(with: Settings.shared.didChange)
            .merge(with: LLMRuntime.shared.stateChange)
            .merge(with: MeetingNotes.changes)
            .receive(on: RunLoop.main).sink { [weak self] in self?.refresh() }.store(in: &subscriptions)
        refresh()
    }
    override func viewWillAppear() {
        super.viewWillAppear()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in self?.refresh() }
        }
    }
    override func viewWillDisappear() { super.viewWillDisappear(); timer?.invalidate(); timer = nil }

    private func refresh() {
        // What is said about privacy has to be true for what was chosen.
        let sent = [(Settings.shared.liveWriteEnabled && Settings.shared.llmProvider == .chatGPT, "Live Write"), (MeetingNotes.chosen == .chatGPT, "Meeting Notes"), (Settings.shared.assistantEnabled && CoworkerModelSettings.isCloud, "Assistant")].filter(\.0).map(\.1)
        header.detail = sent.isEmpty ? "Private AI that runs on this Mac. Turn on what you need." : "Turn on what you need."
        privacy.stringValue = sent.isEmpty
            ? "Personal by design. Your voice, writing and screen are processed on this Mac. Model downloads are the only thing that uses the internet."
            : "\(sent.formatted(.list(type: .and).locale(Locale(identifier: "en")))) \(sent.count == 1 ? "uses" : "use") your ChatGPT plan and \(sent.count == 1 ? "sends" : "send") text\(sent.contains("Assistant") ? ", and for Assistant pictures of the window you\u{2019}re in," : "") to OpenAI. Everything else is processed on this Mac."
        icon.image = NSImage(systemSymbolName: sent.isEmpty ? "lock.shield" : "cloud", accessibilityDescription: nil)
        let writer = MeetingNotes.engines.first?.provider.displayName
        notes.update(isOn: MeetingNotes.isOn, status: writer.map { MeetingNotes.isOn ? "Written by \($0)" : "Off. You can still ask for a summary." } ?? "Nobody can write them yet", tone: writer == nil ? .attention : MeetingNotes.isOn ? .ready : .neutral, action: writer == nil && MeetingNotes.isOn ? "Choose Who Writes" : nil)
        let writing = LiveWriteStatus.current()
        liveWrite.update(isOn: writing.isOn, status: writing.text, tone: writing.tone, action: writing.action, progress: writing.progress)
        let coworker = AssistantStatus.current()
        assistant.update(isOn: coworker.isOn, status: coworker.text, tone: coworker.tone, action: coworker.action, secondary: coworker.secondary, progress: coworker.progress)
    }
}
