import AppKit
import AVFoundation
import Combine
import SwiftUI

@MainActor
final class GeneralSettingsPageViewController: ControlCenterPageViewController {
    private weak var coordinator: DictationCoordinator?
    private let hotkeyControl = HotkeyRecorderControl(combo: Settings.shared.hotkey)
    private let personaHotkeyControl = HotkeyRecorderControl(combo: Settings.shared.personaHotkey)
    private let composeHotkeyControl = HotkeyRecorderControl(combo: Settings.shared.composeHotkey)
    private let handsFreeHotkeyControl = HotkeyRecorderControl(combo: Settings.shared.handsFreeHotkey)
    /// HIG: a pop-up button for a choice whose options need descriptive labels.
    private let modeButton = NSPopUpButton()
    private var modeRow: ControlCenterKeyValueRow?
    private var handsFreeRow: ControlCenterKeyValueRow?
    private var globeKeyRow: ControlCenterKeyValueRow?
    private let globeKeyButton = NSButton(title: "Open Settings", target: nil, action: nil)
    private let shortcutsButton = NSButton(title: "Show All…", target: nil, action: nil)
    private let languageButton = NSPopUpButton()
    private let switchToWhisperButton = NSButton()
    private let qualityButton = NSPopUpButton()
    private var languageRow: ControlCenterKeyValueRow?
    private var qualityRow: ControlCenterKeyValueRow?
    private var subscriptions = Set<AnyCancellable>()
    private let autoPasteSwitch = NSSwitch()
    private let restoreClipboardSwitch = NSSwitch()
    /// LOGIN-003: reflects `SMAppService.mainApp.status`, read again whenever the page shows.
    let openAtLoginSwitch = NSSwitch()
    let openLoginItemsButton = NSButton(title: "Open Login Items", target: nil, action: nil)
    private(set) var openAtLoginRow: ControlCenterKeyValueRow?
    private let loginItem: LoginItemService
    private let onOpenHUD: () -> Void, onShowShortcuts: () -> Void

    init(
        coordinator: DictationCoordinator?,
        loginItem: LoginItemService = LoginItem.shared,
        onOpenHUD: @escaping () -> Void = {},
        onShowShortcuts: @escaping () -> Void = {}
    ) {
        self.coordinator = coordinator
        self.loginItem = loginItem
        self.onOpenHUD = onOpenHUD
        self.onShowShortcuts = onShowShortcuts
        super.init(nibName: nil, bundle: nil)
    }

    static func handsFreeSubtitle(settings: Settings = .shared) -> String {
        let limit = AudioRecorder.describe(limit: AudioRecorder.handsFreeMaxDuration)
        return "Talk for up to \(limit) without holding a key. Press \(settings.hotkey.displayName) to insert, \(ShortcutChord(KeyCombo.cancelDictation).displayName) to cancel."
    }

    required init?(coder: NSCoder) { fatalError() }

    /// DR-006: shown only while a short fn tap still reaches the macOS Globe key action.
    static let globeKeySubtitle = "A quick fn tap also opens the macOS emoji picker. Allow Accessibility so clemii keeps the tap, or set “Press 🌐 key to” to Do Nothing in Keyboard settings."

    static func showsGlobeKeyNotice(fnUsageType: Int?) -> Bool {
        let settings = Settings.shared
        return GlobeKeyEcho.needsSettingsNotice(
            shortcuts: [settings.hotkey, settings.handsFreeHotkey, settings.personaHotkey, settings.composeHotkey],
            accessibilityGranted: PermissionsChecker.isAccessibilityGranted,
            fnUsageType: fnUsageType
        )
    }

    /// The Globe key setting, read when General appears or clemii becomes active again.
    private var lastFnUsageType: Int?

    private func refreshGlobeKeyNotice(fnUsageType: Int?) {
        lastFnUsageType = fnUsageType
        globeKeyRow?.isHidden = !Self.showsGlobeKeyNotice(fnUsageType: fnUsageType)
    }

    override func viewWillAppear() {
        super.viewWillAppear()
        refreshGlobeKeyNotice(fnUsageType: GlobeKeyEcho.currentFnUsageType())
        refreshOpenAtLogin()
    }

    override func loadView() {
        super.loadView()
        addFullWidth(pageIntroduction(
            title: "Dictation controls",
            detail: "Choose how dictation starts, listens, and returns text to the app you are using."
        ))
        buildShortcutCard()
        buildBehaviorCard()
        buildMeetingsCard()
        buildHUDCard()
        buildStartupCard()
        buildSpeedCard()
        configureControls()
        Settings.shared.didChange
            .receive(on: RunLoop.main)
            .sink { [weak self] in self?.refresh() }
            .store(in: &subscriptions)
        refresh()
    }

    /// MEETING-08.
    private let callSwitch = NSSwitch(), askAgainButton = NSButton(title: "Ask Again", target: nil, action: nil)
    private var neverAskedRow: ControlCenterKeyValueRow?
    private func buildMeetingsCard() {
        callSwitch.setAccessibilityIdentifier("clemii.general.askForCalls")
        callSwitch.setAccessibilityLabel("Ask when a call starts")
        (callSwitch.target, callSwitch.action) = (self, #selector(callSwitchChanged))
        callSwitch.state = Meetings.shared.asksForCalls ? .on : .off
        askAgainButton.bezelStyle = .rounded
        (askAgainButton.target, askAgainButton.action) = (self, #selector(askAgain))
        let names = Meetings.shared.neverAsked
        let rows = NSStackView()
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = 0
        rows.addArrangedSubview(ControlCenterKeyValueRow(title: "Ask when a call starts", subtitle: "clemii notices calls in Zoom, Teams, Meet and others, and offers to record them. It hears nothing before you say yes.", trailing: callSwitch, showsSeparator: !names.isEmpty))
        if !names.isEmpty {
            let row = ControlCenterKeyValueRow(title: "Never asked", subtitle: names.joined(separator: ", "), trailing: askAgainButton, showsSeparator: false)
            neverAskedRow = row
            rows.addArrangedSubview(row)
        }
        for row in rows.arrangedSubviews { row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true }
        addFullWidth(sectionTitle("Meetings"))
        addFullWidth(makeCard(content: rows))
    }
    @objc private func callSwitchChanged() { Meetings.shared.asksForCalls = callSwitch.state == .on }
    @objc private func askAgain() {
        Meetings.shared.neverAsked = []
        neverAskedRow?.isHidden = true
    }

    /// HUD-001: what is seldom changed opens from here instead of standing in the sidebar.
    private func buildHUDCard() {
        let button = NSButton(title: "Open…", target: self, action: #selector(openHUD))
        button.bezelStyle = .rounded
        button.setAccessibilityIdentifier("clemii.general.openHUD")
        button.setAccessibilityLabel("Open HUD & Menu")
        let row = ControlCenterKeyValueRow(title: "HUD & Menu", subtitle: "Whether the floating HUD shows while you dictate, and where.", trailing: button, showsSeparator: false)
        let rows = NSStackView(views: [row])
        rows.orientation = .vertical
        rows.alignment = .leading
        row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true
        addFullWidth(sectionTitle("On screen"))
        addFullWidth(makeCard(content: rows))
    }
    @objc private func openHUD() { onOpenHUD() }

    /// LOGIN-003. clemii never turns this on by itself: a new install agrees in onboarding,
    /// an install from before that sees it off here.
    private func buildStartupCard() {
        openAtLoginSwitch.setAccessibilityIdentifier("clemii.general.openAtLogin")
        openAtLoginSwitch.setAccessibilityLabel("Open clemii at login")
        openAtLoginSwitch.target = self
        openAtLoginSwitch.action = #selector(openAtLoginChanged(_:))
        openLoginItemsButton.bezelStyle = .rounded
        openLoginItemsButton.setAccessibilityIdentifier("clemii.general.openLoginItems")
        openLoginItemsButton.target = self
        openLoginItemsButton.action = #selector(openLoginItems(_:))
        let trailing = NSStackView(views: [openLoginItemsButton, openAtLoginSwitch])
        trailing.orientation = .horizontal
        trailing.alignment = .centerY
        trailing.spacing = 12
        let row = ControlCenterKeyValueRow(
            title: "Open clemii at login",
            subtitle: LoginItem.defaultSubtitle,
            trailing: trailing,
            showsSeparator: false
        )
        openAtLoginRow = row
        let rows = NSStackView(views: [row])
        rows.orientation = .vertical
        rows.alignment = .leading
        row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true
        addFullWidth(sectionTitle("Startup"))
        addFullWidth(makeCard(content: rows))
        refreshOpenAtLogin()
    }

    func refreshOpenAtLogin() {
        let presentation = LoginItem.presentation(for: loginItem.status)
        openAtLoginSwitch.state = presentation.isOn ? .on : .off
        openAtLoginRow?.subtitle = presentation.subtitle
        openAtLoginRow?.subtitleColor = presentation.needsAttention ? DesignTokens.danger : .secondaryLabelColor
        openLoginItemsButton.isHidden = !presentation.showsOpenLoginItems
    }

    @objc func openAtLoginChanged(_ sender: NSSwitch) {
        LoginItem.apply(LoginItem.action(switchOn: sender.state == .on, status: loginItem.status), to: loginItem)
        refreshOpenAtLogin()
    }

    @objc private func openLoginItems(_ sender: Any?) {
        loginItem.openSystemSettingsLoginItems()
    }

    private func buildShortcutCard() {
        let rows = NSStackView()
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = 0
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Dictation shortcut",
            subtitle: "Starts dictation in any app.",
            trailing: hotkeyControl
        ))
        let globeKeyRow = ControlCenterKeyValueRow(
            title: "Quick fn taps",
            subtitle: Self.globeKeySubtitle,
            trailing: globeKeyButton
        )
        self.globeKeyRow = globeKeyRow
        rows.addArrangedSubview(globeKeyRow)
        let modeRow = ControlCenterKeyValueRow(
            title: "Recording mode",
            subtitle: Settings.shared.hotkeyMode.explanation,
            trailing: modeButton
        )
        self.modeRow = modeRow
        rows.addArrangedSubview(modeRow)
        let handsFreeRow = ControlCenterKeyValueRow(
            title: "Hands-free shortcut",
            subtitle: Self.handsFreeSubtitle(),
            trailing: handsFreeHotkeyControl
        )
        self.handsFreeRow = handsFreeRow
        rows.addArrangedSubview(handsFreeRow)
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Persona selector",
            subtitle: "Open the persona wheel without starting a recording.",
            trailing: personaHotkeyControl
        ))
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Compose shortcut",
            subtitle: "Edit a selection, reopen a clemii message, or start fresh.",
            trailing: composeHotkeyControl
        ))
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Keyboard shortcuts",
            subtitle: "Every shortcut clemii responds to, with the keys you chose.",
            trailing: shortcutsButton
        ))
        let languageControls = NSStackView(views: [switchToWhisperButton, languageButton])
        languageControls.orientation = .horizontal
        languageControls.alignment = .centerY
        languageControls.spacing = 8
        let languageRow = ControlCenterKeyValueRow(
            title: "Spoken language",
            subtitle: Self.languageSubtitle(language: Settings.shared.language, modelID: Settings.shared.modelID).text,
            trailing: languageControls
        )
        self.languageRow = languageRow
        rows.addArrangedSubview(languageRow)
        let qualityRow = ControlCenterKeyValueRow(
            title: "Recognition quality",
            subtitle: Self.qualitySubtitle(for: SpeechEngine.engine(for: Settings.shared.modelID)),
            trailing: qualityButton,
            showsSeparator: false
        )
        self.qualityRow = qualityRow
        rows.addArrangedSubview(qualityRow)
        for row in rows.arrangedSubviews { row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true }
        addFullWidth(sectionTitle("Dictation"))
        addFullWidth(makeCard(content: rows))
    }

    private func buildBehaviorCard() {
        let rows = NSStackView()
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = 0
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Auto-paste",
            subtitle: "Insert completed text into the focused app.",
            trailing: autoPasteSwitch
        ))
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Restore clipboard",
            subtitle: "Put the previous clipboard contents back after auto-paste.",
            trailing: restoreClipboardSwitch,
            showsSeparator: false
        ))
        for row in rows.arrangedSubviews { row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true }
        addFullWidth(sectionTitle("After dictation"))
        addFullWidth(makeCard(content: rows))

        #if APP_STORE
        addFullWidth(subtitle("The Mac App Store build copies text to the clipboard instead of auto-pasting."))
        #else
        addFullWidth(subtitle("Auto-paste requires Accessibility permission. Clipboard-only output remains available without it."))
        #endif
    }

    /// R7: the wait from key release to inserted text, measured on this Mac.
    private func buildSpeedCard() {
        let rows = NSStackView()
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = 0
        let store = DictationTimingStore.shared
        let entries: [(String, String, DictationWaitSummary?)] = [
            ("Dictation", "From releasing the key to text in your app.", store.summary(writing: false)),
            ("With clemii AI", "When Live Write or a persona writes the text.", store.summary(writing: true)),
        ]
        for (index, entry) in entries.enumerated() {
            let value = NSTextField(labelWithString: Self.speedText(entry.2))
            value.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
            value.textColor = entry.2 == nil ? .tertiaryLabelColor : .labelColor
            value.setAccessibilityIdentifier("clemii.general.speed.\(index)")
            rows.addArrangedSubview(ControlCenterKeyValueRow(
                title: entry.0, subtitle: entry.1, trailing: value, showsSeparator: index < entries.count - 1
            ))
        }
        for row in rows.arrangedSubviews { row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true }
        addFullWidth(sectionTitle("Speed on this Mac"))
        addFullWidth(makeCard(content: rows))
        addFullWidth(subtitle("Measured over your last 50 dictations and stored only on this Mac. clemii keeps only the times, never what you said, and never sends them anywhere."))
    }

    static func speedText(_ summary: DictationWaitSummary?) -> String {
        guard let summary else { return "Not measured yet" }
        func seconds(_ value: Double) -> String { value.formatted(.number.precision(.fractionLength(1))) + " s" }
        return "\(seconds(summary.median)) typical · 9 in 10 under \(seconds(summary.p90))"
    }

    private func configureControls() {
        bind(hotkeyControl, to: .dictation) { Settings.shared.hotkey = $0 }
        bind(handsFreeHotkeyControl, to: .handsFree) { Settings.shared.handsFreeHotkey = $0 }
        bind(personaHotkeyControl, to: .persona) { Settings.shared.personaHotkey = $0 }
        bind(composeHotkeyControl, to: .compose) { Settings.shared.composeHotkey = $0 }

        for mode in Settings.HotkeyMode.allCases {
            modeButton.addItem(withTitle: mode.title)
            modeButton.lastItem?.representedObject = mode.rawValue
        }
        modeButton.setAccessibilityIdentifier("clemii.general.recordingMode")
        modeButton.target = self
        modeButton.action = #selector(modeChanged(_:))

        globeKeyButton.bezelStyle = .rounded
        globeKeyButton.setAccessibilityIdentifier("clemii.general.globeKeySettings")
        globeKeyButton.target = self
        globeKeyButton.action = #selector(openGlobeKeySettings(_:))
        globeKeyRow?.setAccessibilityIdentifier("clemii.general.globeKeyNotice")
        // Accessibility is granted in System Settings, so look again when clemii comes back.
        NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.refreshGlobeKeyNotice(fnUsageType: GlobeKeyEcho.currentFnUsageType())
                // The user may have changed the login item in System Settings meanwhile.
                self?.refreshOpenAtLogin()
            }
            .store(in: &subscriptions)

        shortcutsButton.bezelStyle = .rounded
        shortcutsButton.setAccessibilityIdentifier("clemii.general.showShortcuts")
        shortcutsButton.target = self
        shortcutsButton.action = #selector(showShortcuts(_:))

        for option in LanguageOption.popular {
            languageButton.addItem(withTitle: option.displayName)
            languageButton.lastItem?.representedObject = option.code
        }
        languageButton.target = self
        languageButton.action = #selector(languageChanged(_:))

        for quality in Settings.TranscriptionQuality.allCases {
            qualityButton.addItem(withTitle: quality.displayName)
            qualityButton.lastItem?.representedObject = quality.rawValue
        }
        qualityButton.target = self
        qualityButton.action = #selector(qualityChanged(_:))

        switchToWhisperButton.title = "Switch to Whisper"
        switchToWhisperButton.bezelStyle = .rounded
        switchToWhisperButton.controlSize = .small
        switchToWhisperButton.target = self
        switchToWhisperButton.action = #selector(switchToWhisper(_:))

        autoPasteSwitch.target = self
        autoPasteSwitch.action = #selector(autoPasteChanged(_:))
        restoreClipboardSwitch.target = self
        restoreClipboardSwitch.action = #selector(restoreClipboardChanged(_:))
    }

    /// A recorded shortcut that another global shortcut already uses is refused with a beep.
    /// The coordinator applies the new keys through `Settings.didChange`.
    private func bind(_ control: HotkeyRecorderControl, to shortcut: Settings.GlobalShortcut,
                      store: @escaping (KeyCombo) -> Void) {
        control.onChange = { [weak control] combo in
            guard !Settings.shared.isTaken(combo, byAnotherThan: shortcut) else {
                NSSound.beep()
                control?.combo = Settings.shared.combo(for: shortcut)
                return
            }
            store(combo)
        }
    }

    @objc private func showShortcuts(_ sender: Any?) { onShowShortcuts() }

    /// Accessibility lets clemii keep the tap; the App Store build cannot have it, so it
    /// opens Keyboard settings, where the Globe key can be set to Do Nothing.
    @objc private func openGlobeKeySettings(_ sender: Any?) {
        #if APP_STORE
        if let url = URL(string: "x-apple.systempreferences:com.apple.Keyboard-Settings.extension") {
            NSWorkspace.shared.open(url)
        }
        #else
        PermissionsChecker.openAccessibilitySettings()
        #endif
    }

    private func refresh() {
        let mode = Settings.shared.hotkeyMode
        modeButton.selectItem(at: Settings.HotkeyMode.allCases.firstIndex(of: mode) ?? 0)
        modeRow?.subtitle = mode.explanation
        handsFreeRow?.subtitle = Self.handsFreeSubtitle()
        refreshGlobeKeyNotice(fnUsageType: lastFnUsageType)
        languageButton.selectItem(at: LanguageOption.popular.firstIndex { $0.code == Settings.shared.language } ?? 0)
        qualityButton.selectItem(at: Settings.TranscriptionQuality.allCases.firstIndex(of: Settings.shared.transcriptionQuality) ?? 1)
        let engine = SpeechEngine.engine(for: Settings.shared.modelID)
        qualityButton.isEnabled = engine == .whisperKit
        qualityRow?.subtitle = Self.qualitySubtitle(for: engine)
        let language = Self.languageSubtitle(language: Settings.shared.language, modelID: Settings.shared.modelID)
        languageRow?.subtitle = language.text
        languageRow?.subtitleColor = language.isUnsupported ? DesignTokens.danger : .secondaryLabelColor
        switchToWhisperButton.isHidden = !language.isUnsupported
        autoPasteSwitch.state = Settings.shared.autoInsert ? .on : .off
        restoreClipboardSwitch.state = Settings.shared.restoreClipboard ? .on : .off
        restoreClipboardSwitch.isEnabled = Settings.shared.autoInsert
        #if APP_STORE
        autoPasteSwitch.isEnabled = false
        autoPasteSwitch.state = .off
        #endif
    }

    @objc private func modeChanged(_ sender: NSPopUpButton) {
        guard let raw = sender.selectedItem?.representedObject as? String,
              let mode = Settings.HotkeyMode(rawValue: raw) else { return }
        Settings.shared.hotkeyMode = mode
    }
    @objc private func languageChanged(_ sender: NSPopUpButton) {
        guard let code = sender.selectedItem?.representedObject as? String else { return }
        Settings.shared.language = code
    }
    @objc private func switchToWhisper(_ sender: Any?) {
        Settings.shared.modelID = Self.bestAvailableWhisperModelID()
        Task { await coordinator?.prepareModelInBackground() }
    }

    /// The most capable Whisper model already on this Mac, so switching never downloads.
    static func bestAvailableWhisperModelID() -> String {
        let available = ModelManager.availableIDs()
        let candidates = ModelCatalogService.shared.models.value
            .filter { $0.engine == .whisperKit && $0.multilingual && available.contains($0.id) }
            .sorted { ($0.approximateSizeMB ?? 0) > ($1.approximateSizeMB ?? 0) }
        return candidates.first?.id ?? ModelInfo.defaultModelID
    }

    static func qualitySubtitle(for engine: SpeechEngine) -> String {
        switch engine {
        case .whisperKit: return "Balanced retries only when decoding appears unreliable."
        case .fluidAudio: return "Parakeet always decodes at full quality."
        }
    }

    static func languageSubtitle(language: String, modelID: String) -> (text: String, isUnsupported: Bool) {
        let engine = SpeechEngine.engine(for: modelID)
        let supported = ModelInfo.info(for: modelID)?.supports(language: language)
            ?? (engine == .whisperKit || ParakeetModel.supportedLanguages.contains(language) || language == "auto")
        if !supported {
            return ("\(LanguageOption.displayName(for: language)) is not supported by \(engine.familyName).", true)
        }
        if engine == .fluidAudio, language == LanguageOption.auto.code {
            return ("Parakeet detects 25 European languages automatically.", false)
        }
        return ("Used by the active \(engine.familyName) model.", false)
    }

    @objc private func qualityChanged(_ sender: NSPopUpButton) {
        guard let raw = sender.selectedItem?.representedObject as? String,
              let quality = Settings.TranscriptionQuality(rawValue: raw) else { return }
        Settings.shared.transcriptionQuality = quality
    }
    @objc private func autoPasteChanged(_ sender: NSSwitch) {
        Settings.shared.autoInsert = sender.state == .on
        refresh()
    }
    @objc private func restoreClipboardChanged(_ sender: NSSwitch) {
        Settings.shared.restoreClipboard = sender.state == .on
    }
}

@MainActor
final class InterfaceSettingsPageViewController: ControlCenterPageViewController {
    private let showHUDSwitch = NSSwitch()
    private let positionControl = NSSegmentedControl(labels: ["Bottom", "Top"], trackingMode: .selectOne, target: nil, action: nil)
    private let hudStateControl = NSSegmentedControl(
        labels: ["Listening", "Processing", "Writing", "Signing", "Inserted"],
        trackingMode: .selectOne,
        target: nil,
        action: nil
    )
    private let hudPreview = HUDSettingsPreviewView()

    override func loadView() {
        super.loadView()
        addFullWidth(pageIntroduction(
            title: "HUD & Menu",
            detail: "Choose where the floating HUD sits and preview every live state."
        ))
        let rows = NSStackView()
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = 0
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Show floating HUD",
            subtitle: "Display recording and processing state while dictating.",
            trailing: showHUDSwitch
        ))
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "HUD position",
            trailing: positionControl
        ))
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Preview state",
            subtitle: "Click through the states shown while dictating.",
            trailing: hudStateControl,
            showsSeparator: false
        ))
        for row in rows.arrangedSubviews { row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true }
        addFullWidth(sectionTitle("Floating HUD"))
        addFullWidth(makeCard(content: rows))

        hudPreview.translatesAutoresizingMaskIntoConstraints = false
        hudPreview.heightAnchor.constraint(equalToConstant: 300).isActive = true
        addFullWidth(hudPreview)

        showHUDSwitch.target = self
        showHUDSwitch.action = #selector(showHUDChanged(_:))
        positionControl.target = self
        positionControl.action = #selector(positionChanged(_:))
        hudStateControl.target = self
        hudStateControl.action = #selector(hudStateChanged(_:))
        hudStateControl.selectedSegment = 0
        refresh()
    }

    private func refresh() {
        showHUDSwitch.state = Settings.shared.showHUD ? .on : .off
        positionControl.selectedSegment = Settings.shared.hudPosition == .bottom ? 0 : 1
        positionControl.isEnabled = Settings.shared.showHUD
        hudPreview.position = Settings.shared.hudPosition
        hudPreview.isEnabled = Settings.shared.showHUD
        hudPreview.isVerified = Settings.shared.verifiedMessagesEnabled
    }

    @objc private func showHUDChanged(_ sender: NSSwitch) {
        Settings.shared.showHUD = sender.state == .on
        refresh()
    }
    @objc private func positionChanged(_ sender: NSSegmentedControl) {
        Settings.shared.hudPosition = sender.selectedSegment == 0 ? .bottom : .top
        refresh()
    }
    @objc private func hudStateChanged(_ sender: NSSegmentedControl) {
        // Writing is the processing state while Live Write's engine works on the text.
        let states: [(ClemiiState, Bool)] = [(.listening, false), (.processing, false), (.processing, true), (.signing, false), (.inserted, false)]
        guard states.indices.contains(sender.selectedSegment) else { return }
        (hudPreview.state, hudPreview.isWriting) = states[sender.selectedSegment]
    }
}

@MainActor
private final class HUDSettingsPreviewView: ControlCenterCardView {
    var position: Settings.HUDPosition = .bottom { didSet { updatePreview() } }
    var isEnabled = true { didSet { updatePreview() } }
    var isVerified = false { didSet { updatePreview() } }
    var state: ClemiiState = .listening { didSet { updatePreview() } }
    var isWriting = false { didSet { updatePreview() } }

    private let model: HUDModel
    private let materialView: HUDNativeMaterialView
    private let backgroundHost = NSHostingView(rootView: HUDSettingsPreviewBackground())
    private var topConstraint: NSLayoutConstraint!
    private var bottomConstraint: NSLayoutConstraint!

    private static let levels: [CGFloat] = [
        0.04, 0.08, 0.16, 0.28, 0.52, 0.76, 0.44,
        0.22, 0.36, 0.68, 0.88, 0.60, 0.31, 0.18,
        0.26, 0.48, 0.72, 0.55, 0.34, 0.64, 0.82,
        0.46, 0.24, 0.38, 0.58, 0.30, 0.14, 0.06,
    ]

    override init(frame frameRect: NSRect) {
        let model = HUDModel()
        self.model = model
        materialView = HUDNativeMaterialView(model: model)
        super.init(frame: frameRect)

        backgroundHost.translatesAutoresizingMaskIntoConstraints = false
        materialView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(backgroundHost)
        addSubview(materialView)

        topConstraint = materialView.topAnchor.constraint(equalTo: topAnchor, constant: 34)
        bottomConstraint = materialView.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -34)
        NSLayoutConstraint.activate([
            backgroundHost.topAnchor.constraint(equalTo: topAnchor, constant: 12),
            backgroundHost.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12),
            backgroundHost.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            backgroundHost.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            materialView.centerXAnchor.constraint(equalTo: centerXAnchor),
            materialView.widthAnchor.constraint(equalToConstant: 380),
            materialView.heightAnchor.constraint(equalToConstant: 72),
            bottomConstraint,
        ])
        updatePreview(animated: false)
    }

    required init?(coder: NSCoder) { fatalError() }

    /// The engine Live Write would use now, so the preview names the real one.
    private static func writingEngine() -> HUDWriting {
        let provider = Settings.shared.llmProvider
        if provider == .off { return HUDWriting(engine: LLMProvider.qwen35_4b.displayName, isCloud: false) }
        return HUDWriting(engine: provider.displayName, isCloud: provider == .chatGPT)
    }

    private func updatePreview(animated: Bool = true) {
        model.state = state
        model.seconds = 8
        model.wordCount = 34
        model.targetApp = "Mail"
        model.isVerified = isVerified && state == .inserted
        model.writing = isWriting ? Self.writingEngine() : nil
        model.levels = Self.levels
        materialView.alphaValue = isEnabled ? 1 : 0.42

        let showAtTop = position == .top
        NSLayoutConstraint.deactivate([topConstraint, bottomConstraint])
        NSLayoutConstraint.activate([showAtTop ? topConstraint : bottomConstraint])
        guard animated, window != nil else {
            needsLayout = true
            return
        }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = DesignTokens.durBase
            context.timingFunction = DesignTokens.easeOut
            context.allowsImplicitAnimation = true
            animator().layoutSubtreeIfNeeded()
        }
    }
}

private struct HUDSettingsPreviewBackground: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [
                            Color(red: 0.05, green: 0.09, blue: 0.15),
                            Color(red: 0.19, green: 0.12, blue: 0.25),
                            Color(red: 0.48, green: 0.24, blue: 0.25),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .overlay(alignment: .topTrailing) {
                    Circle()
                        .fill(Color(nsColor: DesignTokens.lilac).opacity(0.18))
                        .frame(width: 210, height: 210)
                        .blur(radius: 34)
                        .offset(x: 40, y: -90)
                }
        }
        .clipped()
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Preview background for the clemii HUD")
    }
}

@MainActor
final class PermissionsSettingsPageViewController: ControlCenterPageViewController {
    private let focusFirstMissing: Bool
    private let overallStatus = NSTextField(labelWithString: "")
    private let microphoneStatus = NSTextField(labelWithString: "")
    private let accessibilityStatus = NSTextField(labelWithString: "")
    private var timer: Timer?

    init(focusFirstMissing: Bool) {
        self.focusFirstMissing = focusFirstMissing
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        super.loadView()
        addFullWidth(pageIntroduction(
            title: "Permissions",
            detail: "See exactly which macOS permissions clemii can use and why."
        ))
        overallStatus.font = .systemFont(ofSize: 22, weight: .semibold)
        overallStatus.textColor = .labelColor
        let overallDetail = subtitle("Your microphone captures dictation. Accessibility lets clemii insert it into other apps. Screen access for Assistant Beta is managed in clemii AI > Assistant.")
        let overallStack = NSStackView(views: [overallStatus, overallDetail])
        overallStack.orientation = .vertical
        overallStack.alignment = .leading
        overallStack.spacing = 5
        addFullWidth(makeCard(content: overallStack, insets: .init(top: 18, left: 18, bottom: 18, right: 18)))

        let microphoneButton = NSButton(title: "Open Settings", target: self, action: #selector(openMicrophone(_:)))
        microphoneButton.bezelStyle = .rounded
        let microphoneTrailing = NSStackView(views: [microphoneStatus, microphoneButton])
        microphoneTrailing.orientation = .horizontal
        microphoneTrailing.alignment = .centerY
        microphoneTrailing.spacing = 10

        let accessibilityButton = NSButton(title: "Open Settings", target: self, action: #selector(openAccessibility(_:)))
        accessibilityButton.bezelStyle = .rounded
        let accessibilityTrailing = NSStackView(views: [accessibilityStatus, accessibilityButton])
        accessibilityTrailing.orientation = .horizontal
        accessibilityTrailing.alignment = .centerY
        accessibilityTrailing.spacing = 10

        let rows = NSStackView()
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = 0
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Microphone",
            subtitle: "Required to record your voice.",
            trailing: microphoneTrailing
        ))
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "Accessibility",
            subtitle: "Read controls and edit text in other apps.",
            trailing: accessibilityTrailing
        ))
        let systemAudioButton = NSButton(title: "Open Settings", target: self, action: #selector(openSystemAudio(_:)))
        systemAudioButton.bezelStyle = .rounded
        rows.addArrangedSubview(ControlCenterKeyValueRow(
            title: "System Audio Recording",
            subtitle: "Only for meetings: records what the others say. macOS asks the first time.",
            trailing: systemAudioButton,
            showsSeparator: false
        ))
        for row in rows.arrangedSubviews { row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true }
        addFullWidth(sectionTitle("System permissions"))
        addFullWidth(makeCard(content: rows))
        refresh()
        if focusFirstMissing {
            let button = PermissionsChecker.microphoneStatus != .authorized ? microphoneButton :
                accessibilityButton
            DispatchQueue.main.async { [weak self] in self?.view.window?.makeFirstResponder(button) }
        }
    }

    override func viewWillAppear() {
        super.viewWillAppear()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in self?.refresh() }
        }
    }
    override func viewWillDisappear() {
        super.viewWillDisappear()
        timer?.invalidate()
        timer = nil
    }

    private func refresh() {
        let microphoneReady = PermissionsChecker.microphoneStatus == .authorized
        #if APP_STORE
        let accessibilityReady = true
        #else
        let accessibilityReady = PermissionsChecker.isAccessibilityGranted
        #endif
        let ready = microphoneReady && accessibilityReady
        overallStatus.stringValue = ready ? "Ready for dictation" : "Action needed"
        overallStatus.textColor = ready ? DesignTokens.goodInk : .secondaryLabelColor
        microphoneStatus.stringValue = microphoneReady ? "Granted" : "Not granted"
        microphoneStatus.textColor = microphoneReady ? DesignTokens.goodInk : DesignTokens.danger
        accessibilityStatus.stringValue = PermissionsChecker.isAccessibilityGranted ? "Granted" : "Not granted"
        accessibilityStatus.textColor = PermissionsChecker.isAccessibilityGranted ? DesignTokens.goodInk : DesignTokens.danger
    }

    @objc private func openMicrophone(_ sender: Any?) {
        if PermissionsChecker.microphoneStatus == .notDetermined {
            Task { _ = await PermissionsChecker.requestMicrophone(); refresh() }
        } else {
            PermissionsChecker.openMicrophoneSettings()
        }
    }
    @objc private func openSystemAudio(_ sender: Any?) { PermissionsChecker.openSystemAudioSettings() }
    @objc private func openAccessibility(_ sender: Any?) { PermissionsChecker.openAccessibilitySettings() }
}

@MainActor
final class AboutSettingsPageViewController: ControlCenterPageViewController {
    static let automaticUpdateChecksIdentifier = NSUserInterfaceItemIdentifier("automatic-update-checks")

    private let updateCheckPreference: UpdateCheckPreference?
    let automaticUpdateChecksSwitch = NSSwitch()

    init(updateCheckPreference: UpdateCheckPreference?) {
        self.updateCheckPreference = updateCheckPreference
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        super.loadView()
        addFullWidth(pageIntroduction(
            title: "About clemii",
            detail: "Version, processing, and privacy details at a glance."
        ))
        let icon = NSImageView()
        // The brand icon has a light and a dark image, so it follows the window's appearance;
        // the application icon follows the system's icon style instead.
        icon.image = NSImage(named: "BrandIcon") ?? NSApp.applicationIconImage
        icon.translatesAutoresizingMaskIntoConstraints = false
        icon.widthAnchor.constraint(equalToConstant: 74).isActive = true
        icon.heightAnchor.constraint(equalToConstant: 74).isActive = true

        let name = NSTextField(labelWithString: "clemii")
        name.font = .systemFont(ofSize: 26, weight: .bold)
        name.textColor = .labelColor
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "Development"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""
        let channel = Bundle.main.infoDictionary?["ClemiiReleaseChannel"] as? String ?? ""
        let releaseName = channel.isEmpty ? version : "\(version) \(channel)"
        let versionLabel = NSTextField(labelWithString: build.isEmpty ? releaseName : "Version \(releaseName) (build \(build))")
        versionLabel.font = .systemFont(ofSize: 12)
        versionLabel.textColor = .secondaryLabelColor
        let labels = NSStackView(views: [name, versionLabel])
        labels.orientation = .vertical
        labels.alignment = .leading
        labels.spacing = 4
        let identity = NSStackView(views: [icon, labels])
        identity.orientation = .horizontal
        identity.alignment = .centerY
        identity.spacing = 18
        addFullWidth(makeCard(content: identity, insets: .init(top: 22, left: 22, bottom: 22, right: 22)))
        buildUpdatesCard()

        let local = NSTextField(labelWithString: "On this Mac")
        local.font = .systemFont(ofSize: 12, weight: .medium)
        local.textColor = DesignTokens.goodInk
        let account = NSTextField(labelWithString: "Not required")
        account.font = .systemFont(ofSize: 12, weight: .medium)
        account.textColor = .secondaryLabelColor
        let telemetry = NSTextField(labelWithString: "None")
        telemetry.font = .systemFont(ofSize: 12, weight: .medium)
        telemetry.textColor = .secondaryLabelColor
        let rows = NSStackView()
        rows.orientation = .vertical
        rows.alignment = .leading
        rows.spacing = 0
        rows.addArrangedSubview(ControlCenterKeyValueRow(title: "Audio processing", trailing: local))
        rows.addArrangedSubview(ControlCenterKeyValueRow(title: "Account", trailing: account))
        rows.addArrangedSubview(ControlCenterKeyValueRow(title: "Usage tracking", trailing: telemetry, showsSeparator: false))
        for row in rows.arrangedSubviews { row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true }
        addFullWidth(sectionTitle("Privacy"))
        addFullWidth(makeCard(content: rows))

        let credits = NSStackView()
        credits.orientation = .vertical
        credits.alignment = .leading
        credits.spacing = 0
        let entries: [(String, String, String)] = [
            ("Parakeet Ultra and Redux", "Moondream, from NVIDIA Parakeet TDT v3 · CC-BY-4.0", "https://huggingface.co/moondream/parakeet-ultra"),
            ("FluidAudio", "FluidInference · Apache-2.0", "https://github.com/FluidInference/FluidAudio"),
            ("Nemotron 3 Diarization", "NVIDIA, who speaks in a meeting · OpenMDW-1.1", "https://huggingface.co/FluidInference/nemotron-3-diarization-coreml"),
            ("LocalVQE", "LocalAI, echo in a meeting · Apache-2.0", "https://github.com/localai-org/LocalVQE"),
            ("Whisper", "OpenAI · MIT", "https://github.com/openai/whisper"),
            ("WhisperKit", "Argmax · MIT", "https://github.com/argmaxinc/argmax-oss-swift"),
        ]
        for (index, entry) in entries.enumerated() {
            let link = NSButton(title: "View", target: self, action: #selector(openCredit(_:)))
            link.bezelStyle = .inline
            link.controlSize = .small
            link.toolTip = entry.2
            link.identifier = NSUserInterfaceItemIdentifier(entry.2)
            link.setAccessibilityLabel("View \(entry.0) license")
            credits.addArrangedSubview(ControlCenterKeyValueRow(
                title: entry.0,
                subtitle: entry.1,
                trailing: link,
                showsSeparator: index < entries.count - 1
            ))
        }
        for row in credits.arrangedSubviews { row.widthAnchor.constraint(equalTo: credits.widthAnchor).isActive = true }
        addFullWidth(sectionTitle("Speech recognition"))
        addFullWidth(makeCard(content: credits))
    }

    /// UPDATE-04: Sparkle's own automatic check setting. Turning it off stops the daily
    /// check, so this Mac is no longer counted in the daily totals of update checks.
    private func buildUpdatesCard() {
        guard updateCheckPreference != nil else { return }
        automaticUpdateChecksSwitch.identifier = Self.automaticUpdateChecksIdentifier
        automaticUpdateChecksSwitch.setAccessibilityLabel("Check for updates automatically")
        automaticUpdateChecksSwitch.target = self
        automaticUpdateChecksSwitch.action = #selector(automaticUpdateChecksChanged(_:))
        let row = ControlCenterKeyValueRow(
            title: "Check for updates automatically",
            subtitle: "Updates are checked once a day; we count these checks only as anonymous daily totals.",
            trailing: automaticUpdateChecksSwitch,
            showsSeparator: false
        )
        let rows = NSStackView(views: [row])
        rows.orientation = .vertical
        rows.alignment = .leading
        row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true
        addFullWidth(sectionTitle("Updates"))
        addFullWidth(makeCard(content: rows))
        refreshUpdateChecks()
    }

    override func viewWillAppear() {
        super.viewWillAppear()
        refreshUpdateChecks()
    }

    private func refreshUpdateChecks() {
        guard let updateCheckPreference else { return }
        automaticUpdateChecksSwitch.state = updateCheckPreference.automaticallyChecksForUpdates ? .on : .off
    }

    @objc func automaticUpdateChecksChanged(_ sender: NSSwitch) {
        updateCheckPreference?.automaticallyChecksForUpdates = sender.state == .on
    }

    @objc private func openCredit(_ sender: NSButton) {
        guard let raw = sender.identifier?.rawValue, let url = URL(string: raw) else { return }
        NSWorkspace.shared.open(url)
    }
}
