import AppKit
import Combine
import ClemiiProvenance
import OSLog

enum SpeechSampleError: LocalizedError {
    case busy
    case modelNotReady
    case notRecording
    case tooShort

    var errorDescription: String? {
        switch self {
        case .busy: return "Finish the current recording first."
        case .modelNotReady: return "The local speech model is still preparing."
        case .notRecording: return "Start a recording first."
        case .tooShort: return "Speak for a little longer, then try again."
        }
    }
}

/// Top-level orchestrator. Holds the long-lived components and routes the
/// hotkey → record → transcribe → insert pipeline.
@MainActor
final class DictationCoordinator {

    private static let log = Logger(subsystem: "com.decentralfreedom.clemii", category: "Coordinator")

    enum Phase: Equatable {
        case idle
        case modelLoading(progress: Double)
        case recording
        case transcribing
        /// Whisper has finished; the active profile's LLM is now rewriting the
        /// transcript. Only emitted when the active profile is `.llm`-mode —
        /// Raw-profile dictations skip straight from `.transcribing` to
        /// `.inserted` (zero new UX for default users; see PRD §14.7).
        case postProcessing(profileName: String)
        case inserted
        case error(String)
    }

    let hotkey = HotkeyManager()
    let composeHotkey = HotkeyManager()
    let personaHotkey = HotkeyManager()
    /// Starts or finishes a hands-free dictation (DR-003).
    let handsFreeHotkey = HotkeyManager()
    /// Escape, registered only while a dictation records (DR-004), so it reaches other
    /// apps at any other time. Also with fn held, for hold to talk on the fn key.
    let cancelHotkey = HotkeyManager(combo: .cancelDictation)
    private var gesture = DictationGesture()
    /// The running dictation is hands-free: its cap is longer and the HUD shows the keys.
    private(set) var recordingIsHandsFree = false
    let recorder = AudioRecorder()
    /// Recognition while the user speaks, for the dictation being recorded.
    private var speechRounds: SpeechRoundRunner?
    let inserter = TextInserter()
    let hud = RecordingHUDController()
    let personaWheel = PersonaWheelController()
    private let selectionCapture = SelectionCapture()
    private let selectionEditor = ClemiiSelectionEditor()
    private let verifiedMessages = VerifiedMessageCoordinator()
    private(set) var transcriber: Transcriber
    private let makeTranscriber: @MainActor (String) -> Transcriber
    /// Active post-processor. Swapped in `applySettings()` whenever the user
    /// picks a different profile. Default = `BasicPostProcessor()` so a fresh
    /// install (no stored `activeProfileID`) behaves exactly like pre-profile
    /// builds: trim + dedupe-spaces, no LLM.
    private(set) var postProcessor: TextPostProcessor = BasicPostProcessor()

    /// Published phase for UI subscribers (HUD, settings, menu bar).
    let phase = CurrentValueSubject<Phase, Never>(.idle)

    private var subscriptions = Set<AnyCancellable>()
    private(set) var isModelReady = false
    private(set) var loadedModelID: String?
    private var modelPreparationTask: Task<Void, Never>?
    private var preparingModelID: String?
    private var modelPreparationGeneration = 0
    private var isStarted = false
    var canManageModels: Bool {
        guard transcribeTask == nil, recorder.state != .recording, !vocabularySampleActive,
              modelPreparationTask == nil, !selectionEditor.isPresented else { return false }
        return true
    }

    func releaseModelForRemoval(_ id: String) async throws {
        guard canManageModels else { throw AIModelLibrary.LibraryError.busy }
        guard loadedModelID == id else { return }
        isModelReady = false
        loadedModelID = nil
        await transcriber.unload()
    }
    private var transcribeTask: Task<Void, Never>? { didSet { refreshPipelineIdle() } }
    private var vocabularySampleActive = false { didSet { refreshPipelineIdle() } }
    private var onVocabularySampleLevel: ((Float) -> Void)?
    /// The words the loaded speech model last received.
    private var appliedVocabulary: [VocabularyTerm]?
    private var recordingEditorTarget: ClemiiEditorRecordingTarget?
    private var recordingStartedAt: Date?
    private var recordingPersona: RecordingPersona?
    private var recordingAssistantSessionID: UUID?
    private var pendingAssistantSessionID: UUID?

    var onShowPersonaSettings: (() -> Void)?
    var onBeginAssistant: (() -> UUID?)?
    var onAssistantCaptureState: ((UUID, String) -> Void)?
    var onAssistantLevel: ((Float) -> Void)?
    var onAssistantTranscript: ((UUID, String) -> Void)?
    /// What is understood while the key is still held.
    var onAssistantHeard: ((UUID, String) -> Void)?
    var canOpenAssistant: Bool { !vocabularySampleActive && transcribeTask == nil && recorder.state != .recording }

    /// Whether nothing is being recorded, transcribed, polished or inserted, and no
    /// vocabulary sample runs (UPDATE-05). It turns true only after the text of a
    /// dictation is inserted, so an update never restarts clemii in the middle of one.
    let pipelineIsIdle = CurrentValueSubject<Bool, Never>(true)
    private var pipelineIdleWaiters: [() -> Void] = []

    var isPipelineIdle: Bool { canOpenAssistant }

    /// Runs `action` now if the pipeline is idle, otherwise once it next becomes idle.
    func whenPipelineIdle(_ action: @escaping () -> Void) {
        if isPipelineIdle { action() } else { pipelineIdleWaiters.append(action) }
    }

    private func refreshPipelineIdle() {
        let idle = isPipelineIdle
        if pipelineIsIdle.value != idle { pipelineIsIdle.send(idle) }
        guard idle, !pipelineIdleWaiters.isEmpty else { return }
        // Let the change that made the pipeline idle finish before a waiter quits clemii.
        DispatchQueue.main.async { [weak self] in
            guard let self, self.isPipelineIdle else { return }
            let waiters = self.pipelineIdleWaiters
            self.pipelineIdleWaiters.removeAll()
            waiters.forEach { $0() }
        }
    }

    private struct RecordingPersona: Sendable {
        let profile: Profile
        let provider: LLMProvider
    }

    init(makeTranscriber: @escaping @MainActor (String) -> Transcriber = TranscriberFactory.make(for:)) {
        self.makeTranscriber = makeTranscriber
        self.transcriber = makeTranscriber(Settings.shared.modelID)
        bind()
    }

    private func bind() {
        // Recording starts and stops show in the phase; the task and sample flags refresh themselves.
        phase
            .sink { [weak self] _ in self?.refreshPipelineIdle() }
            .store(in: &subscriptions)
        Settings.shared.didChange
            .sink { [weak self] in self?.applySettings() }
            .store(in: &subscriptions)
        // Only installing or removing the boost matters here, not each percent of a download.
        VocabularyBoostStore.shared.$state
            .map { $0 == .installed }
            .removeDuplicates()
            .sink { [weak self] _ in Task { @MainActor in self?.refreshVocabulary(force: true) } }
            .store(in: &subscriptions)

        NotificationCenter.default.publisher(for: HotkeyRecorderControl.isRecordingDidChange)
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in self?.pauseGlobalShortcuts(HotkeyRecorderControl.isAnyRecording) }
            .store(in: &subscriptions)

        hotkey.onPress = { [weak self] in self?.handleDictationKey(.dictationKeyDown) }
        hotkey.onRelease = { [weak self] in self?.handleDictationKey(.dictationKeyUp) }
        handsFreeHotkey.onPress = { [weak self] in self?.handleDictationKey(.handsFreeKeyDown) }
        cancelHotkey.alsoWhileFnHeld = true
        cancelHotkey.onPress = { [weak self] in self?.handleDictationKey(.cancelKey) }
        hotkey.onAssistantChord = { [weak self] in self?.openAssistantFromChord() }
        hotkey.onAssistantRelease = { [weak self] in self?.releaseAssistantChord() }
        composeHotkey.onPress = { [weak self] in self?.composeWithClemii() }
        personaHotkey.onPress = { [weak self] in self?.togglePersonaSelector() }
        selectionEditor.onToggleVoiceInput = { [weak self] in self?.toggleComposerVoiceInput() }

        // Audio level updates flow straight to the HUD — they're a per-buffer
        // signal (10–40 Hz) that no other subscriber consumes. Re-emitting them
        // through `phase` made the menu-bar controller re-render its icon /
        // tooltip at audio rate for nothing. The HUD waveform itself is the
        // only meaningful consumer; it gates by its own `.live` style internally.
        recorder.onLimitReached = { [weak self] in self?.recordingLimitReached() }
        recorder.onLevel = { [weak self] level in
            guard let self else { return }
            if self.vocabularySampleActive {
                self.onVocabularySampleLevel?(level)
                return
            }
            if self.recordingAssistantSessionID != nil {
                self.onAssistantLevel?(level)
            } else if self.recordingEditorTarget != nil {
                self.selectionEditor.updateVoiceInputLevel(level)
            } else {
                self.hud.update(level: level)
                if self.recordingFirstTry != nil { self.onFirstTryLevel?(level) }
            }
        }
    }

    func start() {
        guard !isStarted else { return }
        isStarted = true
        applySettings()
        hotkey.start()
        composeHotkey.start()
        personaHotkey.start()
        handsFreeHotkey.start()
        Task { await prepareModelInBackground() }
    }

    /// While the user records a shortcut in Settings, clemii's own global shortcuts step
    /// aside: a registered hot key is consumed by macOS before the recorder could see it.
    private func pauseGlobalShortcuts(_ paused: Bool) {
        guard isStarted else { return }
        let managers = [hotkey, composeHotkey, personaHotkey, handsFreeHotkey]
        if paused {
            managers.forEach { $0.stop() }
        } else {
            managers.forEach { $0.start() }
        }
    }

    func stop() {
        isStarted = false
        hotkey.stop()
        composeHotkey.stop()
        personaHotkey.stop()
        handsFreeHotkey.stop()
        cancelHotkey.stop()
        gesture = DictationGesture()
        recordingIsHandsFree = false
        personaWheel.hide()
        cancelVocabularySample()
        transcribeTask?.cancel()
        transcribeTask = nil
        modelPreparationGeneration += 1
        modelPreparationTask?.cancel()
        modelPreparationTask = nil
        preparingModelID = nil
        isModelReady = false
        loadedModelID = nil
        recordingEditorTarget = nil
        recordingStartedAt = nil
        recordingPersona = nil
        recordingFirstTry = nil
        recordingAssistantSessionID = nil
    }

    func prepareVerifiedMessages() async throws {
        try await verifiedMessages.prepareRegistration()
    }

    /// The first try, in the first-run window: the real shortcut, recorder and speech model, but the
    /// words go to that window alone. They reach no other app, no history and no proof (OB-003).
    /// Asked when a recording begins; it answers nothing while another window has the keyboard.
    var firstTry: (() -> ((String) -> Void)?)?
    var onFirstTryLevel: ((Float) -> Void)?
    private var recordingFirstTry: ((String) -> Void)?

    /// macOS gives a monitor the keys of other apps only when it was set up with Accessibility allowed.
    func accessibilityWasAllowed() {
        guard isStarted, !HotkeyRecorderControl.isAnyRecording else { return }
        pauseGlobalShortcuts(false)
    }

    /// The model that hears the next vocabulary sample, once it is ready.
    var vocabularySampleModelID: String? { isModelReady ? loadedModelID : nil }

    /// Records a clip for teaching clemii a word (PRD R13): the same recorder and speech model
    /// as dictation, but no HUD, history, journal or inserted text. Dictation waits meanwhile.
    func beginVocabularySample(onLevel: @escaping (Float) -> Void) throws {
        guard transcribeTask == nil, recorder.state != .recording, !vocabularySampleActive else {
            throw SpeechSampleError.busy
        }
        guard isModelReady else { throw SpeechSampleError.modelNotReady }
        try recorder.start(journaling: false)
        vocabularySampleActive = true
        onVocabularySampleLevel = onLevel
    }

    /// What the speech model heard, exactly as it heard it: no vocabulary, no clean-up.
    /// Nil when it recognised nothing.
    func finishVocabularySample() async throws -> String? {
        guard vocabularySampleActive, recorder.state == .recording else { throw SpeechSampleError.notRecording }
        onVocabularySampleLevel = nil
        defer { vocabularySampleActive = false }
        var samples = recorder.stop()
        // A single word can be shorter than the model's minimum input; trailing silence
        // lets it through without changing what is heard.
        let minimum = Int(AudioRecorder.targetSampleRate * 1.2)
        if samples.count < minimum { samples += [Float](repeating: 0, count: minimum - samples.count) }
        return try await transcriber.transcribeUnaided(
            samples: samples,
            language: Settings.shared.language,
            fallbackCount: Settings.shared.transcriptionQuality.fallbackCount
        )
    }

    func cancelVocabularySample() {
        guard vocabularySampleActive else { return }
        onVocabularySampleLevel = nil
        vocabularySampleActive = false
        _ = recorder.stop()
    }

    func editSelectionWithClemii(sourceApplication: NSRunningApplication? = nil) {
        openClemiiEditor(sourceApplication: sourceApplication)
    }

    func composeWithClemii() {
        openClemiiEditor()
    }

    private func openClemiiEditor(sourceApplication: NSRunningApplication? = nil) {
        guard recorder.state != .recording else {
            hud.flash(message: "Finish dictation first")
            return
        }
        let context = selectionCapture.resolveEditorContext(
            recentActivities: ActivityStore.shared.history,
            sourceApplication: sourceApplication
        )
        Task { await presentSelectionEditor(context: context) }
    }

    private func presentSelectionEditor(context: ClemiiSelectionContext) async {
        guard let edit = await selectionEditor.present(
            context: context,
            language: Settings.shared.language,
            provider: Settings.shared.llmProvider,
            profiles: Settings.shared.profiles,
            activeProfile: Settings.shared.activeProfile,
            origin: context.origin
        ) else { return }

        let signingHUDTask: Task<Void, Never>? = if edit.signatureRequested,
                                                    Settings.shared.verifiedMessagesEnabled,
                                                    Settings.shared.showHUD {
            Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
                self?.hud.show(state: .signing)
            }
        } else {
            nil
        }
        let proofOrigin: VerifiedMessageDraft.Origin = switch edit.origin {
        case .newDraft: .newDraft
        case .recentClemiiOutput: .recentClemiiOutput
        }
        let verifiedText: VerifiedMessageText
        if edit.signatureRequested {
            verifiedText = await verifiedMessages.textWithProof(for: VerifiedMessageDraft(
                origin: proofOrigin,
                samples: [],
                rawText: edit.sourceText,
                finalText: edit.finalText,
                language: Settings.shared.language,
                modelID: "hush-editor",
                modelName: "clemii Editor",
                personaName: edit.personaName,
                providerName: edit.providerName,
                destinationBundleIdentifier: context.bundleIdentifier,
                destinationApplicationName: context.applicationName,
                destinationIsSecureField: context.isSecureField,
                destinationWebsiteHost: context.websiteHost,
                destinationIsBrowserAddressOrSearchField: context.isBrowserAddressOrSearchField,
                containsManualEdits: edit.containsManualEdits,
                voiceSegments: edit.voiceSegments,
                parentProofId: context.parentProofId,
                parentProofCommitment: context.parentProofCommitment,
                parentProvenanceEvents: context.parentProvenanceEvents,
                composerStartedAt: edit.startedAt,
                refinedAt: edit.refinedAt
            ))
        } else {
            // The user turned the Verified light off for this message: nothing is signed or published.
            verifiedText = VerifiedMessageText(
                text: edit.finalText,
                richText: nil,
                isVerified: false,
                publicationWarning: nil
            )
        }
        signingHUDTask?.cancel()

        let destinationIsSafe = await selectionCapture.prepareDestination(context)
        let outcome = inserter.insert(
            verifiedText.insertionContent,
            automatically: destinationIsSafe
        )
        let destinationName: String
        let destinationBundleIdentifier: String?
        switch outcome {
        case .insertedAutomatically:
            destinationName = context.applicationName
            destinationBundleIdentifier = context.bundleIdentifier
        case .copiedToClipboard, .missingAccessibilityPermission:
            destinationName = "Clipboard"
            destinationBundleIdentifier = nil
        }
        ActivityStore.shared.recordEditorOutput(
            text: edit.finalText,
            appName: destinationName,
            appBundleIdentifier: destinationBundleIdentifier,
            personaName: edit.personaName,
            providerName: edit.providerName,
            copiedToClipboard: outcome != .insertedAutomatically,
            proofId: verifiedText.proofId,
            proofCommitment: verifiedText.proofCommitment,
            provenanceEvents: verifiedText.provenanceEvents,
            sourceText: edit.sourceText
        )

        if let warning = verifiedText.publicationWarning {
            hud.flash(message: warning)
            return
        }
        if outcome == .insertedAutomatically,
           let suppression = verifiedText.destinationSuppression,
           shouldShowSuppressionNotice(
            suppression,
            destinationBundleIdentifier: context.bundleIdentifier
           ) {
            hud.flash(message: suppression.notice)
            return
        }
        switch outcome {
        case .insertedAutomatically:
            hud.show(state: .inserted(
                words: edit.finalText.split { $0.isWhitespace }.count,
                app: context.applicationName,
                verified: verifiedText.isVerified
            ))
            hud.hideAfter(seconds: 1.9)
        case .copiedToClipboard:
            hud.flash(message: destinationIsSafe ? "Message copied" : "Source changed - message copied")
        case .missingAccessibilityPermission:
            hud.flash(message: "Edited text copied - enable Accessibility to replace")
        }
    }

    private func applySettings() {
        hotkey.update(combo: Settings.shared.hotkey)
        composeHotkey.update(combo: Settings.shared.composeHotkey)
        personaHotkey.update(combo: Settings.shared.personaHotkey)
        handsFreeHotkey.update(combo: Settings.shared.handsFreeHotkey)
        // Rebuild the post-processor whenever settings change - covers the
        // user switching profiles from the menu bar or editing a profile's
        // prompt in Settings. Cheap: `LLMPostProcessor.make` is a value-type
        // factory, no model loading happens here.
        if let profile = Settings.shared.activeDictationProfile {
            postProcessor = LLMPostProcessor.make(
                for: profile,
                provider: Settings.shared.llmProvider
            )
        } else {
            postProcessor = BasicPostProcessor()
        }
        refreshVocabulary()
    }

    /// Hands the user's words to the speech model (PRD R13) when the model is ready and the
    /// list or the boost changed.
    private func refreshVocabulary(force: Bool = false) {
        guard isModelReady else { return }
        let terms = Settings.shared.vocabulary
        guard force || terms != appliedVocabulary else { return }
        appliedVocabulary = terms
        let transcriber = transcriber
        Task { await transcriber.setVocabulary(terms) }
    }

    /// Translate raw Core Audio / AVFoundation errors into something a user can act on.
    /// AVAudioEngine surfaces OSStatus codes via `(com.apple.coreaudio.avfaudio error N.)`
    /// strings that are meaningless without a reference table.
    private static func friendlyAudioErrorMessage(for error: NSError) -> String {
        switch error.code {
        case -10868:
            // kAudioFormatUnsupportedFormatError — most often a transient route
            // change (BT pairing, another app releasing the mic). We already retry
            // once internally; reaching this branch means the second try also failed.
            return "Mic unavailable — try again"
        case -10851, -10877:
            // kAudioUnitErr_InvalidProperty / NoConnection — input device gone away.
            return "Mic disconnected"
        case -10863:
            // kAudioHardwareNotRunningError
            return "Audio system not ready — try again"
        default:
            return "Couldn't start recording"
        }
    }

    func prepareModelInBackground() async {
        let id = Settings.shared.modelID
        if isModelReady, loadedModelID == id {
            if case .modelLoading = phase.value { phase.send(.idle) }
            return
        }

        if let existing = modelPreparationTask, preparingModelID == id {
            await existing.value
            return
        }

        // WhisperKit's Hub downloader is not safe for overlapping writes. If the user
        // switches models while one is preparing, cancel and fully drain the old task
        // before touching either model or tokenizer cache again.
        if let existing = modelPreparationTask {
            modelPreparationGeneration += 1
            existing.cancel()
            await existing.value
            guard Settings.shared.modelID == id else { return }
        }

        modelPreparationGeneration += 1
        let generation = modelPreparationGeneration
        preparingModelID = id
        isModelReady = false
        loadedModelID = nil

        // A cancelled WhisperKit initializer may finish unwinding after cancellation.
        // A fresh backend prevents that obsolete instance from overwriting the model
        // selected by the user.
        let oldTranscriber = transcriber
        let candidate = makeTranscriber(id)
        transcriber = candidate
        await oldTranscriber.unload()

        Self.log.info("Preparing model \(id, privacy: .public)")
        phase.send(.modelLoading(progress: 0))

        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                try await candidate.prepare(modelID: id) { [weak self] progress in
                    guard let self,
                          self.modelPreparationGeneration == generation,
                          Settings.shared.modelID == id else { return }
                    self.phase.send(.modelLoading(progress: progress))
                }
                try Task.checkCancellation()
                guard self.modelPreparationGeneration == generation,
                      Settings.shared.modelID == id else { return }
                self.isModelReady = true
                self.loadedModelID = id
                self.refreshVocabulary(force: true)
                self.phase.send(.idle)
                await self.recoverInterruptedDictations()
            } catch is CancellationError {
                Self.log.info("Cancelled obsolete model preparation for \(id, privacy: .public)")
            } catch {
                guard self.modelPreparationGeneration == generation,
                      Settings.shared.modelID == id else { return }
                self.isModelReady = false
                self.loadedModelID = nil
                Self.log.error("Model load failed: \(error.localizedDescription, privacy: .public)")
                self.phase.send(.error(error.localizedDescription))
            }
        }
        modelPreparationTask = task
        await task.value
        if modelPreparationGeneration == generation {
            modelPreparationTask = nil
            preparingModelID = nil
        }
    }

    // MARK: Hotkey routing

    func togglePersonaSelector() {
        let personasAvailable = Settings.shared.llmProvider != .off
            && LLMRuntime.shared.isActiveProviderReady
        #if DEBUG
        let forceAvailable = ProcessInfo.processInfo.arguments.contains(
            "--persona-selector-ready-for-testing"
        )
        #else
        let forceAvailable = false
        #endif

        guard personasAvailable || forceAvailable else {
            personaWheel.hide()
            onShowPersonaSettings?()
            return
        }

        personaWheel.toggle(
            profiles: Settings.shared.profiles,
            activeProfileID: Settings.shared.activeProfileID,
            personaEnabled: Settings.shared.liveWriteEnabled && Settings.shared.dictationPersonaEnabled,
            personasAvailable: true
        ) { [weak self] selection in
            switch selection {
            case .noPersona:
                Settings.shared.dictationPersonaEnabled = false
                self?.hud.flash(message: Settings.shared.liveWriteEnabled ? "Updraft, no persona" : "No persona active")
            case .profile(let profile):
                Settings.shared.activeProfileID = profile.id
                self?.hud.flash(message: "\(profile.name) active")
            }
        }
    }

    /// Whether a dictation records now. The assistant's recording belongs to its chord.
    private var isDictationRecording: Bool {
        recorder.state == .recording && recordingAssistantSessionID == nil
            && !vocabularySampleActive
    }

    /// Every dictation key goes through `DictationGesture` (DR-003, DR-004).
    private func handleDictationKey(_ input: DictationGesture.Input) {
        let command = gesture.handle(input, mode: Settings.shared.hotkeyMode.gestureMode,
                                     isRecording: isDictationRecording)
        switch command {
        case .none:
            break
        case .start(let handsFree):
            beginRecording(handsFree: handsFree)
            prefetchWritingModel()
        case .makeHandsFree:
            makeRecordingHandsFree()
        case .finish:
            if recorder.state == .recording { endRecordingAndTranscribe() }
        case .cancel:
            cancelDictation()
        }
    }

    /// The hands-free keys arrived while the dictation key was held: the recording that
    /// key started keeps going, with the longer cap, and no key needs to stay down.
    private func makeRecordingHandsFree() {
        guard recorder.state == .recording, recordingEditorTarget == nil else { return }
        recordingIsHandsFree = true
        recorder.raiseLimit(to: AudioRecorder.handsFreeMaxDuration)
        if Settings.shared.showHUD {
            hud.showHandsFree(Self.handsFreeHUD(), limit: recorder.limit)
        }
    }

    static func handsFreeHUD(settings: Settings = .shared) -> HUDHandsFree {
        HUDHandsFree(finishKeys: settings.hotkey.displayName,
                     cancelKeys: ShortcutChord(KeyCombo.cancelDictation).displayName)
    }

    /// DR-004: Escape throws the recording away. Nothing is inserted or kept.
    private func cancelDictation() {
        guard recorder.state == .recording, recordingAssistantSessionID == nil else { return }
        Self.log.info("Dictation cancelled")
        discardSpeechRounds()
        discardRecording()
        dictationRecordingEnded()
        if recordingEditorTarget != nil { selectionEditor.updateVoiceInputState(.idle) }
        recordingEditorTarget = nil
        recordingStartedAt = nil
        recordingPersona = nil
        recordingFirstTry = nil
        phase.send(.idle)
        hud.flash(message: "Dictation cancelled")
    }

    /// Escape belongs to clemii only while a dictation records.
    private func dictationRecordingEnded() {
        cancelHotkey.stop()
        recordingIsHandsFree = false
    }

    private func prefetchWritingModel() {
        // PRD §8.2 — the hotkey press IS the LLM prefetch signal. Kick off
        // Qwen weight-loading in the background while the user starts
        // speaking, so for any dictation longer than ~3 s the cold-load
        // cost (3–6 s) is fully absorbed by the recording window. No-op
        // when the provider is `.off`, or when Apple Intelligence is picked
        // (system manages its own warm state), or when Qwen weights aren't
        // downloaded yet.
        if Settings.shared.activeDictationProfile != nil {
            LLMRuntime.shared.preload()
        }
    }

    private func openAssistantFromChord() {
        guard transcribeTask == nil, recordingEditorTarget == nil else {
            hud.flash(message: "Finish the current recording first")
            return
        }
        // Fn can arrive before Control. Discard that partial dictation before
        // opening the assistant; releasing the chord must never paste it.
        _ = gesture.handle(.assistantChord, mode: Settings.shared.hotkeyMode.gestureMode, isRecording: isDictationRecording)
        // The keys rarely go down at the same moment. A dictation that began with the first one is this
        // request already: a second start of the microphone would lose its first words.
        if recorder.state == .recording, let startedAt = recordingStartedAt, Date().timeIntervalSince(startedAt) < Self.chordGrace, !recorder.reachedLimit {
            guard let id = onBeginAssistant?() else { return cancelTakenOver() }
            dictationRecordingEnded()
            recordingPersona = nil
            recordingFirstTry = nil
            pendingAssistantSessionID = id
            recordingAssistantSessionID = id
            speechRounds?.onHeard = { [weak self] in self?.onAssistantHeard?(id, $0) }
            hud.hide()
            onAssistantCaptureState?(id, "listening")
            return
        }
        if recorder.state == .recording {
            discardSpeechRounds()
            discardRecording()
            dictationRecordingEnded()
            recordingStartedAt = nil
            recordingPersona = nil
            recordingFirstTry = nil
            recordingAssistantSessionID = nil
            hud.hide()
            phase.send(.idle)
        }
        guard let id = onBeginAssistant?() else { return }
        pendingAssistantSessionID = id
        beginRecording(assistantID: id)
    }

    /// Two keys pressed as one are never further apart than this.
    private static let chordGrace: TimeInterval = 1
    private func cancelTakenOver() {
        discardSpeechRounds()
        discardRecording()
        dictationRecordingEnded()
        (recordingStartedAt, recordingPersona, recordingFirstTry) = (nil, nil, nil)
        hud.hide()
        phase.send(.idle)
    }

    private func releaseAssistantChord() {
        if recordingAssistantSessionID != nil, recorder.state == .recording { endRecordingAndTranscribe() }
        else if let id = pendingAssistantSessionID {
            onAssistantCaptureState?(id, "Hold \(ClemiiShortcuts.chord(.assistant).displayName) when the microphone is ready.")
        }
        pendingAssistantSessionID = nil
    }

    func toggleAssistantRecording() {
        if recordingAssistantSessionID != nil, recorder.state == .recording {
            releaseAssistantChord()
        } else { openAssistantFromChord() }
    }

    func cancelAssistantRecording() {
        pendingAssistantSessionID = nil
        guard recordingAssistantSessionID != nil else { return }
        discardSpeechRounds()
        if recorder.state == .recording { discardRecording() }
        recordingAssistantSessionID = nil
        recordingStartedAt = nil
        recordingPersona = nil
        recordingFirstTry = nil
        hud.hide()
        phase.send(.idle)
    }

    // MARK: Recording

    private func toggleComposerVoiceInput() {
        guard let target = selectionEditor.focusedRecordingTarget else { return }
        if recorder.state == .recording {
            guard recordingEditorTarget?.sessionID == target.sessionID else {
                showComposerVoiceError("Another recording is already active")
                return
            }
            endRecordingAndTranscribe()
        } else {
            beginRecording()
        }
    }

    private func showComposerVoiceError(_ message: String) {
        selectionEditor.updateVoiceInputState(.error(message))
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.7))
            guard let self, self.recorder.state != .recording else { return }
            self.selectionEditor.updateVoiceInputState(.idle)
        }
    }

    private func beginRecording(assistantID: UUID? = nil, handsFree: Bool = false) {
        guard !AIModelLibrary.shared.isRemoving else { return }
        let editorTarget = assistantID == nil ? selectionEditor.focusedRecordingTarget : nil
        let assistantTarget = assistantID
        if let assistantID, pendingAssistantSessionID != assistantID { return }
        guard !vocabularySampleActive else {
            hud.flash(message: "clemii is learning a word")
            return
        }
        guard transcribeTask == nil else {
            if editorTarget != nil { showComposerVoiceError("Finishing the previous recording") }
            else { hud.flash(message: "Finishing previous recording") }
            return
        }
        guard isModelReady else {
            if let assistantTarget { onAssistantCaptureState?(assistantTarget, "Parakeet is still loading. Try again when it is ready.") }
            else if editorTarget != nil { showComposerVoiceError("The speech model is still loading") }
            else { hud.flash(message: "Loading model…") }
            return
        }
        guard PermissionsChecker.microphoneStatus == .authorized else {
            Task {
                let ok = await PermissionsChecker.requestMicrophone()
                if ok { self.beginRecording(assistantID: assistantID, handsFree: handsFree) }
                else if let assistantTarget { self.onAssistantCaptureState?(assistantTarget, "Allow microphone access in System Settings to talk to clemii.") }
                else if editorTarget != nil { self.showComposerVoiceError("Microphone access is required") }
                else { self.hud.flash(message: "Microphone access denied") }
            }
            return
        }

        do {
            recordingEditorTarget = editorTarget
            recordingAssistantSessionID = assistantTarget
            recordingFirstTry = editorTarget == nil && assistantTarget == nil ? firstTry?() : nil
            // Live Write steps aside in terminals, editors, AI chats and other apps the user
            // listed (PRD R4): the words go in as spoken.
            let front = NSWorkspace.shared.frontmostApplication
            let liveWriteExcluded = LiveWriteApps.isExcluded(
                front?.bundleIdentifier,
                websiteHost: front.flatMap { FocusedDestinationInspector.context(for: $0).websiteHost },
                apps: Settings.shared.liveWriteAppExceptions,
                websites: Settings.shared.liveWriteWebsiteExceptions
            )
            if recordingEditorTarget == nil, assistantTarget == nil, recordingFirstTry == nil, !liveWriteExcluded,
               let profile = Settings.shared.activeDictationProfile {
                recordingPersona = RecordingPersona(
                    profile: profile,
                    provider: Settings.shared.llmProvider
                )
            } else {
                recordingPersona = nil
            }
            try recorder.start()
            recordingStartedAt = Date()
            speechRounds = SpeechRoundRunner(transcriber: transcriber, language: Settings.shared.language, recorder: recorder)
            if let assistantTarget { speechRounds?.onHeard = { [weak self] in self?.onAssistantHeard?(assistantTarget, $0) } }
            speechRounds?.start()
            // Go straight to "Listening" — the first audible buffer typically arrives
            // <100 ms after `engine.start()` on built-in / wired mics, and showing an
            // intermediate "Connecting…" state for that window felt sluggish next to
            // tools like the original Whisper. On Bluetooth (SCO) the user may lose
            // ~200–400 ms of leading speech while the voice profile is being set up,
            // but that's the same trade-off every other dictation app makes.
            phase.send(.recording)
            if let assistantTarget {
                hud.hide()
                onAssistantCaptureState?(assistantTarget, "listening")
            } else if editorTarget != nil {
                hud.hide()
                selectionEditor.updateVoiceInputState(.listening)
            } else {
                // DR-004: Escape cancels while this dictation records, and only then.
                cancelHotkey.start()
                if Settings.shared.showHUD { hud.show(state: .recording) }
                if handsFree { makeRecordingHandsFree() }
            }
        } catch {
            recordingEditorTarget = nil
            recordingAssistantSessionID = nil
            recordingStartedAt = nil
            recordingPersona = nil
            recordingFirstTry = nil
            let nsError = error as NSError
            Self.log.error("recorder.start failed: code=\(nsError.code) domain=\(nsError.domain, privacy: .public) desc=\(error.localizedDescription, privacy: .public)")
            let friendly = Self.friendlyAudioErrorMessage(for: nsError)
            phase.send(.error(friendly))
            if let assistantTarget {
                onAssistantCaptureState?(assistantTarget, friendly)
            } else if editorTarget != nil {
                showComposerVoiceError(friendly)
            } else {
                hud.show(state: .error(friendly))
                hud.hideAfter(seconds: 1.9)
            }
            phase.send(.idle)
        }
    }

    /// A recording that is thrown away needs no more rounds.
    private func discardSpeechRounds() {
        speechRounds?.cancel()
        speechRounds = nil
    }

    /// Stops a recording whose audio is not wanted, and removes its copy on disk.
    private func discardRecording() {
        _ = recorder.stop()
        if let id = recorder.lastRecordingID { recorder.journal.discard(id) }
    }

    /// R1: dictations interrupted by a crash, sleep or force quit are transcribed at the
    /// next launch, once the speech model is ready, and kept in History (or copied when
    /// History is off). They are never inserted: the app they were meant for is unknown.
    func recoverInterruptedDictations() async {
        let leftovers = recorder.journal.leftovers()
        guard !leftovers.isEmpty else { return }
        var recovered = 0
        for entry in leftovers {
            let samples = recorder.journal.samples(of: entry)
            guard Double(samples.count) / AudioRecorder.targetSampleRate >= 0.4,
                  let text = try? await transcriber.transcribe(
                    samples: samples, language: Settings.shared.language,
                    fallbackCount: Settings.shared.transcriptionQuality.fallbackCount),
                  !text.isEmpty else {
                recorder.journal.discard(entry.id)
                continue
            }
            if Settings.shared.historyRetention != .off {
                ActivityStore.shared.record(
                    text: text, appName: "Recovered", appBundleIdentifier: nil,
                    duration: Double(samples.count) / AudioRecorder.targetSampleRate,
                    modelID: Settings.shared.modelID,
                    modelName: ModelInfo.info(for: Settings.shared.modelID)?.displayName
                        ?? ModelInfo.deriveDisplayName(from: Settings.shared.modelID),
                    personaName: nil, providerName: nil, copiedToClipboard: false
                )
            } else {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text, forType: .string)
            }
            recorder.journal.discard(entry.id)
            recovered += 1
        }
        Self.log.notice("Recovered \(recovered) interrupted dictation(s)")
        guard recovered > 0 else { return }
        let message: String
        if Settings.shared.historyRetention == .off {
            message = "Recovered an interrupted dictation. It is on the clipboard."
        } else if recovered == 1 {
            message = "Recovered an interrupted dictation. It is in History."
        } else {
            message = "Recovered \(recovered) interrupted dictations. They are in History."
        }
        hud.flash(message: message)
    }

    /// R1: a dictation that reaches the recording limit is finished as if the key had been
    /// released, so a stuck key or a lost release never throws away what was said.
    private func recordingLimitReached() {
        guard recorder.state == .recording else { return }
        Self.log.notice("Recording limit reached; transcribing what was recorded")
        endRecordingAndTranscribe()
    }

    private func endRecordingAndTranscribe() {
        let captureStartedAt = recordingStartedAt ?? Date()
        recordingStartedAt = nil
        let reachedLimit = recorder.reachedLimit
        let limit = recorder.limit
        let samples = recorder.stop()
        dictationRecordingEnded()
        let rounds = speechRounds
        speechRounds = nil
        rounds?.cancel()
        let recordingID = recorder.lastRecordingID
        let editorTarget = recordingEditorTarget
        recordingEditorTarget = nil
        let assistantTarget = recordingAssistantSessionID
        recordingAssistantSessionID = nil
        let persona = recordingPersona
        recordingPersona = nil
        let firstTry = recordingFirstTry
        recordingFirstTry = nil
        let durationSec = Double(samples.count) / AudioRecorder.targetSampleRate
        let pipelineStart = CFAbsoluteTimeGetCurrent()
        Self.log.info("endRecording: \(samples.count) samples (\(String(format: "%.2f", durationSec))s)")

        // Whisper needs a real chunk of audio to detect speech reliably. A 100 ms tap on
        // the hotkey produces under that, and the model returns empty — surface a hint
        // instead of "Silence" so the user knows to hold longer.
        if durationSec < 0.4 {
            phase.send(.error("Hold longer"))
            if let assistantTarget {
                onAssistantCaptureState?(assistantTarget, "Hold \(ClemiiShortcuts.chord(.assistant).displayName) while you speak, then release.")
            } else if editorTarget != nil {
                showComposerVoiceError("Keep speaking a little longer")
            } else {
                hud.show(state: .error(Settings.shared.hotkeyMode == .pushToTalk ? "Hold the shortcut while you speak" : "Speak a little longer"))
                hud.hideAfter(seconds: 1.9)
            }
            phase.send(.idle)
            return
        }

        let language = Settings.shared.language
        let fallbackCount = Settings.shared.transcriptionQuality.fallbackCount
        phase.send(.transcribing)
        if let assistantTarget {
            onAssistantCaptureState?(assistantTarget, "transcribing")
        } else if editorTarget != nil {
            selectionEditor.updateVoiceInputState(.transcribing)
        } else if Settings.shared.showHUD {
            hud.show(state: .transcribing)
        }

        transcribeTask = Task { [weak self] in
            guard let self else { return }
            await self.runTranscription(
                samples: samples,
                language: language,
                fallbackCount: fallbackCount,
                pipelineStart: pipelineStart,
                captureStartedAt: captureStartedAt,
                editorTarget: editorTarget,
                assistantTarget: assistantTarget,
                persona: persona,
                firstTry: firstTry,
                reachedLimit: reachedLimit,
                limit: limit,
                rounds: rounds,
                recordingID: recordingID
            )
            self.transcribeTask = nil
        }
    }

    private func runTranscription(samples: [Float], language: String,
                                   fallbackCount: Int,
                                   pipelineStart: CFAbsoluteTime,
                                   captureStartedAt: Date,
                                   editorTarget: ClemiiEditorRecordingTarget?,
                                   assistantTarget: UUID?,
                                   persona: RecordingPersona?,
                                   firstTry: ((String) -> Void)?,
                                   reachedLimit: Bool = false,
                                   limit: TimeInterval,
                                   rounds: SpeechRoundRunner? = nil,
                                   recordingID: UUID? = nil) async {
        // The audio stays on disk until its text is safe; errors keep it for recovery.
        let releaseRecording = { [recorder] in if let recordingID { recorder.journal.discard(recordingID) } }
        do {
            let transcribeStart = CFAbsoluteTimeGetCurrent()
            let streamed = await rounds?.finish(samples: samples)
            let recognized: String?
            if let streamed { recognized = streamed } else {
                recognized = try await transcriber.transcribe(samples: samples, language: language, fallbackCount: fallbackCount)
            }
            guard let raw = recognized else {
                Self.log.notice("Transcribe returned empty for \(samples.count) samples (lang=\(language, privacy: .public))")
                releaseRecording()
                phase.send(.error("No speech detected"))
                if let assistantTarget {
                    onAssistantCaptureState?(assistantTarget, "I didn't hear speech. Hold \(ClemiiShortcuts.chord(.assistant).displayName) and try again.")
                } else if editorTarget != nil {
                    showComposerVoiceError("No speech detected")
                } else {
                    hud.show(state: .error("No speech detected"))
                    hud.hideAfter(seconds: 1.9)
                }
                phase.send(.idle)
                return
            }
            let transcribeSec = CFAbsoluteTimeGetCurrent() - transcribeStart
            if let assistantTarget {
                // Bound command input never enters the insertion, persona, history,
                // or Verified Messages pipelines. A closed session discards it.
                onAssistantTranscript?(assistantTarget, raw)
                releaseRecording()
                hud.hide()
                phase.send(.idle)
                return
            }
            // Never the text itself: transcripts stay out of the system log (PRD R2).
            Self.log.info("Transcribe ok: \(raw.count) characters")

            if let editorTarget {
                await completeComposerVoiceSegment(
                    rawText: raw,
                    samples: samples,
                    language: language,
                    captureStartedAt: captureStartedAt,
                    target: editorTarget
                )
                releaseRecording()
                return
            }

            if let firstTry {
                firstTry((try? await BasicPostProcessor().process(raw, language: language)) ?? raw)
                releaseRecording()
                hud.hide()
                phase.send(.inserted)
                phase.send(.idle)
                return
            }

            // Only emit the new `.postProcessing` phase when an AI provider
            // is on. Users with `llmProvider == .off` see exactly the same
            // phase sequence as before — `.transcribing → .inserted`. This
            // is the load-bearing invariant from PRD §14.7: zero new UX for
            // the default user.
            let profile = persona?.profile
            let provider = persona?.provider ?? .off
            let llmActive = profile != nil
            let postStart = CFAbsoluteTimeGetCurrent()
            if let profile {
                phase.send(.postProcessing(profileName: profile.name))
                if Settings.shared.showHUD {
                    hud.show(state: .polishing(
                        profileName: profile.name,
                        providerName: provider.displayName,
                        isCloud: provider == .chatGPT
                    ))
                }
            }
            let processed: String
            var completionWarningMessage: String?
            // Neutral, not an error: the dictation worked, it only stopped early.
            let limitNotice = reachedLimit
                ? "Stopped at \(AudioRecorder.describe(limit: limit)). Everything until then was kept." : nil
            do {
                if let profile {
                    processed = try await LLMPostProcessor.make(
                        for: profile,
                        provider: provider
                    ).process(raw, language: language)
                } else {
                    processed = try await BasicPostProcessor().process(raw, language: language)
                }
            } catch let llmError as LLMPostProcessor.Error {
                // Graceful degradation: paste the raw transcript and stash a
                // user-visible message we'll surface AFTER the paste lands,
                // so the user sees what happened instead of a confusing
                // "Inserted" with mysteriously-unmodified text.
                Self.log.notice("Post-process failed (\(String(describing: llmError), privacy: .public)) — pasting raw.")
                processed = (try? await BasicPostProcessor().process(raw, language: language)) ?? raw
                completionWarningMessage = llmError.errorDescription
            } catch {
                Self.log.error("Post-process failed: \(error.localizedDescription, privacy: .public)")
                processed = (try? await BasicPostProcessor().process(raw, language: language)) ?? raw
            }
            if completionWarningMessage == nil, let notice = LLMRuntime.shared.takeNotice() {
                completionWarningMessage = notice
            }
            let postSec = CFAbsoluteTimeGetCurrent() - postStart

            let words = processed.split { $0.isWhitespace }.count
            let frontApplication = NSWorkspace.shared.frontmostApplication
            let frontApp = frontApplication?.localizedName
            let destinationContext = FocusedDestinationInspector.context(for: frontApplication)

            let signingHUDTask: Task<Void, Never>? = if Settings.shared.verifiedMessagesEnabled,
                                                        Settings.shared.showHUD {
                Task { [weak self] in
                    try? await Task.sleep(for: .milliseconds(350))
                    guard !Task.isCancelled else { return }
                    self?.hud.show(state: .signing)
                }
            } else {
                nil
            }
            let verifiedText = await verifiedMessages.textWithProof(for: VerifiedMessageDraft(
                origin: .voice,
                samples: samples,
                rawText: raw,
                finalText: processed,
                language: language,
                modelID: Settings.shared.modelID,
                modelName: ModelInfo.info(for: Settings.shared.modelID)?.displayName
                    ?? ModelInfo.deriveDisplayName(from: Settings.shared.modelID),
                personaName: profile?.name,
                providerName: llmActive ? provider.displayName : nil,
                destinationBundleIdentifier: frontApplication?.bundleIdentifier,
                destinationApplicationName: frontApp,
                destinationIsSecureField: destinationContext.isSecureField,
                destinationWebsiteHost: destinationContext.websiteHost,
                destinationIsBrowserAddressOrSearchField:
                    destinationContext.isBrowserAddressOrSearchField,
                containsManualEdits: false,
                captureStartedAt: captureStartedAt
            ))
            signingHUDTask?.cancel()
            if let warning = verifiedText.publicationWarning {
                completionWarningMessage = warning
            }
            let insertStart = CFAbsoluteTimeGetCurrent()
            let outcome = inserter.insert(verifiedText.insertionContent)
            releaseRecording()
            let insertSec = CFAbsoluteTimeGetCurrent() - insertStart
            let recentDestination: String
            switch outcome {
            case .insertedAutomatically:
                recentDestination = frontApp ?? "App"
            case .copiedToClipboard, .missingAccessibilityPermission:
                recentDestination = "Clipboard"
            }
            let totalSec = CFAbsoluteTimeGetCurrent() - pipelineStart
            let audioSec = Double(samples.count) / AudioRecorder.targetSampleRate
            ActivityStore.shared.record(
                text: processed,
                appName: recentDestination,
                appBundleIdentifier: outcome == .insertedAutomatically
                    ? frontApplication?.bundleIdentifier
                    : nil,
                duration: audioSec,
                modelID: Settings.shared.modelID,
                modelName: ModelInfo.info(for: Settings.shared.modelID)?.displayName
                    ?? ModelInfo.deriveDisplayName(from: Settings.shared.modelID),
                personaName: profile?.name,
                providerName: llmActive ? provider.displayName : nil,
                copiedToClipboard: outcome != .insertedAutomatically,
                proofId: verifiedText.proofId,
                proofCommitment: verifiedText.proofCommitment,
                provenanceEvents: verifiedText.provenanceEvents,
                sourceText: raw
            )
            // Single-line summary at `.notice` so it shows in Xcode console and
            // Console.app by default (no need to enable "Info messages").
            DictationTimingStore.shared.record(DictationTiming(
                date: Date(), audio: audioSec, transcribe: transcribeSec, write: llmActive ? postSec : 0,
                insert: insertSec, wait: totalSec, speechModel: Settings.shared.modelID,
                writingEngine: llmActive ? provider.displayName : nil
            ))
            Self.log.notice("⏱️ pipeline: total=\(totalSec, format: .fixed(precision: 2))s (transcribe=\(transcribeSec, format: .fixed(precision: 2))s · post=\(postSec, format: .fixed(precision: 2))s · insert=\(insertSec, format: .fixed(precision: 2))s) for \(audioSec, format: .fixed(precision: 2))s audio")

            switch outcome {
            case .insertedAutomatically:
                phase.send(.inserted)
                // If the LLM post-process bailed, the paste went through with
                // the raw transcript — surface a clear, single-line notice
                // instead of the normal "Inserted in <App>" state so the user
                // understands why the output wasn't rewritten. Same trick
                // used elsewhere in the codebase via `hud.flash`.
                if let msg = completionWarningMessage {
                    hud.show(state: .error(msg))
                } else if let limitNotice {
                    hud.flash(message: limitNotice)
                } else if let suppression = verifiedText.destinationSuppression,
                          shouldShowSuppressionNotice(
                            suppression,
                            destinationBundleIdentifier: frontApplication?.bundleIdentifier
                          ) {
                    hud.flash(message: suppression.notice)
                } else {
                    hud.show(state: .inserted(
                        words: words,
                        app: frontApp,
                        verified: verifiedText.isVerified
                    ))
                }
            case .copiedToClipboard:
                phase.send(.inserted)
                if let msg = completionWarningMessage ?? limitNotice {
                    // Not inserted: the error style makes sure the user notices.
                    hud.show(state: .error(msg))
                } else {
                    hud.show(state: .copiedToClipboard(verified: verifiedText.isVerified))
                }
            case .missingAccessibilityPermission:
                phase.send(.inserted)
                hud.show(state: .needsAccessibility)
            }
            hud.hideAfter(seconds: completionWarningMessage == nil && limitNotice == nil ? 1.9 : 2.6)
            phase.send(.idle)
        } catch {
            Self.log.error("Transcribe failed: \(error.localizedDescription, privacy: .public)")
            // Words of the first try are never brought back later: they belong to nothing.
            if firstTry != nil { releaseRecording() }
            phase.send(.error(error.localizedDescription))
            if let assistantTarget {
                onAssistantCaptureState?(assistantTarget, error.localizedDescription)
            } else if editorTarget != nil {
                showComposerVoiceError(error.localizedDescription)
            } else {
                hud.show(state: .error(error.localizedDescription))
                hud.hideAfter(seconds: 1.5)
            }
            phase.send(.idle)
        }
    }

    private func shouldShowSuppressionNotice(
        _ suppression: VerifiedMessageDestinationSuppression,
        destinationBundleIdentifier: String?
    ) -> Bool {
        let identifier: String
        if let destinationBundleIdentifier {
            identifier = destinationBundleIdentifier.lowercased()
        } else {
            identifier = switch suppression {
            case .secureField: "secure-field"
            case .browserAddressOrSearch: "browser-address-or-search"
            case .website(let host): "website:\(host.lowercased())"
            case .terminal(let applicationName), .exception(let applicationName):
                "application:\(applicationName.lowercased())"
            }
        }
        return Settings.shared.shouldShowVerifiedMessageSuppressionNotice(for: identifier)
    }

    private func completeComposerVoiceSegment(
        rawText: String,
        samples: [Float],
        language: String,
        captureStartedAt: Date,
        target: ClemiiEditorRecordingTarget
    ) async {
        let transcript = (try? await BasicPostProcessor().process(rawText, language: language))
            ?? rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        let duration = Double(samples.count) / AudioRecorder.targetSampleRate
        let modelID = Settings.shared.modelID
        let modelName = ModelInfo.info(for: modelID)?.displayName
            ?? ModelInfo.deriveDisplayName(from: modelID)
        let segment = ProofManifest.VoiceSegment(
            id: UUID().uuidString.lowercased(),
            capturedAt: Date.ISO8601FormatStyle(includingFractionalSeconds: true)
                .format(captureStartedAt),
            durationMs: Int(duration * 1_000),
            sampleRate: Int(AudioRecorder.targetSampleRate),
            audioSha256: ProofAudioHasher.hash(
                samples: samples,
                sampleRate: Int(AudioRecorder.targetSampleRate)
            ),
            transcript: transcript,
            modelId: modelID,
            modelDisplayName: modelName,
            language: language
        )

        if selectionEditor.insertVoiceSegment(segment, intoSession: target.sessionID) {
            ActivityStore.shared.recordComposerVoiceSegment(
                text: transcript,
                duration: duration,
                destinationName: target.applicationName,
                destinationBundleIdentifier: target.bundleIdentifier
            )
            phase.send(.inserted)
            selectionEditor.updateVoiceInputState(.idle)
        } else {
            _ = inserter.insert(
                TextInsertionContent(plainText: transcript),
                automatically: false
            )
            phase.send(.inserted)
            hud.flash(message: "Composer closed - transcript copied")
        }
        phase.send(.idle)
    }
}
