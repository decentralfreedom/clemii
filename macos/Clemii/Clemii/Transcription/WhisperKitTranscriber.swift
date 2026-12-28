import Foundation
import OSLog

#if canImport(WhisperKit)
import WhisperKit

/// WhisperKit-backed implementation of `Transcriber`.
///
/// Two load paths:
/// 1. **Bundled model** — for any `modelID` in `ModelInfo.bundledIDs` we point WhisperKit's
///    `modelFolder` directly at the in-bundle copy (`Resources/BundledModels/<folder>/`),
///    so first-launch transcription works fully offline with zero downloads.
/// 2. **HuggingFace download** — for everything else WhisperKit's normal flow runs:
///    snapshot the variant from `argmaxinc/whisperkit-coreml` and cache it under
///    clemii's private Application Support model directory.
///
/// The whole class opts out of the project's MainActor default isolation: WhisperKit's
/// async API is intentionally non-isolated and we don't want every property access to
/// require a MainActor hop. Cross-thread access to the cached pipe is mediated by a
/// dedicated serial queue.
nonisolated
final class WhisperKitTranscriber: Transcriber, @unchecked Sendable {

    private static let log = Logger(subsystem: "com.decentralfreedom.clemii", category: "WhisperKit")

    private var pipe: WhisperKit?
    private var loadedID: String?
    private let queue = DispatchQueue(label: "com.decentralfreedom.hush.whisperkit.state")

    func prepare(modelID: String, progress: @Sendable @MainActor @escaping (Double) -> Void) async throws {
        let preparationStart = CFAbsoluteTimeGetCurrent()
        let alreadyLoaded = queue.sync { loadedID == modelID && pipe != nil }
        if alreadyLoaded {
            await MainActor.run { progress(1.0) }
            return
        }

        let bundledFolder = Self.bundledModelFolder(for: modelID)
        let cachedFolder = ModelManager.isInCache(modelID)
            ? ModelManager.cacheURL(for: modelID).path
            : nil
        if bundledFolder != nil {
            Self.log.info("Loading bundled model \(modelID, privacy: .public)")
        } else if cachedFolder != nil {
            Self.log.info("Loading cached model \(modelID, privacy: .public)")
        } else {
            Self.log.info("Loading remote model \(modelID, privacy: .public)")
        }
        await MainActor.run { progress(0.0) }

        // Pre-download path. For non-bundled models we run `WhisperKit.download` first so
        // we can pipe its `Progress` updates straight into the UI — `WhisperKit(config)`'s
        // own auto-download has no progress hook, which is why the UI was stuck at 0/50/90.
        let modelFolder: String
        if let bundled = bundledFolder {
            modelFolder = bundled
        } else if let cached = cachedFolder {
            // A complete cache has already passed ModelManager's three-CoreML-model
            // integrity check. Loading it directly avoids WhisperKit's remote filename
            // discovery and snapshot request on every app launch.
            modelFolder = cached
            await MainActor.run { progress(0.95) }
        } else {
            let folderURL = try await WhisperKit.download(
                variant: modelID,
                downloadBase: AIModelStorage.whisperHuggingFaceRoot,
                progressCallback: { p in
                    let frac = max(0, min(1, p.fractionCompleted))
                    // Reserve the top 5% for the WhisperKit initialisation step that
                    // follows; the heavy lifting (bytes from HuggingFace) is the 0–0.95.
                    Task { @MainActor in
                        progress(frac * 0.95)
                    }
                }
            )
            modelFolder = folderURL.path
            await MainActor.run { progress(0.95) }
        }

        // Now load the (locally-present) model. With `modelFolder` set and `download:
        // false`, WhisperKit reads .mlmodelc files straight off disk — no network.
        // WhisperKit documents `prewarm` as a lower-peak-memory trade-off that can
        // roughly double loading time when Core ML is already cached. Use it for a
        // newly downloaded remote model, but do not repeat it on cached or bundled
        // startup paths. The inference dry-run below still primes first dictation.
        let shouldPrewarm = bundledFolder == nil && cachedFolder == nil
        let config = Self.makeConfiguration(
            modelID: modelID,
            modelFolder: modelFolder,
            shouldPrewarm: shouldPrewarm
        )

        try Task.checkCancellation()
        let loadStart = CFAbsoluteTimeGetCurrent()
        let kit = try await WhisperKit(config)
        try Task.checkCancellation()
        queue.sync {
            self.pipe = kit
            self.loadedID = modelID
        }
        Self.log.info(
            "WhisperKit model load: \(CFAbsoluteTimeGetCurrent() - loadStart, format: .fixed(precision: 2))s for \(modelID, privacy: .public)"
        )

        // Dry-run a short silent buffer before declaring the model "ready".
        // CoreML lazily JIT-compiles parts of the inference graph on the first
        // real call; without warm-up the user's first hotkey press paid 2–5 s
        // of cold-start cost on top of the actual transcribe time. A 1 s
        // silence inference forces those compile/cache paths now, while the
        // onboarding/loading UI is still on screen.
        let warmStart = CFAbsoluteTimeGetCurrent()
        var warmOpts = DecodingOptions()
        warmOpts.task = .transcribe
        warmOpts.language = "en"
        warmOpts.detectLanguage = false
        warmOpts.skipSpecialTokens = true
        warmOpts.withoutTimestamps = true
        warmOpts.temperatureFallbackCount = 0
        warmOpts.sampleLength = 1
        let dummy = [Float](repeating: 0, count: 16_000)
        _ = try? await kit.transcribe(audioArray: dummy, decodeOptions: warmOpts)
        Self.log.info("WhisperKit warmup: \(CFAbsoluteTimeGetCurrent() - warmStart, format: .fixed(precision: 2))s")

        Self.log.info(
            "WhisperKit ready: \(CFAbsoluteTimeGetCurrent() - preparationStart, format: .fixed(precision: 2))s total for \(modelID, privacy: .public)"
        )
        await MainActor.run { progress(1.0) }
    }

    // No vocabulary prompt (PRD R13): on 25 real earnings-call clips, Whisper large-v3
    // turbo with the user's words as `promptTokens` returned empty text for most clips
    // (WER 19.7% to 88.4%), with a list or a sentence and with a full token budget.
    // WhisperKit users get the learned spellings and Live Write.
    /// A voice rises well above the quietest moment of its recording; silence and hiss do not.
    static func holdsVoice(_ samples: [Float]) -> Bool {
        let levels = stride(from: 0, to: samples.count - 319, by: 320).map { start in
            (samples[start..<start + 320].reduce(0) { $0 + $1 * $1 } / 320).squareRoot()
        }
        guard let loudest = levels.max(), let quietest = levels.min() else { return false }
        return loudest > 0.005 && loudest > 3 * quietest
    }

    func transcribe(samples: [Float], language: String, fallbackCount: Int) async throws -> String? {
        let kit = queue.sync { pipe }
        guard let kit else { throw TranscriberError.modelNotLoaded }
        if samples.isEmpty { throw TranscriberError.empty }

        var options = DecodingOptions()
        options.task = .transcribe
        if language != "auto" {
            options.language = language
            options.detectLanguage = false
        } else {
            options.detectLanguage = true
        }
        options.skipSpecialTokens = true
        options.withoutTimestamps = true
        // Speed knobs (handoff §perf):
        //   • `temperatureFallbackCount` — caller-supplied. 0 = no retries
        //     (fastest, no recovery from greedy-decoding loops like
        //     "1, 2, 3, 1, 2, 3, …" on noisy audio). Higher = more chances to
        //     recover; cost is paid ONLY when the first pass produces
        //     degenerate output (high compression ratio / low avg-logprob).
        //   • `sampleLength = 128` — hard cap on tokens generated per chunk.
        //     Whisper's default is 224. For typical dictation (≤30 s of
        //     speech, ~10–15 tokens/s) 128 leaves comfortable headroom while
        //     bounding worst-case loop time at ~3 s on bad audio.
        //   • `chunkingStrategy = .vad` — for utterances longer than the 30 s
        //     Whisper window, voice-activity-based chunking skips silence
        //     between phrases instead of decoding it. No-op for short ones.
        options.temperatureFallbackCount = max(0, fallbackCount)
        options.sampleLength = 128
        options.chunkingStrategy = .vad
        // WhisperKit skips the last second of a recording against invented words. Of a quick "Yes"
        // nothing would be left, so there the sound itself has to show that somebody spoke.
        if samples.count <= 16_000 {
            guard Self.holdsVoice(samples) else { return nil }
            options.windowClipTime = 0
        }

        let t0 = CFAbsoluteTimeGetCurrent()
        let results = try await kit.transcribe(audioArray: samples, decodeOptions: options)
        let elapsed = CFAbsoluteTimeGetCurrent() - t0
        let audioSec = Double(samples.count) / 16_000.0
        let rtf = audioSec > 0 ? elapsed / audioSec : 0
        Self.log.info("kit.transcribe: \(elapsed, format: .fixed(precision: 2))s for \(audioSec, format: .fixed(precision: 2))s audio (RTF=\(rtf, format: .fixed(precision: 2)))")

        // What Whisper writes for a pause.
        let text = results.map { $0.text }.joined(separator: " ")
            .replacingOccurrences(of: "[BLANK_AUDIO]", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    func unload() async {
        queue.sync {
            pipe = nil
            loadedID = nil
        }
    }

    /// Resolves the absolute path of a bundled model folder, or `nil` if the requested
    /// variant isn't shipped inside the .app.
    static func bundledModelFolder(for modelID: String) -> String? {
        guard ModelInfo.bundledIDs.contains(modelID),
              let resources = Bundle.main.resourceURL else { return nil }
        let folder = resources
            .appendingPathComponent("BundledModels")
            .appendingPathComponent("openai_whisper-\(modelID)")
        let requiredFiles = [
            "config.json",
            "tokenizer.json",
            "tokenizer_config.json",
            "AudioEncoder.mlmodelc/coremldata.bin",
            "TextDecoder.mlmodelc/coremldata.bin",
            "MelSpectrogram.mlmodelc/coremldata.bin",
        ]
        return requiredFiles.allSatisfy {
            FileManager.default.fileExists(atPath: folder.appendingPathComponent($0).path)
        } ? folder.path : nil
    }

    /// Keeps every WhisperKit filesystem entry point inside clemii application data.
    /// `tokenizerFolder` is intentionally explicit because Argmax otherwise defaults
    /// its tokenizer Hub client to `~/Documents/huggingface` even when `modelFolder`
    /// points somewhere else.
    static func makeConfiguration(
        modelID: String,
        modelFolder: String,
        shouldPrewarm: Bool = false
    ) -> WhisperKitConfig {
        WhisperKitConfig(
            model: modelID,
            downloadBase: AIModelStorage.whisperHuggingFaceRoot,
            modelFolder: modelFolder,
            tokenizerFolder: AIModelStorage.whisperHuggingFaceRoot,
            verbose: false,
            logLevel: .error,
            prewarm: shouldPrewarm,
            load: true,
            download: false
        )
    }
}
#endif
