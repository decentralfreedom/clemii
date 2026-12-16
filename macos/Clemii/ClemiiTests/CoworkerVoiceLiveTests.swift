import FluidAudio
import Foundation
import Testing
@testable import Clemii

/// Opt-in: runs clemii's Kokoro voice from its permanent cache on this Mac.
@Suite("Coworker voice on this Mac", .serialized,
       .enabled(if: ProcessInfo.processInfo.environment["CLEMII_COWORKER_LIVE"] == "1"))
struct CoworkerVoiceLiveTests {
    /// These sentences come to 48 tokens, the Alignment graph's default shape, which trapped the
    /// whole app in BNNS on the Neural Engine route (FluidAudio #1172, fixed in 0.18.5).
    @Test("Sentences of 48 tokens synthesize", arguments: [
        "Your next meeting is the design review at four.",
        "Lunch with Sam moves to three, so plan ahead.",
    ])
    func fortyEightTokens(sentence: String) async throws {
        let result = try await synthesize(sentence)
        #expect(result.encoderTokens == 48)
        #expect(result.samples.count > 12_000)
    }

    /// Voice setup speaks this sentence. It came to 48 tokens and crashed setup every time until
    /// FluidAudio 0.18.6's English frontend made it 49, so it gets its own check.
    @Test("The warm-up sentence synthesizes")
    func warmUp() async throws {
        let result = try await synthesize(CoworkerVoice.warmUpSentence)
        #expect(result.samples.count > 12_000)
    }

    private func synthesize(_ sentence: String) async throws -> KokoroAneSynthesisResult {
        let manager = CoworkerVoice.makeManager()
        try await manager.initialize(preloadVoices: ["af_heart"])
        let result = try await manager.synthesizeDetailed(text: sentence, voice: "af_heart")
        await manager.cleanup()
        return result
    }
}
