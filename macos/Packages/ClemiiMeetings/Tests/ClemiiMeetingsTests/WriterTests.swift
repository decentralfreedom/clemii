import Foundation
import Testing
@testable import ClemiiMeetings

@Suite struct WriterTests {
    private func word(_ text: String, _ start: Double, _ end: Double? = nil) -> MeetingDocument.Word { .init(text: text, start: start, end: end ?? start + 0.3) }

    private func folder(_ mic: [Int16], _ call: [Int16]) throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for (name, samples) in [(MeetingRecorder.microphone, mic), (MeetingRecorder.call, call)] {
            let file = try TrackFile(folder.appending(path: name)); try file.write(samples); file.close()
        }
        return folder
    }

    @Test func anAnswerEndsATurnButTalkingOverDoesNot() {
        let mine = [word("Shall", 0), word("we", 0.4), word("go", 0.8), word("Good", 5), word("then", 5.4)]
        let turns = MeetingWriter.turns(mine, [.init(start: 0, end: .infinity, person: "me")], between: [word("Yes", 2)])
        #expect(turns.map(\.text) == ["Shall we go", "Good then"])
        #expect(MeetingWriter.turns(mine, [.init(start: 0, end: .infinity, person: "me")], between: [word("mhm", 0.5)]).count == 1)
        #expect(turns.allSatisfy { $0.person == "me" })
    }

    /// Every sample is heard once and in order, whatever the length, and times fit the recording.
    @Test func hearsALongTrackInPieces() async throws {
        let samples: [Int16] = (0..<1_520_000).map { (number: Int) in Int16(200 + number / 16_000) }  // the second, as loudness
        let folder = try folder(samples, [])
        defer { try? FileManager.default.removeItem(at: folder) }
        let words = try await MeetingWriter.words(folder.appending(path: MeetingRecorder.microphone)) { piece in
            #expect(piece.count <= 29 * 16_000)
            return stride(from: 0, to: piece.count, by: 1_600).map { at in
                .init(text: "\(Int((piece[at] * 32768).rounded()) - 200)", start: Double(at) / 16_000, end: Double(at) / 16_000)
            }
        }
        #expect(words.allSatisfy { Double($0.text)! == $0.start.rounded(.down) })
        #expect(zip(words, words.dropFirst()).allSatisfy { $0.start <= $1.start })
        #expect(Set(words.map(\.text)).count == 95)
    }

    @Test func bringsBothSidesInOrder() async throws {
        let (mic, call) = EchoTests.sound(seconds: 6)
        let folder = try folder(mic, call)
        defer { try? FileManager.default.removeItem(at: folder) }
        #expect(MeetingWriter.sound(in: folder).map(\.lastPathComponent) == ["microphone.caf", "call.caf"])
        // The model "hears" the call from the start and the person's voice in second 4.
        let calls = Counter()
        let document = try await MeetingWriter.write(.init(title: "T", created: "2026-12-28T10:00:00Z", seconds: 6, blocks: []), in: folder) { _ in
            await calls.next() == 1 ? [.init(text: "Hello.", start: 0.1, end: 0.6)] : [.init(text: "Hi.", start: 4.2, end: 4.6)]
        }
        #expect(document.turns.map(\.text) == ["Hello.", "Hi."])
        #expect(document.turns.map { document.people[$0.person!] } == ["Others", "Me"])
        #expect(MeetingWriter.sound(in: folder).map(\.lastPathComponent) == ["microphone-cleaned.caf", "call.caf"])
    }

    private actor Counter { var count = 0; func next() -> Int { count += 1; return count } }

    @Test func aRecordingWithoutWordsHasNoPeople() async throws {
        let folder = try folder([Int16](repeating: 0, count: 32_000), [Int16](repeating: 0, count: 32_000))
        defer { try? FileManager.default.removeItem(at: folder) }
        let document = try await MeetingWriter.write(.init(title: "T", created: "", seconds: 2, blocks: []), in: folder) { _ in Issue.record("silence was heard"); return [] }
        #expect(document.blocks.isEmpty && document.people.isEmpty)
    }

    @Test func peopleInTheCallAreNumberedAsTheySpeak() async throws {
        let folder = try folder([Int16](repeating: 0, count: 160_000), (0..<160_000).map { Int16($0 % 3_000) })
        defer { try? FileManager.default.removeItem(at: folder) }
        let hear: MeetingWriter.Hear = { _ in [self.word("One.", 1), self.word("Two.", 4), self.word("Three.", 7)] }
        let empty = MeetingDocument(title: "T", created: "", seconds: 10, blocks: [])
        let document = try await MeetingWriter.write(empty, in: folder, hear: hear) { file in
            #expect(file.lastPathComponent == "call.caf")
            return [.init(start: 0, end: 3, person: "s5"), .init(start: 3, end: 6, person: "s0"), .init(start: 6, end: 9, person: "s5")]
        }
        #expect(document.turns.map { document.people[$0.person!] } == ["Speaker 1", "Speaker 2", "Speaker 1"])
        // No voices, still a text.
        let plain = try await MeetingWriter.write(empty, in: folder, hear: hear) { _ in throw CocoaError(.fileNoSuchFile) }
        #expect(plain.turns.map(\.text) == ["One.", "Two.", "Three."] && plain.people == ["others": "Others"])
    }

    @Test func aMeetingStaysUnwrittenUntilItsTextIsSaved() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MeetingStore(root: root)
        var document = MeetingDocument(title: "T", created: "2026-12-28T10:00:00Z", seconds: 1, blocks: [])
        let folder = try await store.save(document)
        #expect(await store.pending().isEmpty)
        try Data().write(to: folder.appending(path: MeetingStore.unwritten))
        #expect(await store.pending() == [document.id])
        for _ in 0..<3 { #expect(try await store.beginWriting(document.id) != nil) }
        #expect(await store.pending().isEmpty)  // not at every start for ever
        await store.pauseWriting(document.id)
        #expect(await store.pending() == [document.id])
        document.blocks = [.turn(.init(id: "a", person: nil, words: [word("Hi", 0)]))]
        try await store.finishWriting(document)
        #expect(await store.pending().isEmpty)
        #expect(try await store.open(document.id).turns.count == 1)
        // Thrown away while being written: it does not come back.
        try Data().write(to: folder.appending(path: MeetingStore.unwritten))
        try FileManager.default.removeItem(at: folder)
        try await store.finishWriting(document)
        #expect(await store.list().isEmpty)
    }
}
