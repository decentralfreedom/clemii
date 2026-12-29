import AVFoundation
@testable import ClemiiMeetings
import Testing

@Suite("A recording from somewhere else") struct SoundImportTests {
    /// Two seconds in stereo at 48 kHz, as most files are.
    private func file(_ level: Float) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "Team_Call \(UUID().uuidString.prefix(6)).wav"), format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 2)!
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 96_000)!
        buffer.frameLength = 96_000
        for channel in 0..<2 { for i in 0..<96_000 { buffer.floatChannelData![channel][i] = level * sin(Float(i) * 0.05) } }
        try AVAudioFile(forWriting: url, settings: format.settings).write(from: buffer)
        return url
    }

    @Test("It becomes one track that waits to be written, and the words belong to the call") func adds() async throws {
        let store = MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)), file = try file(0.4)
        let document = try await SoundImport.add(file, to: store)
        #expect(abs(document.seconds - 2) < 0.05 && document.title.hasPrefix("Team Call"))
        let (waiting, folder) = try #require(try await store.beginWriting(document.id))
        #expect(MeetingWriter.sound(in: folder).map(\.lastPathComponent) == [MeetingRecorder.call])
        #expect(try TrackReader(folder.appending(path: MeetingRecorder.call)).read(40_000).contains { $0 > 8_000 })
        let written = try await MeetingWriter.write(waiting, in: folder, hear: { _ in [.init(text: "Hallo", start: 0.1, end: 0.5)] }, voices: { _ in [.init(start: 0, end: 2, person: "voice 0")] })
        #expect(written.turns.map(\.text) == ["Hallo"] && written.people == ["1": "Speaker 1"])
        #expect(FileManager.default.fileExists(atPath: file.path))
    }

    @Test("Both ways in give the same sound; everything macOS plays is taken, a transcript is not") func ways() async throws {
        let file = try file(0.95), folder = FileManager.default.temporaryDirectory
        let one = folder.appending(path: UUID().uuidString), two = folder.appending(path: UUID().uuidString)
        #expect(try await abs(SoundImport.copy(file, to: one) - SoundImport.copyPlainly(file, to: two)) < 0.05)
        func loudness(_ url: URL) throws -> Double { try TrackReader(url).read(32_000).reduce(0) { $0 + Double($1) * Double($1) }.squareRoot() }
        #expect(try abs(loudness(one) / loudness(two) - 1) < 0.02)
        #expect(["m4a", "MP3", "ogg", "opus", "mp4", "mov", "wav", "flac"].allSatisfy { SoundImport.reads(URL(filePath: "/a.\($0)")) })
        #expect(!["vtt", "srt", "txt", "json", "docx", "zip", ""].contains { SoundImport.reads(URL(filePath: "/a.\($0)")) })
    }

    /// Each reader waits for its next piece. Waiting on the shared threads of Swift's tasks, as many
    /// readers as the Mac has cores would stand still for ever.
    @Test("More files at once than the Mac has cores") func many() async throws {
        let file = try file(0.4), folder = FileManager.default.temporaryDirectory
        let lengths = try await withThrowingTaskGroup(of: Double.self) { group in
            for _ in 0..<ProcessInfo.processInfo.activeProcessorCount + 2 { group.addTask { try await SoundImport.copy(file, to: folder.appending(path: UUID().uuidString)) } }
            return try await group.reduce(into: [Double]()) { $0.append($1) }
        }
        #expect(lengths.allSatisfy { abs($0 - 2) < 0.05 })
    }

    @Test("What has no sound says so and leaves nothing behind") func fails() async throws {
        let store = MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)), text = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).mp3")
        try Data("no sound".utf8).write(to: text)
        await #expect(throws: SoundImport.Failure.unreadable) { try await SoundImport.add(text, to: store) }
        let quiet = try file(0)
        await #expect(throws: SoundImport.Failure.silent) { try await SoundImport.add(quiet, to: store) }
        #expect(await store.list().isEmpty)
    }
}
