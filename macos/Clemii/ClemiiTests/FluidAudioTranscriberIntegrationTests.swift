import AVFoundation
import Foundation
import Testing
@testable import Clemii

/// Real-model checks for the Parakeet path: download, compile, warm-up and
/// transcription of recorded speech, compared against the bundled Whisper model.
///
/// Opt-in because the first run downloads ~800 MB:
///   TEST_RUNNER_CLEMII_PARAKEET_E2E=1 xcodebuild test -project Clemii/Clemii.xcodeproj -scheme Clemii \
///     -only-testing:ClemiiTests/FluidAudioTranscriberIntegrationTests
///
/// The fixtures are synthetic `say` voices (en_US, en_GB, de_DE). They prove the
/// pipeline end to end and cover short clips; they are not the real-voice accuracy
/// benchmark from PRD-parakeet-fluidaudio section 9.2.
@Suite(
    "FluidAudio transcriber integration",
    .serialized,
    .enabled(if: ProcessInfo.processInfo.environment["CLEMII_PARAKEET_E2E"] == "1")
)
struct FluidAudioTranscriberIntegrationTests {
    struct Clip: Sendable, CustomTestStringConvertible {
        let file: String
        let language: String
        let reference: String
        var testDescription: String { file }
    }

    static let clips: [Clip] = [
        Clip(file: "en-yes", language: "en", reference: "Yes."),
        Clip(file: "en-short", language: "en", reference: "Send it now."),
        Clip(file: "en-sentence", language: "en", reference: "Please schedule the design review with Clara for Thursday at three thirty."),
        Clip(file: "en-long", language: "en", reference: "clemii is a dictation app for the Mac. You hold a shortcut, speak naturally, and the text appears wherever your cursor is. Everything runs on this computer, so your voice never leaves the device, and it keeps working when you are offline on a plane or in a train."),
        Clip(file: "de-short", language: "de", reference: "Ja, gerne."),
        Clip(file: "de-sentence", language: "de", reference: "Bitte schick mir die Unterlagen bis Freitag, damit wir das Angebot rechtzeitig fertigstellen können."),
    ]

    #if canImport(FluidAudio)
    @Test("Parakeet transcribes every clip", arguments: ParakeetModel.allCases)
    func parakeetTranscribes(model: ParakeetModel) async throws {
        let transcriber = FluidAudioTranscriber()
        let start = CFAbsoluteTimeGetCurrent()
        try await transcriber.prepare(modelID: model.id) { _ in }
        let prepareSeconds = CFAbsoluteTimeGetCurrent() - start
        #expect(ModelManager.isInCache(model.id))
        print("[parakeet] \(model.id) prepare \(String(format: "%.2f", prepareSeconds))s")

        for clip in Self.clips {
            let samples = try Self.samples(for: clip)
            let (text, seconds) = try await Self.timed {
                try await transcriber.transcribe(samples: samples, language: clip.language, fallbackCount: 0)
            }
            let wer = Self.wordErrorRate(reference: clip.reference, hypothesis: text ?? "")
            print("[parakeet] \(model.id) \(clip.file) \(String(format: "%.0f", seconds * 1000))ms WER \(String(format: "%.2f", wer)) \"\(text ?? "<nil>")\"")
            #expect(text != nil, "Empty transcript for \(clip.file)")
            #expect(wer <= 0.25, "WER \(wer) for \(clip.file): \(text ?? "<nil>")")
        }
        await transcriber.unload()
    }
    #endif

    #if canImport(FluidAudio)
    /// DR-003: a hands-free dictation may run 10 minutes. Whole-file recognition (the path
    /// when speech rounds miss) must handle it within the app's memory and time budget.
    /// Uses a model already on disk; never downloads.
    @Test("A ten-minute hands-free recording transcribes in one pass")
    func tenMinuteRecording() async throws {
        guard let model = ParakeetModel.allCases.first(where: { ModelManager.isInCache($0.id) }) else {
            print("[long] skipped: no Parakeet model on disk")
            return
        }
        let transcriber = FluidAudioTranscriber()
        try await transcriber.prepare(modelID: model.id) { _ in }
        let clip = try #require(Self.clips.first { $0.file == "en-long" })
        let once = try Self.samples(for: clip)
        let pause = [Float](repeating: 0, count: 8_000)
        var samples: [Float] = []
        let target = Int(AudioRecorder.handsFreeMaxDurationSeconds * AudioRecorder.targetSampleRate)
        while samples.count < target { samples += once + pause }
        samples = Array(samples.prefix(target))
        let before = Self.residentMegabytes()
        let (text, seconds) = try await Self.timed {
            try await transcriber.transcribe(samples: samples, language: "en", fallbackCount: 0)
        }
        let after = Self.residentMegabytes()
        let words = text?.split(separator: " ").count ?? 0
        print("[long] \(model.id) \(samples.count / 16_000)s audio in \(String(format: "%.1f", seconds))s, \(words) words, resident \(before) MB -> \(after) MB")
        #expect(words > 1_000, "Ten minutes of speech give a full transcript")
        #expect(seconds < 60, "Whole-file recognition of ten minutes stays under a minute")
        await transcriber.unload()
    }
    #endif

    static func residentMegabytes() -> Int {
        var info = mach_task_basic_info()
        var count = mach_msg_type_number_t(MemoryLayout<mach_task_basic_info>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? Int(info.resident_size / 1_048_576) : -1
    }

    #if canImport(WhisperKit)
    @Test("Bundled Whisper baseline on the same clips")
    func whisperBaseline() async throws {
        let whisper = WhisperKitTranscriber()
        try await whisper.prepare(modelID: "base") { _ in }
        for clip in Self.clips {
            let samples = try Self.samples(for: clip)
            let (text, seconds) = try await Self.timed {
                try await whisper.transcribe(samples: samples, language: clip.language, fallbackCount: 1)
            }
            let wer = Self.wordErrorRate(reference: clip.reference, hypothesis: text ?? "")
            #expect(text != nil, "\(clip.file) came back empty")
            print("[whisper] base \(clip.file) \(String(format: "%.0f", seconds * 1000))ms WER \(String(format: "%.2f", wer)) \"\(text ?? "<nil>")\"")
        }
        // A shortcut pressed by accident must not write anything.
        var random = SystemRandomNumberGenerator()
        for (seconds, loudness) in [(0.5, 0), (0.9, 0), (0.5, 0.001), (0.9, 0.001), (0.9, 0.005), (0.9, 0.05), (1.5, 0.001)] as [(Double, Float)] {
            let hiss = (0..<Int(seconds * 16_000)).map { _ in loudness == 0 ? 0 : Float.random(in: -loudness...loudness, using: &random) }
            let text = try await whisper.transcribe(samples: hiss, language: "en", fallbackCount: 1)
            #expect(text == nil, "\(seconds) s of silence at \(loudness)")
        }
        await whisper.unload()
    }
    #endif

    // MARK: - Helpers

    static func timed<T>(_ work: () async throws -> T) async rethrows -> (T, Double) {
        let start = CFAbsoluteTimeGetCurrent()
        let value = try await work()
        return (value, CFAbsoluteTimeGetCurrent() - start)
    }

    static func samples(for clip: Clip) throws -> [Float] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appendingPathComponent("Fixtures/Speech/\(clip.file).wav")
        let file = try AVAudioFile(forReading: url)
        let format = try #require(AVAudioFormat(
            commonFormat: .pcmFormatFloat32,
            sampleRate: 16_000,
            channels: 1,
            interleaved: false
        ))
        let buffer = try #require(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(file.length)))
        try file.read(into: buffer)
        return Array(UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength)))
    }

    /// Word-level edit distance over normalised words (lowercase, no punctuation).
    static func wordErrorRate(reference: String, hypothesis: String) -> Double {
        func words(_ text: String) -> [String] {
            text.lowercased()
                .components(separatedBy: CharacterSet.alphanumerics.inverted)
                .filter { !$0.isEmpty }
        }
        let ref = words(reference)
        let hyp = words(hypothesis)
        guard !ref.isEmpty else { return hyp.isEmpty ? 0 : 1 }
        var previous = Array(0...hyp.count)
        for (i, r) in ref.enumerated() {
            var current = [i + 1] + Array(repeating: 0, count: hyp.count)
            for (j, h) in hyp.enumerated() {
                current[j + 1] = min(previous[j + 1] + 1, current[j] + 1, previous[j] + (r == h ? 0 : 1))
            }
            previous = current
        }
        return Double(previous[hyp.count]) / Double(ref.count)
    }
}
