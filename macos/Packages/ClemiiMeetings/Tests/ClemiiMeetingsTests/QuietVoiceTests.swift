import AVFoundation
import Testing
@testable import ClemiiMeetings

@Suite struct QuietVoiceTests {
    /// Words of a third of a second with pauses, over the noise of a room.
    private func speech(_ level: Float, _ seconds: Int, rate: Int = 48_000) -> [SIMD2<Float>] {
        var random = SystemRandomNumberGenerator()
        let loud = pow(10, level / 20) * Float(2).squareRoot(), noise = loud / 30
        return (0..<seconds * rate).map { index in
            let word = index / (rate / 3) % 2 == 0
            return SIMD2((word ? loud * sin(Float(index) * 0.03) : 0) + noise * Float.random(in: -1...1, using: &random), 0.25)
        }
    }
    private func level(_ frames: ArraySlice<SIMD2<Float>>) -> Float {
        10 * log10(frames.reduce(0) { $0 + $1.x * $1.x } / Float(frames.count))
    }

    /// The whole range that was measured on Macs comes out at a usual loudness.
    @Test(arguments: [Float(-54), -62, -72, -80]) func liftsAVoice(_ quiet: Float) {
        var frames = speech(quiet, 20), voice = QuietVoice()
        voice.lift(&frames, rate: 48_000)
        #expect(abs(level(frames[(18 * 48_000)..<(18 * 48_000 + 16_000)]) - QuietVoice.target) < 5)
        #expect(frames.allSatisfy { abs($0.x) <= QuietVoice.ceiling + 0.001 && $0.y == 0.25 })
    }

    @Test func aPauseAndAShoutAreSafe() {
        var voice = QuietVoice(), pause = [SIMD2<Float>](repeating: SIMD2(0.0001, 0), count: 48_000 * 20)
        voice.lift(&pause, rate: 48_000)
        #expect(voice.gain == QuietVoice.start)
        var shout = speech(-10, 2)
        voice.lift(&shout, rate: 48_000)
        #expect(shout.allSatisfy { abs($0.x) <= QuietVoice.ceiling + 0.001 })
    }

    /// The standard's own check: a tone of 997 Hz at full scale has -3.01 LUFS in one channel.
    @Test func measuresByTheStandardAndLevels() throws {
        func file(_ peak: Float) throws -> URL {
            let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).caf"), track = try TrackFile(file)
            let loudest: Float = pow(10, peak / 20) * 32_767, turn: Float = 2 * .pi * 997 / 16_000
            let tone: [Int16] = (0..<80_000).map { (number: Int) in Int16(sin(Float(number) * turn) * loudest) }
            try track.write(tone)
            track.close()
            return file
        }
        for (peak, gain) in [(Float(-50), Float(34.0)), (-20, 4), (-6, 0)] {
            let file = try file(peak)
            defer { try? FileManager.default.removeItem(at: file) }
            #expect(abs(try #require(PlayLevel.measure(file)).loudness - Double(peak - 3.01)) < 0.3)
            #expect(abs(20 * log10(PlayLevel.factor(file)) - gain) < 1.0)
        }
    }

    /// `CLEMII_LOUDNESS=<file>` prints what `ffmpeg -af ebur128` can be compared with.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_LOUDNESS"] != nil)) func compares() {
        for path in ProcessInfo.processInfo.environment["CLEMII_LOUDNESS"]!.split(separator: "|") {
            let file = URL(filePath: String(path))
            print("[loudness]", PlayLevel.measure(file).map { "\($0.loudness) LUFS, peak \($0.peak)" } ?? "silent", "played +\(20 * log10(PlayLevel.factor(file))) dB")
        }
    }
}
