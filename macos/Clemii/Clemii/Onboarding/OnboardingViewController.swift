import AppKit
import Combine
import SwiftUI

/// The first minutes with clemii, like setting up an iPhone: one thing on each screen and one button.
/// The user speaks and sees their own words written before anything else is explained.
@MainActor
final class OnboardingViewController: NSViewController {
    let flow: OnboardingFlowModel

    init(coordinator: DictationCoordinator, onFinish: @escaping () -> Void) {
        flow = OnboardingFlowModel(coordinator: coordinator, onFinish: onFinish)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let host = NSHostingView(rootView: OnboardingView(flow: flow))
        // The title bar lies over the picture; it adds no height.
        (host.safeAreaRegions, host.sizingOptions) = ([], [])
        host.frame = NSRect(origin: .zero, size: OnboardingView.size)
        host.setAccessibilityElement(true)
        host.setAccessibilityIdentifier("clemii.onboarding")
        view = host
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        flow.window = view.window
        flow.start()
    }

    override func viewWillDisappear() {
        super.viewWillDisappear()
        flow.stop()
    }
}

@MainActor
final class OnboardingFlowModel: ObservableObject {
    enum Page: Int, CaseIterable { case hello, microphone, firstTry, everywhere, verified, more }

    enum Try: Equatable {
        case preparing(Double), ready, listening, writing, written
        case failed(String)
    }

    /// Shows the first run again on a Mac that is set up already. Nothing is changed by it.
    static let isReplay = ProcessInfo.processInfo.arguments.contains("--replay-onboarding")

    @Published private(set) var page: Page = .hello
    @Published private(set) var microphone: PermissionsChecker.MicrophoneStatus = .notDetermined
    @Published private(set) var canType = false
    @Published private(set) var attempt: Try = .ready
    /// What the user said, one message for each time they held the key.
    @Published private(set) var messages: [String] = []
    /// Anna writes first, and is impressed by the first answer.
    enum Line { case none, writing, sent }
    @Published var question = Line.none
    @Published var reply = Line.none
    private var isNew: Bool { question != .sent && attempt == .ready }
    /// How loud the user speaks right now. Apart from the rest, because it changes many times a second.
    let voice = Voice()
    final class Voice: ObservableObject { @Published var level: Float = 0 }
    /// OB-007: on by default, and applied only when the user finishes onboarding.
    @Published var openAtLogin = true

    /// Tests find every screen as it ends up.
    var isStill: Bool
    weak var window: NSWindow?
    private weak var coordinator: DictationCoordinator?
    private let loginItem: LoginItemService, onFinish: () -> Void
    private let isUITest: Bool, isReplay: Bool
    private var hasAskedToType = false, isFinished = false
    private var phases: AnyCancellable?, watch: Timer?

    init(
        coordinator: DictationCoordinator?,
        onFinish: @escaping () -> Void,
        loginItem: LoginItemService = LoginItem.shared,
        isUITest: Bool = ProcessInfo.processInfo.arguments.contains("--onboarding-ui-test"),
        isReplay: Bool = OnboardingFlowModel.isReplay
    ) {
        (self.coordinator, self.onFinish, self.loginItem) = (coordinator, onFinish, loginItem)
        (self.isUITest, self.isReplay, isStill) = (isUITest, isReplay, isUITest)
        look()
        if !isUITest {
            if coordinator?.isModelReady != true { attempt = .preparing(0) }
            phases = coordinator?.phase.receive(on: RunLoop.main).sink { [weak self] in self?.follow($0) }
        }
    }

    // MARK: What each screen says

    private var shortcut: KeyCombo { Settings.shared.hotkey }
    var keys: [String] { shortcut.keyCaps }
    private var isHeld: Bool { Settings.shared.hotkeyMode == .pushToTalk }

    var title: String {
        switch page {
        case .hello: "Hello."
        case .microphone: "Let clemii hear you."
        case .firstTry: isNew ? "You\u{2019}ve got a message." : attempt == .written ? "That\u{2019}s all there is to it." : isHeld ? "Hold \(shortcut.displayName) and speak." : "Press \(shortcut.displayName) and speak."
        case .everywhere: "Now in every app."
        case .verified: "Straight from your voice."
        case .more: "Your voice can do even more."
        }
    }

    var detail: String {
        switch page {
        case .hello: "The easiest way to write is to say it."
        case .microphone: microphone == .denied ? "Switch on clemii under Microphone in System Settings." : "Your voice becomes text right here on your Mac."
        case .firstTry:
            switch attempt {
            case .preparing: "One moment, clemii is getting ready."
            case .ready where isNew: "It\u{2019}s from Anna."
            case .ready: isHeld ? (shortcut.solo == .fn ? "It\u{2019}s the key with the globe.\n" : "") + "Answer Anna, and let go when you\u{2019}re done." : "Answer Anna, and press it again when you\u{2019}re done."
            case .listening: "I\u{2019}m listening."
            case .writing: "Writing it down."
            case .written: "Speak, and it\u{2019}s written."
            case .failed(let reason): reason
            }
        case .everywhere:
            canType ? "Your words appear wherever your cursor is."
                : hasAskedToType ? "Switch on clemii in the list, then come back."
                : "Let clemii type where your cursor is.\nmacOS calls this Accessibility."
        case .verified: "Switch on Verified Messages, and anyone\nwith the link can check it."
        case .more: "It\u{2019}s all there, whenever you like."
        }
    }

    /// What the one button says; nothing while there is something else to do.
    var button: String? {
        switch page {
        case .hello: "Continue"
        case .microphone: microphone == .authorized ? "Continue" : microphone == .denied ? "Open System Settings" : "Allow Microphone"
        case .firstTry: attempt == .written ? "Continue" : nil
        case .everywhere: canType ? "Continue" : hasAskedToType ? "Open System Settings" : "Allow Typing"
        case .verified: "Continue"
        case .more: "Start Using clemii"
        }
    }

    /// Nobody is held up: what is skipped here is asked for again when it is needed.
    var canSkip: Bool {
        switch page {
        case .hello, .verified, .more: false
        case .microphone: microphone != .authorized
        case .firstTry: attempt != .written
        case .everywhere: !canType
        }
    }

    // MARK: Moving on

    func press() {
        switch page {
        case .microphone where microphone == .denied: PermissionsChecker.openMicrophoneSettings()
        case .microphone where microphone == .notDetermined: askToListen()
        case .everywhere where !canType: askToType()
        case .more: finish()
        default: go(to: page.rawValue + 1)
        }
    }

    func skip() {
        // Without the microphone there is nothing to try.
        if page == .microphone, microphone != .authorized { return go(to: Page.more.rawValue) }
        go(to: page.rawValue + 1)
    }

    func goBack() {
        if page == .more, microphone != .authorized { return go(to: Page.microphone.rawValue) }
        go(to: page.rawValue - 1)
    }

    private func go(to number: Int) {
        guard let next = Page(rawValue: number) else { return }
        withAnimation(isStill ? nil : .smooth(duration: 0.5)) { page = next }
        guard page == .firstTry else { return }
        coordinator?.firstTry = { [weak self] in
            guard let self, page == .firstTry, window?.isKeyWindow == true else { return nil }
            return { [weak self] in self?.receive($0) }
        }
        coordinator?.onFirstTryLevel = { [weak self] in self?.voice.level = $0 }
    }

    private func finish() {
        guard !isFinished else { return }
        isFinished = true
        if !isReplay, LoginItem.registersAfterOnboarding(openAtLogin: openAtLogin, status: loginItem.status) {
            LoginItem.apply(.register, to: loginItem)
        }
        onFinish()
    }

    // MARK: Permissions

    private func askToListen() {
        if isUITest { microphone = .authorized; return moveOn(from: .microphone) }
        Task { [weak self] in
            _ = await PermissionsChecker.requestMicrophone()
            self?.look()
        }
    }

    private func askToType() {
        if isUITest { canType = true; return moveOn(from: .everywhere) }
        // The first time macOS itself shows the way; clemii is in the list from then on.
        if hasAskedToType { PermissionsChecker.openAccessibilitySettings() } else { PermissionsChecker.promptAccessibilityIfNeeded() }
        hasAskedToType = true
        objectWillChange.send()
    }

    private func look() {
        guard !isUITest else { return }
        let (couldHear, couldType) = (microphone == .authorized, canType)
        let (hears, types) = (PermissionsChecker.microphoneStatus, PermissionsChecker.isAccessibilityGranted)
        if microphone != hears { microphone = hears }
        if canType != types { canType = types }
        guard watch != nil else { return }
        if hears == .authorized, !couldHear { moveOn(from: .microphone) }
        if types, !couldType { coordinator?.accessibilityWasAllowed(); moveOn(from: .everywhere) }
    }

    /// What was asked for is there: the next screen comes by itself, and to the front.
    private func moveOn(from asked: Page) {
        guard page == asked else { return }
        go(to: asked.rawValue + 1)
        guard !isUITest else { return }
        NSApp.activate()
        window?.makeKeyAndOrderFront(nil)
    }

    func start() {
        guard watch == nil else { return }
        look()
        watch = Timer.scheduledTimer(withTimeInterval: 0.6, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.look() }
        }
    }

    func stop() {
        watch?.invalidate()
        watch = nil
        coordinator?.firstTry = nil
        coordinator?.onFirstTryLevel = nil
    }

    // MARK: The first try

    private func follow(_ phase: DictationCoordinator.Phase) {
        switch phase {
        case .modelLoading(let part): attempt = .preparing(part)
        case .recording: if page == .firstTry { attempt = .listening }
        case .transcribing: if attempt == .listening { attempt = .writing }
        case .error(let reason):
            attempt = .failed(attempt == .writing || attempt == .listening ? (reason == "Hold longer" ? "Hold it for as long as you speak." : "I didn\u{2019}t hear anything. Try again.") : reason)
        case .idle:
            if case .preparing = attempt, coordinator?.isModelReady == true { attempt = messages.isEmpty ? .ready : .written }
            // Stopped with Escape, or spoken into another app.
            if attempt == .listening || attempt == .writing { attempt = messages.isEmpty ? .ready : .written }
        case .inserted, .postProcessing: break
        }
    }

    /// Everything about the answer changes at once. How it appears is up to the view.
    func receive(_ words: String) {
        withAnimation(isStill ? nil : .spring(duration: 0.45, bounce: 0.25)) {
            messages.append(words)
            attempt = .written
        }
    }

    /// Anna writes for a moment, then her message is there. The view runs this for as long as it is
    /// shown; whatever was interrupted starts over the next time.
    func anna(_ line: ReferenceWritableKeyPath<OnboardingFlowModel, Line>, after wait: Double) async {
        guard self[keyPath: line] != .sent else { return }
        guard !isStill else { self[keyPath: line] = .sent; return }
        do {
            for (next, wait) in [(Line.writing, wait), (.sent, 1.3)] {
                try await Task.sleep(for: .seconds(wait))
                withAnimation(.spring(duration: 0.45, bounce: 0.3)) { self[keyPath: line] = next }
            }
        } catch { self[keyPath: line] = .none }
    }
}
