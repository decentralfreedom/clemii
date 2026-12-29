import AVFoundation
import ClemiiMeetings
import CoreML
import FluidAudio
import Foundation
import OSLog

/// One number for the words and one for the voices: megabytes, or how much is here from 0 to 1.
struct MeetingModels: Equatable, Sendable {
    var words: Double, voices: Double
    var total: Double { words + voices }
}

/// The two models that turn a recording into text: Parakeet for the words, Nemotron 3 for who
/// speaks. Its own copies, so dictation goes on while a meeting is being written.
actor MeetingScribe {
    /// Got who speaks right in 16 of 16 test meetings and leaves the graphics processor alone
    /// (benchmarks/speakers).
    private static let voices = Nemotron3Config.fast128

    private let ears = FluidAudioTranscriber()
    private var models: Nemotron3Models?

    /// The user's Parakeet model, or the one that is there, or the better one.
    private static func parakeet() async -> ParakeetModel {
        if let chosen = ParakeetModel(rawValue: await MainActor.run { Settings.shared.modelID }) { return chosen }
        return [.ultra, .redux].first { ModelManager.isParakeetComplete(at: ModelManager.fluidAudioCacheURL(for: $0)) } ?? .ultra
    }

    func isDownloaded() async -> Bool { await missing().total == 0 }

    /// How many megabytes still have to come from the internet, roughly.
    func missing() async -> MeetingModels {
        let model = await Self.parakeet(), hasWords = ModelManager.isParakeetComplete(at: ModelManager.fluidAudioCacheURL(for: model))
        let hasVoices = FileManager.default.fileExists(atPath: AIModelStorage.fluidAudioRoot.appending(path: Repo.nemotron3Diarization.folderName)
                .appending(path: Self.voices.hubSubdirectory).appending(path: Self.voices.modelFileName).appending(path: "coremldata.bin").path)
        return MeetingModels(words: hasWords ? 0 : model == .redux ? 210 : 600, voices: hasVoices ? 0 : 190)
    }

    /// Loads both models, from the internet the first time. `progress` says how much of each is here
    /// and is only called while something is downloaded.
    func prepare(progress: @escaping @MainActor @Sendable (MeetingModels) -> Void) async throws {
        let model = await Self.parakeet()
        let hasWords = ModelManager.isParakeetComplete(at: ModelManager.fluidAudioCacheURL(for: model))
        try await ears.prepare(modelID: model.rawValue) { if !hasWords { progress(MeetingModels(words: $0, voices: 0)) } }
        guard models == nil else { return }
        do {
            models = try await Nemotron3Models.loadFromHuggingFace(config: Self.voices, cacheDirectory: AIModelStorage.fluidAudioRoot, computeUnits: .cpuAndNeuralEngine) { update in
                let done = min(1, max(0, update.fractionCompleted))
                Task { @MainActor in progress(MeetingModels(words: 1, voices: done)) }
            }
        } catch {
            try Task.checkCancellation()
            // Text without names is better than none.
            AppDelegate.log.error("Voices unavailable: \(error.localizedDescription, privacy: .public)")
        }
    }

    func write(_ document: MeetingDocument, in folder: URL) async throws -> MeetingDocument {
        let ears = ears
        return try await MeetingWriter.write(document, in: folder, hear: { try await ears.timedWords(samples: $0) }, voices: { try await self.voices(in: $0) })
    }

    func unload() async {
        await ears.unload()
        models = nil
    }

    private func voices(in file: URL) throws -> [MeetingAssembly.Voice] {
        guard let models else { return [] }
        let diarizer = Nemotron3Diarizer(config: Self.voices, models: models)
        let sound = try AVAudioFile(forReading: file), size = AVAudioFrameCount(30 * 16_000)
        guard sound.processingFormat.sampleRate == 16_000, let buffer = AVAudioPCMBuffer(pcmFormat: sound.processingFormat, frameCapacity: size) else { throw CocoaError(.fileReadCorruptFile) }
        var chances: [Float] = []
        // In pieces: hours of sound never have to be in memory at once.
        while sound.framePosition < sound.length {
            try Task.checkCancellation()
            try sound.read(into: buffer, frameCount: size)
            guard buffer.frameLength > 0 else { break }
            diarizer.appendAudio(Array(UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength))))
            try autoreleasepool { for piece in try diarizer.processBufferedAudio() { chances += piece.probabilities } }
        }
        for piece in try diarizer.finishStream() { chances += piece.probabilities }
        return Nemotron3Diarizer.segments(probabilities: chances, frameCount: chances.count / 8).map {
            .init(start: Double($0.startSeconds), end: Double($0.endSeconds), person: "voice \($0.speakerIndex)")
        }
    }
}
