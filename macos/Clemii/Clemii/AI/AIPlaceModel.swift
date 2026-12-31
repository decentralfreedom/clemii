import AppKit
import Combine
import Observation
import SwiftUI

/// The two abilities of clemii AI: it does things on the Mac, and it writes.
enum AIFeature: String, CaseIterable, Identifiable {
    case orbit = "Orbit", updraft = "Updraft"
    var id: Self { self }
    var line: String { self == .orbit ? "Does it on your Mac." : "Writes what you mean." }
}

/// What macOS has to allow, each with its reason in plain words.
enum AIRight: Int, CaseIterable, Identifiable {
    case microphone, accessibility, screen
    var id: Self { self }
    var name: String { ["Microphone", "Accessibility", "Screen Recording"][rawValue] }
    var reason: String { ["Hears you while you hold the key.", "Writes and clicks for you.", "Sees the window you\u{2019}re in."][rawValue] }
    var symbol: String { ["mic.fill", "cursorarrow", "macwindow"][rawValue] }
}

/// What clemii has to learn, in the order it is shown.
enum AIPart: Int, CaseIterable {
    case thinking, listening, speaking
    var title: String { ["Learning to Help", "Learning to Listen", "Learning to Speak"][rawValue] }
}

/// Everything the place asks the Mac, so a test and the preview can answer instead.
@MainActor
struct AIPlaceMac {
    var isAllowed: (AIRight) -> Bool
    var ask: (AIRight) async -> Void
    var isHere: (AIPart) -> Bool
    /// How much of it has arrived, 0 to 1.
    var amount: (AIPart) -> Double
    /// Megabytes, to weigh the parts against each other.
    var size: (AIPart) -> Double
    var isComing: (AIPart) -> Bool
    var fetch: (AIPart) -> Void
    /// Takes one picture and throws it away.
    var firstLook: () async -> Void = {}
    /// Pretends that nothing was ever set up, and leaves the real settings alone.
    var isNew = false

    static let live = AIPlaceMac(
        isAllowed: { right in
            switch right {
            case .microphone: PermissionsChecker.microphoneStatus == .authorized
            case .accessibility: PermissionsChecker.isAccessibilityGranted
            case .screen: PermissionsChecker.isScreenRecordingGranted
            }
        }, ask: { right in
            switch right {
            case .microphone:
                if PermissionsChecker.microphoneStatus == .notDetermined { _ = await PermissionsChecker.requestMicrophone() }
                if PermissionsChecker.microphoneStatus != .authorized { PermissionsChecker.openMicrophoneSettings() }
            case .accessibility: PermissionsChecker.openAccessibilitySettings()
            case .screen: PermissionsChecker.openScreenRecordingSettings()
            }
        }, isHere: { part in
            switch part {
            case .thinking: CoworkerModelSettings.isReady() || (!CoworkerModelSettings.isCloud && AIModelLibrary.shared.installed(.intelligence(CoworkerModelSettings.provider)))
            case .listening: ModelManager.isAvailable(Settings.shared.modelID)
            // Files alone are only a hint while they are still arriving.
            case .speaking: CoworkerVoice.shared.setupState.value == .ready || (CoworkerVoice.hasCachedAssets && !AIModelLibrary.shared.busy(.voice) && AIModelLibrary.shared.failures[.voice] == nil)
            }
        }, amount: { part in
            switch part {
            case .thinking:
                guard let model = LLMRuntime.QwenModel(provider: CoworkerModelSettings.provider), case .downloading(let progress) = LLMRuntime.shared.qwenState(for: model) else { return 0 }
                return progress.phase == .preparing ? 1 : progress.fraction ?? 0
            case .listening:
                guard case .downloading(let progress) = ModelDownloadService.shared.state(for: Settings.shared.modelID) else { return 0 }
                return progress
            case .speaking:
                // The voice comes as many small files without a known total: how much is on the disk is honest.
                return min(0.95, Double(VoiceArrival.shared.bytes) / 823_000_000)
            }
        }, size: { part in
            switch part {
            case .thinking: CoworkerModelSettings.isCloud ? 0 : CoworkerModelSettings.provider == .qwen35_2b ? 1_600 : 3_060
            case .listening: 600
            case .speaking: 820
            }
        }, isComing: { part in
            switch part {
            case .thinking: CoworkerModelSettings.isCloud ? ChatGPTAccount.shared.state == .connecting : AIModelLibrary.shared.busy(.intelligence(CoworkerModelSettings.provider))
            case .listening: AIModelLibrary.shared.busy(.speech(Settings.shared.modelID))
            case .speaking: AIModelLibrary.shared.busy(.voice)
            }
        }, fetch: { part in
            switch part {
            case .thinking:
                if CoworkerModelSettings.isCloud { ChatGPTAccount.shared.connect() } else { AIModelLibrary.shared.download(.intelligence(CoworkerModelSettings.provider)) }
            case .listening: AIModelLibrary.shared.download(.speech(Settings.shared.modelID))
            case .speaking: AIModelLibrary.shared.download(.voice)
            }
        }, firstLook: { await CoworkerScreenObserver.firstLook() })

    /// A Mac where nothing is asked and nothing is downloaded, for pictures and journeys.
    static func pretended(isNew: Bool) -> AIPlaceMac {
        final class State { var rights = Set<AIRight>(); var begun: [AIPart: Date] = [:]; var isNew = false }
        let state = State()
        state.isNew = isNew
        if !isNew { state.rights = Set(AIRight.allCases) }
        let amount: (AIPart) -> Double = { part in !state.isNew ? 1 : state.begun[part].map { min(1, Date().timeIntervalSince($0) / Double(4 + part.rawValue * 2)) } ?? 0 }
        return AIPlaceMac(isAllowed: { state.rights.contains($0) },
                          ask: { right in try? await Task.sleep(for: .milliseconds(500)); state.rights.insert(right) },
                          isHere: { amount($0) >= 1 }, amount: amount, size: { [3_060, 600, 820][$0.rawValue] },
                          isComing: { state.begun[$0] != nil && amount($0) < 1 }, fetch: { state.begun[$0] = Date() }, isNew: isNew)
    }
}

/// clemii AI as one place: one setup, then Orbit and Updraft. It reads the same settings the
/// features themselves use, so nothing is kept twice.
@MainActor @Observable
final class AIPlaceModel {
    enum Stage: String { case welcome, allow, voice, learning, room }
    enum Panel: Hashable { case setupModel, orbitModel, updraftModel, mode, voice, rights, remembered, personas, quiet }
    /// What Orbit shows it can do. The first needs no model at all.
    enum Example { case instant, search }

    /// Where the features stand. Published only when something changed.
    struct Facts: Equatable {
        var allowed = Set<AIRight>()
        var isOn: [AIFeature: Bool] = [:], isReady: [AIFeature: Bool] = [:], engine: [AIFeature: String] = [:]
        /// Updraft's one next step, when there is one.
        var need: String?, needsAction: String?, coming: Double?
        var mode = OrbitMode.withMe, speaks = true, voice = CoworkerVoiceChoice.heart, persona = "", quiet = 0, ways = 0, privacy = ""
        var hasAllRights: Bool { allowed.count == AIRight.allCases.count }
    }

    private(set) var stage = Stage.room
    private(set) var feature = AIFeature.orbit
    private(set) var facts = Facts()
    var panel: Panel?

    // The scene that is shown.
    private(set) var example = Example.instant
    private(set) var progress = 0.0
    private(set) var said = 0
    private(set) var joy = 0
    /// clemii really listens at this moment.
    private(set) var isListening = false
    /// The moment the flight into Orbit began.
    private(set) var flight = Date.distantPast
    /// Nothing moves while nobody can see it.
    var isSeen = true { didSet { if isSeen != oldValue { play() } } }

    // The download.
    private(set) var amount = 0.0
    private(set) var part = AIPart.thinking
    private(set) var timeLeft: String?
    private(set) var hasFailed = false

    @ObservationIgnored var onBack: () -> Void = {}
    /// Space is dark on every Mac.
    @ObservationIgnored var onLook: (Bool) -> Void = { _ in }
    @ObservationIgnored weak var window: NSWindow?

    /// Settings and downloads are not observable themselves; what shows them reads this.
    private(set) var revision = 0

    private let mac: AIPlaceMac
    private let defaults: UserDefaults
    private let isStill: () -> Bool
    @ObservationIgnored private var scene: Task<Void, Never>?
    @ObservationIgnored private var asking: Task<Void, Never>?
    @ObservationIgnored private(set) var isOutside = false
    @ObservationIgnored private var learning: Task<Void, Never>?
    @ObservationIgnored private var weights: [AIPart: Double] = [:]
    @ObservationIgnored private var here: [AIPart: Double] = [:]
    @ObservationIgnored private var timer: Timer?
    @ObservationIgnored private var quiet: (of: [LiveWriteAppException], count: Int)?
    @ObservationIgnored private var subscriptions = Set<AnyCancellable>()

    static let finishedKey = "clemiiAI.setUp.v1", stageKey = "clemiiAI.setup.stage.v1", featureKey = "clemiiAI.feature.v1"

    init(mac: AIPlaceMac? = nil, coordinator: DictationCoordinator? = nil, defaults: UserDefaults = .standard,
         isStill: @escaping () -> Bool = { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }) {
        self.mac = mac ?? .live
        self.defaults = defaults
        self.isStill = isStill
        if let coordinator {
            AIModelLibrary.shared.coordinator = coordinator
            coordinator.phase.map { $0 == .recording }.removeDuplicates().receive(on: RunLoop.main).sink { [weak self] on in
                guard let self, isListening != on else { return }
                withAnimation(.spring(duration: 0.4, bounce: 0.3)) { self.isListening = on }
            }.store(in: &subscriptions)
        }
        AIModelLibrary.shared.changes.merge(with: ChatGPTAccount.shared.changes, Settings.shared.didChange, CoworkerModelSettings.changes, CoworkerVoiceChoice.changes, MeetingNotes.changes)
            .throttle(for: .milliseconds(200), scheduler: RunLoop.main, latest: true).sink { [weak self] in self?.look() }.store(in: &subscriptions)
        look()
    }

    // MARK: Coming and going

    /// Without a wish it opens where you left it; the setup only as long as nothing is set up.
    func open(_ wish: AIFeature? = nil) {
        look()
        let saved = defaults.string(forKey: Self.stageKey).flatMap(Stage.init(rawValue:)) ?? .welcome
        if let wish, isSetUp || facts.isReady[wish] == true { go(.room, wish) }
        else if isSetUp { go(.room, wish ?? defaults.string(forKey: Self.featureKey).flatMap(AIFeature.init(rawValue:)) ?? .orbit) }
        // macOS restarts clemii after Screen Recording was allowed: it goes on where it stopped.
        else if saved == .learning { learn() }
        else { go(saved == .room ? .welcome : saved) }
    }

    /// Whoever already uses one of the two never sees the first page again.
    private var isSetUp: Bool { defaults.bool(forKey: Self.finishedKey) || facts.isReady.values.contains(true) }

    func appear() {
        timer?.invalidate()
        // Permissions are changed in System Settings, which tells nobody.
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.lookAtRights() } }
        isSeen = true
        play()
    }
    /// The download goes on; only the pictures stop.
    func leave() { timer?.invalidate(); timer = nil; scene?.cancel(); asking?.cancel(); panel = nil }

    /// Coming in from the rest of clemii: the room is already there when the way to it opens.
    func arrive(_ wish: AIFeature? = nil) {
        isOutside = true
        open(wish)
        flight = .distantPast
        // Until it has been drawn once.
        Task { [weak self] in try? await Task.sleep(for: .milliseconds(60)); self?.isOutside = false }
    }

    func go(_ next: Stage, _ into: AIFeature? = nil) {
        asking?.cancel()
        let wasInOrbit = isInOrbit
        panel = nil
        withAnimation(isOutside ? nil : .smooth(duration: next == .learning || stage == .learning ? 1.1 : 0.6)) {
            stage = next
            if let into { feature = into } else if next != .room { feature = .updraft }
        }
        if next == .room { defaults.set(feature.rawValue, forKey: Self.featureKey) } else { defaults.set(next.rawValue, forKey: Self.stageKey) }
        onLook(isDark)
        if isInOrbit, !wasInOrbit { flight = .now }
        play()
    }

    var isInOrbit: Bool { stage == .room && feature == .orbit }
    var isDark: Bool { stage == .learning || isInOrbit }

    /// Questions belong to the window, not to the small one beside the menu, which closes first.
    func ask(_ question: @escaping (NSWindow) -> Void) {
        panel = nil
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            if let window = self?.window { question(window) }
        }
    }

    // MARK: Where things stand

    /// Permissions are the one thing nobody reports.
    private func lookAtRights() { if Set(AIRight.allCases.filter(mac.isAllowed)) != facts.allowed { look() } }

    func look() {
        revision &+= 1
        var now = Facts()
        let settings = Settings.shared, writing = LiveWriteStatus.current()
        now.allowed = Set(AIRight.allCases.filter(mac.isAllowed))
        (now.mode, now.speaks, now.voice) = (.current, CoworkerVoiceChoice.speaks, .current)
        now.ways = OrbitMemories.shared.all.count
        now.isOn = [.orbit: settings.assistantEnabled, .updraft: settings.liveWriteEnabled]
        now.isReady = [.orbit: now.hasAllRights && missing.isEmpty, .updraft: !mac.isNew && writing.isOn && writing.tone == .ready]
        now.engine = [.orbit: Self.short(CoworkerModelSettings.provider), .updraft: Self.short(settings.llmProvider)]
        if writing.isOn, writing.tone != .ready { (now.need, now.needsAction) = (writing.text, writing.action) }
        now.coming = writing.progress
        now.persona = settings.dictationPersonaEnabled ? settings.activeProfile.name : "Automatic"
        let apps = settings.liveWriteAppExceptions
        if quiet?.of != apps { quiet = (apps, LiveWriteApps.onThisMac.count) }
        now.quiet = (quiet?.count ?? 0) + settings.liveWriteWebsiteExceptions.count
        now.privacy = Self.privacy(updraft: settings.liveWriteEnabled && settings.llmProvider == .chatGPT, orbit: settings.assistantEnabled && CoworkerModelSettings.isCloud, in: feature)
        if now != facts { withAnimation(.smooth(duration: 0.35)) { facts = now } }
    }

    static func short(_ provider: LLMProvider) -> String {
        switch provider { case .qwen35_4b: "Qwen 4B"; case .qwen35_2b: "Qwen 2B"; case .appleIntelligence: "Apple"; case .chatGPT: "ChatGPT"; default: "None" }
    }
    /// What is said about privacy has to be true for what was chosen.
    static func privacy(updraft: Bool, orbit: Bool, in feature: AIFeature) -> String {
        switch feature {
        case .orbit where orbit: "What you ask, with the text and a picture of the window you are in, goes to OpenAI."
        case .updraft where updraft: "What you dictate goes to OpenAI."
        default: "Everything stays on this Mac."
        }
    }

    /// What still has to come. Without a voice there is one thing less to learn.
    private var missing: [AIPart] { AIPart.allCases.filter { ($0 != .speaking || CoworkerVoiceChoice.speaks) && !mac.isHere($0) } }
    var downloadSize: String? {
        let megabytes = missing.reduce(0) { $0 + mac.size($1) }
        return megabytes > 0 ? "Once, about " + ByteCountFormatter.string(fromByteCount: Int64((megabytes / 100).rounded(.up)) * 100_000_000, countStyle: .file) : nil
    }

    func turn(_ feature: AIFeature, on: Bool) {
        if feature == .orbit { Settings.shared.assistantEnabled = on } else { LiveWriteStatus.setEnabled(on) }
        look()
        play()
    }

    /// The one button of a room that is not ready yet.
    func finishRoom() {
        if feature == .orbit { facts.hasAllRights ? learn() : go(.allow) } else if !LiveWriteStatus.downloadRecommendedEngine() { panel = .updraftModel }
        look()
    }

    // MARK: Permissions

    /// One after the other; macOS decides, clemii only waits and goes on by itself.
    func allow() {
        asking?.cancel()
        asking = Task { [weak self] in
            guard let self else { return }
            for right in AIRight.allCases where !mac.isAllowed(right) {
                await mac.ask(right)
                while !mac.isAllowed(right) {
                    guard (try? await Task.sleep(for: .milliseconds(400))) != nil else { return }
                }
                look()
                guard (try? await Task.sleep(for: .milliseconds(350))) != nil else { return }
            }
            // macOS asks a second time when the first picture is taken. Here it belongs, not in the middle of a task.
            if mac.isAllowed(.screen) { await mac.firstLook() }
            guard stage == .allow, !Task.isCancelled else { return }
            if window?.isVisible == true { NSApp.activate() }
            guard (try? await Task.sleep(for: .milliseconds(800))) != nil else { return }
            nextAfterRights()
        }
    }
    func nextAfterRights() { defaults.bool(forKey: Self.finishedKey) && missing.isEmpty ? go(.room, .orbit) : go(.voice) }

    // MARK: Learning

    func learn() {
        // Whoever has a writing engine, or switched Live Write off, keeps that.
        if !mac.isNew, Settings.shared.llmProvider == .off {
            let provider = CoworkerModelSettings.provider
            if provider != .chatGPT || ChatGPTAccount.shared.hasConsent(.liveWrite) { Settings.shared.llmProvider = provider; Settings.shared.liveWriteEnabled = true }
        }
        let parts = missing
        guard !parts.isEmpty else { return finish() }
        for part in parts { weights[part] = max(1, mac.size(part)) }
        (hasFailed, timeLeft) = (false, nil)
        for part in parts where !mac.isComing(part) { mac.fetch(part) }
        if stage != .learning { go(.learning) }
        learning?.cancel()
        learning = Task { [weak self] in
            var speed = DownloadSpeed(), quiet = 0
            while let self, !Task.isCancelled {
                let left = missing
                for part in weights.keys { here[part] = max(here[part] ?? 0, left.contains(part) ? min(0.99, mac.amount(part)) : 1) }
                let total = weights.values.reduce(0, +), arrived = weights.reduce(0) { $0 + $1.value * (here[$1.key] ?? 0) }
                withAnimation(.linear(duration: 0.5)) { amount = left.isEmpty ? 1 : min(0.99, arrived / max(1, total)) }
                if let first = left.first { part = first }
                timeLeft = speed.timeLeft(total: total, arrived: arrived, at: ProcessInfo.processInfo.systemUptime)
                if left.isEmpty { return await celebrate(self) }
                // Nothing on its way for a while means it stopped.
                quiet = left.contains(where: mac.isComing) ? 0 : quiet + 1
                if quiet >= 4 { withAnimation(.smooth) { self.hasFailed = true }; return }
                try? await Task.sleep(for: .milliseconds(500))
            }
        }
        @MainActor func celebrate(_ model: AIPlaceModel) async {
            model.joy += 1
            try? await Task.sleep(for: .seconds(model.isStill() ? 0.6 : 1.6))
            model.finish()
        }
    }
    private func finish() {
        defaults.set(true, forKey: Self.finishedKey)
        defaults.removeObject(forKey: Self.stageKey)
        look()
        // Whoever went somewhere else meanwhile is not pulled back.
        if stage != .room { go(.room, .orbit) }
    }

    // MARK: The scene

    private func play() {
        scene?.cancel()
        withAnimation(.smooth(duration: 0.4)) { (progress, said) = (0, 0) }
        guard isSeen, stage == .welcome || stage == .room else { return }
        if stage == .welcome { example = .search }
        guard !isStill() else { (progress, said) = (1, 9); return }
        scene = Task { [weak self] in try? await self?.loop() }
    }
    private func loop() async throws {
        try await Task.sleep(for: .seconds(isInOrbit ? 1.6 : 0.8))
        // Twice, then the finished picture stays: whoever only reads pays for nothing.
        for round in 0..<2 {
            try Task.checkCancellation()
            while said < 9 {
                withAnimation(.spring(duration: 0.5, bounce: 0.35)) { said += 1 }
                try await Task.sleep(for: .milliseconds(150))
            }
            let seconds = feature == .updraft ? 2.6 : example == .instant ? 0.5 : 4.2, start = Date()
            for step in feature == .updraft ? UpdraftScene.steps : OrbitScene.steps(example) {
                try await Task.sleep(for: .seconds(max(0, step * seconds - Date().timeIntervalSince(start))))
                // A letter is simply there.
                if feature == .orbit, OrbitScene.letters.contains(step) { progress = step } else { withAnimation(.spring(duration: 0.7, bounce: 0.15)) { progress = step } }
            }
            joy += 1
            if round == 1 { return }
            try await Task.sleep(for: .seconds(3.4))
            withAnimation(.smooth(duration: 0.6)) {
                (progress, said) = (0, 0)
                if stage == .welcome { feature = feature == .updraft ? .orbit : .updraft } else { example = example == .instant ? .search : .instant }
            }
            try await Task.sleep(for: .seconds(0.8))
        }
    }
}

/// How much of the voice is on the disk. It is counted beside the interface, never in its way.
@MainActor
private final class VoiceArrival {
    static let shared = VoiceArrival()
    private var known: Int64 = 0
    private var counting: Task<Void, Never>?
    var bytes: Int64 {
        if counting == nil {
            counting = Task {
                known = await Task.detached(priority: .utility) { VoiceModelFiles.bytes(in: AIModelStorage.fluidAudioRoot) }.value
                counting = nil
            }
        }
        return known
    }
}

/// How clemii sounds, and whether it speaks at all.
enum CoworkerVoiceChoice: String, CaseIterable, Identifiable {
    case heart = "af_heart", bella = "af_bella", michael = "am_michael", george = "bm_george"
    var id: Self { self }
    var name: String { switch self { case .heart: "Heart"; case .bella: "Bella"; case .michael: "Michael"; case .george: "George" } }
    var line: String { switch self { case .heart: "Warm and close"; case .bella: "Bright and quick"; case .michael: "Calm and low"; case .george: "Clear and British" } }

    @MainActor static let changes = PassthroughSubject<Void, Never>()
    @MainActor static var current: Self {
        get { UserDefaults.standard.string(forKey: "assistant.voice").flatMap(Self.init(rawValue:)) ?? .heart }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: "assistant.voice"); changes.send() }
    }
    @MainActor static var speaks: Bool {
        get { UserDefaults.standard.object(forKey: "assistant.voiceEnabled") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "assistant.voiceEnabled"); changes.send() }
    }
}

extension LiveWriteApps {
    /// Entries for apps that are not here stay saved and are simply not shown.
    @MainActor static var onThisMac: [LiveWriteAppException] {
        installed(Settings.shared.liveWriteAppExceptions) { NSWorkspace.shared.urlForApplication(withBundleIdentifier: $0) != nil }
    }
}
