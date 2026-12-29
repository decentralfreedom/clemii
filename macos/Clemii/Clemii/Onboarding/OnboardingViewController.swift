import AppKit
import ClemiiMeetings
import Combine
import SwiftUI

/// The first minutes with clemii, like setting up an iPhone: one thing on each screen and one button.
/// It ends when the user has spoken and seen their own words written.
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
    enum Page: Int, CaseIterable { case hello, microphone, typing, firstTry, done }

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
    @Published var message = ""
    /// OB-007: on by default, and applied only when the user finishes onboarding.
    @Published var openAtLogin = true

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
        (self.isUITest, self.isReplay) = (isUITest, isReplay)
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
        case .typing: "Let clemii type for you."
        case .firstTry: attempt == .written ? "That\u{2019}s all there is to it." : isHeld ? "Hold \(shortcut.displayName) and speak." : "Press \(shortcut.displayName) and speak."
        case .done: "You\u{2019}re all set."
        }
    }

    var detail: String {
        switch page {
        case .hello: "Speak, and your Mac writes it. In every app."
        case .microphone: microphone == .denied ? "Switch on clemii under Microphone in System Settings." : "Your voice becomes text right here on your Mac."
        case .typing: canType ? "Your words appear wherever your cursor is." : hasAskedToType ? "Switch on clemii in the list, then come back." : "Your words appear wherever your cursor is.\nmacOS calls this Accessibility."
        case .firstTry:
            switch attempt {
            case .preparing: "One moment, clemii is getting ready."
            case .ready: isHeld ? "Answer Anna. Let go when you\u{2019}re done." : "Answer Anna. Press it again when you\u{2019}re done."
            case .listening: "I\u{2019}m listening."
            case .writing: "Writing it down."
            case .written: "It works like this in every app."
            case .failed(let reason): reason
            }
        case .done: (isHeld ? "Hold" : "Press") + " \(shortcut.displayName) in any app and speak.\nYou\u{2019}ll find clemii in the menu bar."
        }
    }

    /// What the one button says; nothing while there is something else to do.
    var button: String? {
        switch page {
        case .hello: "Continue"
        case .microphone: microphone == .authorized ? "Continue" : microphone == .denied ? "Open System Settings" : "Allow Microphone"
        case .typing: canType ? "Continue" : hasAskedToType ? "Open System Settings" : "Allow Typing"
        case .firstTry: attempt == .written ? "Continue" : nil
        case .done: "Start Using clemii"
        }
    }

    /// Nobody is held up: what is skipped here is asked for again when it is needed.
    var canSkip: Bool {
        switch page {
        case .hello, .done: false
        case .microphone: microphone != .authorized
        case .typing: !canType
        case .firstTry: attempt != .written
        }
    }

    // MARK: Moving on

    func press() {
        switch page {
        case .microphone where microphone == .denied: PermissionsChecker.openMicrophoneSettings()
        case .microphone where microphone == .notDetermined: askToListen()
        case .typing where !canType: askToType()
        case .done: finish()
        default: go(to: page.rawValue + 1)
        }
    }

    func skip() {
        // Without the microphone there is nothing to try.
        if page == .microphone, microphone != .authorized { return go(to: Page.done.rawValue) }
        go(to: page.rawValue + 1)
    }

    func goBack() {
        if page == .done, microphone != .authorized { return go(to: Page.microphone.rawValue) }
        go(to: page.rawValue - 1)
    }

    private func go(to number: Int) {
        guard let next = Page(rawValue: number) else { return }
        withAnimation(.smooth(duration: 0.45)) { page = next }
        guard page == .firstTry else { return }
        coordinator?.firstTry = { [weak self] in
            guard let self, page == .firstTry, window?.isKeyWindow == true else { return nil }
            return { [weak self] in self?.receive($0) }
        }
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
        if isUITest { canType = true; return moveOn(from: .typing) }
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
        if types, !couldType { coordinator?.accessibilityWasAllowed(); moveOn(from: .typing) }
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
            if case .preparing = attempt, coordinator?.isModelReady == true { attempt = message.isEmpty ? .ready : .written }
            // Stopped with Escape, or spoken into another app.
            if attempt == .listening || attempt == .writing { attempt = message.isEmpty ? .ready : .written }
        case .inserted, .postProcessing: break
        }
    }

    func receive(_ words: String) {
        withAnimation(.smooth(duration: 0.35)) {
            message += (message.isEmpty || message.last?.isWhitespace == true ? "" : " ") + words
            attempt = .written
        }
    }
}

struct OnboardingView: View {
    static let size = NSSize(width: 860, height: 680)
    @ObservedObject var flow: OnboardingFlowModel

    var body: some View {
        VStack(spacing: 0) {
            picture.frame(width: 520, height: 320)
            VStack(spacing: 12) {
                Text(flow.title).font(.system(size: 40, weight: .bold)).accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("clemii.onboarding.title")
                Text(flow.detail).font(.system(size: 17)).foregroundStyle(.secondary).frame(maxWidth: 460)
                    .accessibilityIdentifier("clemii.onboarding.detail")
            }
            .multilineTextAlignment(.center)
            .contentTransition(.opacity)
            .frame(height: 116, alignment: .top)
            .padding(.top, 26)
            // The button, the progress and the way past them share fixed places, so nothing jumps.
            ZStack {
                if let button = flow.button {
                    Button(action: flow.press) { Text(button).frame(width: 220) }
                        .buttonStyle(.borderedProminent).controlSize(.extraLarge).keyboardShortcut(.defaultAction)
                        .accessibilityIdentifier("clemii.onboarding.primary")
                } else if case .preparing(let part) = flow.attempt {
                    ProgressView(value: part).frame(width: 220).accessibilityLabel("Getting ready")
                }
            }
            .frame(height: 44)
            ZStack {
                if flow.canSkip {
                    Button("Later", action: flow.skip).buttonStyle(.plain).foregroundStyle(.secondary)
                        .accessibilityIdentifier("clemii.onboarding.later")
                } else if flow.page == .done {
                    Toggle("Open clemii at login", isOn: $flow.openAtLogin).toggleStyle(.checkbox)
                        .accessibilityIdentifier("clemii.onboarding.openAtLogin")
                }
            }
            .font(.system(size: 13))
            .frame(height: 52)
        }
        .padding(.top, 58)
        .padding(.bottom, 24)
        .frame(width: Self.size.width, height: Self.size.height)
        .overlay(alignment: .topLeading) {
            if flow.page != .hello {
                Button(action: flow.goBack) { Image(systemName: "chevron.left").font(.system(size: 15, weight: .semibold)).frame(width: 32, height: 32).contentShape(.rect) }
                    .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Back")
                    .accessibilityIdentifier("clemii.onboarding.back")
                    .padding(.leading, 18).padding(.top, 42)
            }
        }
        .ignoresSafeArea()
    }

    @ViewBuilder private var picture: some View {
        Group {
            switch flow.page {
            case .hello: HeroFilm().scaleEffect(1.25).offset(y: -16)
            case .microphone: Brothers(names: ["setup-listen-big", "setup-listen-little"])
            case .typing: SwitchPicture(isOn: flow.canType)
            case .firstTry: Conversation(flow: flow)
            case .done: Brothers(names: ["setup-wave-big", "setup-wave-little"])
            }
        }
        .transition(.opacity)
        .id(flow.page)
    }
}

/// The two brothers, floating, as in the setup of Meetings.
private struct Brothers: NSViewRepresentable {
    let names: [String]
    func makeNSView(context: Context) -> SetupStage {
        let stage = SetupStage()
        stage.show(names)
        return stage
    }
    func updateNSView(_ stage: SetupStage, context: Context) {}
}

/// What to look for in System Settings: the row with clemii, and its switch turning on.
private struct SwitchPicture: View {
    let isOn: Bool
    @State private var isShownOn = false
    @Environment(\.accessibilityReduceMotion) private var isStill

    var body: some View {
        HStack(spacing: 14) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 44, height: 44)
            Text("clemii").font(.system(size: 19, weight: .medium))
            Spacer()
            Capsule().fill(isOn || isShownOn ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(.quaternary)).frame(width: 54, height: 30)
                .overlay(alignment: isOn || isShownOn ? .trailing : .leading) { Circle().fill(.white).shadow(color: .black.opacity(0.18), radius: 2, y: 1).padding(3) }
        }
        .padding(.horizontal, 20)
        .frame(width: 400, height: 84)
        .background(Color(nsColor: .controlColor), in: .rect(cornerRadius: 22, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(.separator) }
        .shadow(color: .black.opacity(0.08), radius: 26, y: 12)
        .accessibilityHidden(true)
        .task {
            guard !isStill else { isShownOn = true; return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(isShownOn ? 2.6 : 1.2))
                withAnimation(.smooth(duration: 0.4)) { isShownOn.toggle() }
            }
        }
    }
}

/// A message to answer. What is spoken lands in the field, as it will everywhere else.
private struct Conversation: View {
    @ObservedObject var flow: OnboardingFlowModel
    @FocusState private var isWriting: Bool

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 5) {
                Text("Anna").font(.system(size: 12)).foregroundStyle(.secondary).padding(.leading, 14)
                Text("Hey! When are you getting here?").font(.system(size: 16))
                    .padding(.horizontal, 15).padding(.vertical, 10)
                    .background(.quaternary, in: .rect(cornerRadius: 20, style: .continuous))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 14)
            TextField("Message", text: $flow.message, axis: .vertical)
                .textFieldStyle(.plain).font(.system(size: 16)).lineLimit(2, reservesSpace: true).focused($isWriting)
                .accessibilityIdentifier("clemii.onboarding.message")
                .padding(.horizontal, 16).padding(.vertical, 11)
                .overlay { RoundedRectangle(cornerRadius: 21, style: .continuous).strokeBorder(.tertiary) }
            Spacer(minLength: 14)
            HStack(spacing: 8) {
                ForEach(Array(flow.keys.enumerated()), id: \.offset) { KeyCap(name: $0.element, isDown: flow.attempt == .listening) }
            }
        }
        .padding(.vertical, 14)
        .frame(width: 440)
        .onAppear { isWriting = true }
        .onChange(of: flow.attempt) { isWriting = true }
    }
}

/// The key to hold. It goes down with the real one.
private struct KeyCap: View {
    let name: String, isDown: Bool

    var body: some View {
        HStack(spacing: 7) {
            if name == "fn" { Image(systemName: "globe") }
            Text(name)
        }
        .font(.system(size: 20, weight: .medium))
        .foregroundStyle(isDown ? AnyShapeStyle(Color.white) : AnyShapeStyle(.primary))
        .padding(.horizontal, 20)
        .frame(minWidth: 76, minHeight: 62)
        .background(isDown ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(Color(nsColor: .controlColor)), in: .rect(cornerRadius: 14, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(.separator) }
        .shadow(color: .black.opacity(isDown ? 0.05 : 0.16), radius: isDown ? 1 : 5, y: isDown ? 0 : 3)
        .scaleEffect(isDown ? 0.95 : 1)
        .animation(.snappy(duration: 0.18), value: isDown)
        .accessibilityElement().accessibilityLabel("\(name) key")
    }
}
