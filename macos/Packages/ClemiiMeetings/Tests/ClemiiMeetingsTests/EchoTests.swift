import Foundation
import LocalVQE
import Testing
@testable import ClemiiMeetings

@Suite struct EchoTests {
    /// A made-up call in syllables, and a microphone that hears it 40 ms later through a small room
    /// plus a second voice from second 4 to 5. Whole numbers only, so every computer gets the same.
    static func sound(seconds: Int) -> (mic: [Int16], call: [Int16]) {
        var state: UInt32 = 1
        func noise() -> Int { state = state &* 1_664_525 &+ 1_013_904_223; return Int(state >> 18) - 8192 }
        let n = seconds * 16_000
        var call = [Int](repeating: 0, count: n), mic = call
        var low = 0
        for i in 0..<n { low = (low * 3 + noise()) / 4; call[i] = i / 3200 % 3 == 2 ? 0 : low }
        for i in 0..<n {
            func echo(_ d: Int) -> Int { i >= d ? call[i - d] : 0 }
            mic[i] = (echo(640) * 5 + echo(900) * 3 - echo(1500) * 2) / 10 + noise() / 1024
            if i / 16_000 == 4 { mic[i] += (i / 80 % 2 == 0 ? 2500 : -2500) }
        }
        return (mic.map { Int16($0) }, call.map { Int16($0) })
    }

    private func power(_ x: ArraySlice<Int16>) -> Double { 10 * log10(x.reduce(1) { $0 + Double($1) * Double($1) } / Double(x.count)) }

    /// `echo-reference.raw` is what the makers' own version (ggml) makes of the same sound. The two
    /// differ by the rounding of their Fourier transforms: against exact ones Apple's reach 47 dB
    /// here and the makers' 31. On real recordings both reach 30 to 87.
    @Test func answersLikeTheMakersVersion() throws {
        let (mic, call) = Self.sound(seconds: 6)
        let folder = URL(filePath: #filePath).deletingLastPathComponent()
        let model = folder.appending(path: "../../Sources/ClemiiMeetings/Resources/localvqe-v1.4-aec-200K-f32.gguf")
        let engine = try #require(localvqe_open(model.path(percentEncoded: false)))
        defer { localvqe_close(engine) }
        var out = [Float](repeating: 0, count: mic.count)
        localvqe_process(engine, mic.map { Float($0) / 32768 }, call.map { Float($0) / 32768 }, Int32(mic.count), &out)
        let data = try Data(contentsOf: folder.appending(path: "echo-reference.raw"))
        let expected = data.withUnsafeBytes { Array($0.bindMemory(to: Int16.self)) }
        try #require(expected.count == mic.count)
        let error = zip(out, expected).map { Double($0 * 32767) - Double($1) }
        let ratio = 10 * log10(expected.reduce(1) { $0 + Double($1) * Double($1) } / error.reduce(1) { $0 + $1 * $1 })
        #expect(ratio > 28, "only \(ratio) dB alike")
    }

    @Test func removesTheCallAndKeepsTheVoice() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let urls = ["m", "c", "o"].map { folder.appending(path: $0 + ".caf") }
        // 40 seconds are three pieces, with an uneven end.
        var (mic, call) = Self.sound(seconds: 40)
        mic.removeLast(77)
        for (url, samples) in zip(urls, [mic, call]) { let f = try TrackFile(url); try f.write(samples); f.close() }

        #expect(try EchoCleaner.clean(microphone: urls[0], call: urls[1], to: urls[2]))
        let out = try TrackReader(urls[2]).read(.max / 4)
        #expect(out.count == mic.count)
        #expect(power(mic[320_000...]) - power(out[320_000...]) > 15)
        // The voice stays, at its place to the sample.
        let voice = 64_000..<80_000
        func alike(_ shift: Int) -> Double { voice.reduce(0) { $0 + Double(out[$1 + shift]) * ($1 / 80 % 2 == 0 ? 1 : -1) } / Double(voice.count) }
        #expect(alike(0) > 1500)
        #expect((-300...300).max { alike($0) < alike($1) }.map(abs)! <= 2)
        #expect(try TrackReader(urls[0]).read(.max / 4) == mic)
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false)).count == 3)
    }

    private func cleaned(_ mic: [Int16], _ call: [Int16]) throws -> [Int16] {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let urls = ["m", "c", "o"].map { folder.appending(path: $0 + ".caf") }
        for (url, samples) in zip(urls, [mic, call]) { let f = try TrackFile(url); try f.write(samples); f.close() }
        #expect(try EchoCleaner.clean(microphone: urls[0], call: urls[1], to: urls[2]))
        return try TrackReader(urls[2]).read(.max / 4)
    }

    /// The first words reach the microphone almost a second late, everything after at once. Another
    /// recorder's cleaner settled on the first and left the call in for half an hour.
    @Test func recoversFromAWrongDelay() throws {
        let (mic, call) = Self.sound(seconds: 25)
        let greeting = Array(call[..<96_000])
        let out = try cleaned([Int16](repeating: 0, count: 15_000) + greeting.dropLast(15_000).map { $0 / 2 } + mic, greeting + call)
        #expect(power(mic[240_000...]) - power(out[(96_000 + 240_000)...]) > 15)
    }

    /// The person talks over the faint noise of a line where nobody speaks yet.
    @Test func doesNotLearnFromTheNoiseBeforeTheCall() throws {
        let (mic, call) = Self.sound(seconds: 5)
        var state: UInt32 = 7
        func noise(_ size: Int) -> Int16 { state = state &* 1_664_525 &+ 1_013_904_223; return Int16(Int(state >> 16) % size - size / 2) }
        let lead = 640_000
        let voice = (0..<lead).map { i in i / 4000 % 2 == 0 ? noise(8000) : 0 }, line = (0..<lead).map { _ in noise(5) }
        let out = try cleaned(voice + mic, line + call)
        // As clean as without that noise before it.
        let still = try cleaned(voice + mic, [Int16](repeating: 0, count: lead) + call)
        #expect(out == still)
        #expect(power(mic[16_000..<64_000]) - power(out[(lead + 16_000)..<(lead + 64_000)]) > 15)
    }

    @Test func leavesAMeetingWithoutCallAlone() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let urls = ["m", "c", "o"].map { folder.appending(path: $0 + ".caf") }
        // The call's track holds only the faint noise of an open line.
        for (url, samples) in zip(urls, [Self.sound(seconds: 5).mic, (0..<80_000).map { Int16($0 % 7) }]) { let f = try TrackFile(url); try f.write(samples); f.close() }
        #expect(try !EchoCleaner.clean(microphone: urls[0], call: urls[1], to: urls[2]))
        #expect(!FileManager.default.fileExists(atPath: urls[2].path(percentEncoded: false)))
    }
}
