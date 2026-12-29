import AppKit

/// What the assistant shortcut does: nothing but a notice while the Assistant is off,
/// its setup while something is missing, otherwise it starts.
enum AssistantEntry: Equatable {
    case off, setup, start

    nonisolated static func decide(enabled: Bool, ready: Bool) -> AssistantEntry {
        guard enabled else { return .off }
        return ready ? .start : .setup
    }
}

/// Setup reflects independent components. Missing screen access never blocks
/// dictation, and changing the assistant model never changes the persona engine.
struct AssistantSetupSnapshot: Equatable {
    let intelligence: Bool
    let transcription: Bool
    let voice: Bool
    let microphone: Bool
    let accessibility: Bool
    let screen: Bool

    var ready: Bool { remaining == 0 }
    var remaining: Int { [intelligence, transcription, voice, microphone, accessibility, screen].filter { !$0 }.count }

    /// Whether ⌃ Fn can start the assistant now, or must open its setup instead.
    @MainActor static var modelsInstalled: Bool {
        let provider = CoworkerModelSettings.provider
        return modelsInstalled(
            provider: provider,
            intelligenceReady: provider == .chatGPT
                ? CoworkerModelSettings.isReady(.chatGPT)
                : LLMRuntime.QwenModel(provider: provider).map { LLMRuntime.cachedQwenSnapshotURL(for: $0) != nil } ?? false,
            speechAvailable: ModelManager.isAvailable(Settings.shared.modelID),
            voiceEnabled: CoworkerVoiceChoice.speaks,
            voiceAvailable: CoworkerVoice.hasCachedAssets
        )
    }

    /// With a model on the Mac, its files must be there. With ChatGPT the writing happens in
    /// the user's account, so the plan must be connected with a model chosen. Either way the
    /// Mac still recognises the user's speech, and speaks replies when that is on.
    nonisolated static func modelsInstalled(provider: LLMProvider, intelligenceReady: Bool, speechAvailable: Bool,
                                            voiceEnabled: Bool, voiceAvailable: Bool) -> Bool {
        intelligenceReady && speechAvailable && (!voiceEnabled || voiceAvailable)
    }
}

/// Where Live Write stands, in one line, for clemii AI.
@MainActor
struct LiveWriteStatus {
    let isOn: Bool
    let text: String
    enum Tone { case ready, neutral, attention }
    let tone: Tone
    let action: String?
    let progress: Double?

    /// The best engine that can write right now. Qwen 3.5 4B first: it wrote best in
    /// clemii's live persona benchmark (33/36 against Apple Intelligence's 28/36).
    static func bestReadyEngine() -> LLMProvider? {
        LLMRuntime.shared.refreshAppleAvailability()
        return [LLMProvider.qwen35_4b, .appleIntelligence, .qwen35_2b].first { LLMRuntime.shared.isReady(provider: $0) }
    }

    /// Turns Live Write on or off from any page. On picks the best engine that is ready;
    /// returns false when there is none yet, so the caller can show the engines.
    @discardableResult
    static func setEnabled(_ on: Bool) -> Bool {
        let settings = Settings.shared
        settings.liveWriteEnabled = on
        guard on else { return true }
        if settings.llmProvider != .off, LLMRuntime.shared.isReady(provider: settings.llmProvider) { return true }
        guard let provider = bestReadyEngine() else { return false }
        settings.llmProvider = provider
        return true
    }

    /// Starts downloading Qwen 3.5 4B and selects it, or, at a ChatGPT plan limit, opens
    /// Manage usage. False when there is nothing to do here.
    @discardableResult
    static func downloadRecommendedEngine() -> Bool {
        if Settings.shared.llmProvider == .chatGPT, ChatGPTAccount.shared.isLimitPaused {
            NSWorkspace.shared.open(ChatGPTAccount.manageUsageURL)
            return true
        }
        guard let model = LLMRuntime.QwenModel(provider: .qwen35_4b),
              case .notDownloaded = LLMRuntime.shared.qwenState(for: model) else { return false }
        Settings.shared.llmProvider = .qwen35_4b
        LLMRuntime.shared.startDownloadQwen(model)
        return true
    }

    static func current() -> LiveWriteStatus {
        let settings = Settings.shared
        let runtime = LLMRuntime.shared
        let on = settings.liveWriteEnabled
        for provider in [LLMProvider.qwen35_4b, .qwen35_2b] {
            guard let model = LLMRuntime.QwenModel(provider: provider),
                  case .downloading(let download) = runtime.qwenState(for: model) else { continue }
            let text = download.phase == .preparing
                ? "Preparing \(provider.displayName) for this Mac"
                : "Downloading \(provider.displayName)"
            return LiveWriteStatus(isOn: on, text: text, tone: .neutral, action: nil, progress: download.fraction ?? 0)
        }
        guard on else {
            return LiveWriteStatus(isOn: false, text: "Off. Your words go in as you say them.", tone: .neutral, action: nil, progress: nil)
        }
        let provider = settings.llmProvider
        if provider == .chatGPT {
            let account = ChatGPTAccount.shared
            if account.isLimitPaused {
                let fallback = bestReadyEngine().map { "Writing on \($0.displayName) for now." } ?? "Your words go in as you say them for now."
                return LiveWriteStatus(isOn: true, text: "ChatGPT plan limit reached. \(fallback)", tone: .attention, action: "Manage usage", progress: nil)
            }
            if account.isUsable {
                let persona = settings.dictationPersonaEnabled ? " with \(settings.activeProfile.name)" : ""
                return LiveWriteStatus(isOn: true, text: "Ready on \(account.modelName(settings.chatGPTModel))\(persona). Using ChatGPT plan.", tone: .ready, action: nil, progress: nil)
            }
            return LiveWriteStatus(isOn: true, text: "ChatGPT is not connected. Connect it, or choose a model on this Mac.", tone: .attention, action: nil, progress: nil)
        }
        if provider != .off, runtime.isReady(provider: provider) {
            let persona = settings.dictationPersonaEnabled ? " with \(settings.activeProfile.name)" : ""
            return LiveWriteStatus(isOn: true, text: "Ready on \(provider.displayName)\(persona)", tone: .ready, action: nil, progress: nil)
        }
        let size = LLMProvider.qwen35_4b.approxDownloadSize.map { " (\($0))" } ?? ""
        return LiveWriteStatus(
            isOn: true,
            text: "Needs a model to write with. Dictation works as usual until then.",
            tone: .attention,
            action: "Download Qwen 3.5 4B\(size)",
            progress: nil
        )
    }
}
