import Foundation
import Testing
@testable import ClemiiMeetings

@Suite("From words and voices to turns")
struct AssemblyTests {
    private func words(_ text: String, from start: Double = 0) -> [MeetingDocument.Word] {
        text.split(separator: " ").enumerated().map { .init(text: String($1), start: start + Double($0) * 0.5, end: start + Double($0) * 0.5 + 0.4) }
    }
    private func said(_ turns: [MeetingDocument.Turn]) -> [String] { turns.map { "\($0.person ?? "?"): \($0.words.map(\.text).joined(separator: " "))" } }

    @Test("A piece torn out of a sentence goes back to who said the sentence")
    func torn() {
        let voices: [MeetingAssembly.Voice] = [.init(start: 0, end: 0.45, person: "b"), .init(start: 0.5, end: 1.45, person: "a"), .init(start: 1.5, end: 4, person: "b")]
        #expect(said(MeetingAssembly.turns(words("So we've got both of these clipped on."), voices: voices)) == ["b: So we've got both of these clipped on."])
    }

    @Test("A short answer of its own stays with the person who gave it")
    func answer() {
        let voices: [MeetingAssembly.Voice] = [.init(start: 0, end: 0.95, person: "a"), .init(start: 1, end: 1.45, person: "b"), .init(start: 1.5, end: 3, person: "a")]
        #expect(said(MeetingAssembly.turns(words("Ready now? Yes. Then we start."), voices: voices)) == ["a: Ready now?", "b: Yes.", "a: Then we start."])
    }

    @Test("Somebody cutting in is heard over the one going on underneath")
    func overlap() {
        let voices: [MeetingAssembly.Voice] = [.init(start: 0, end: 60, person: "a"), .init(start: 0.9, end: 2.5, person: "b")]
        #expect(MeetingAssembly.speakers(words("one two three four five six"), voices) == ["a", "a", "b", "b", "b", "a"])
    }

    @Test("What the microphone hears of the call is written once; one's own words stay")
    func echo() {
        let call = words("Shall we go live on Friday?")
        // The same a moment later and heard a little differently, then an answer of one's own.
        let mine = words("shall we go live on friday", from: 0.05) + words("Friday is fine.", from: 6)
        #expect(MeetingAssembly.withoutCall(mine, call: call).map(\.text) == ["Friday", "is", "fine."])
        #expect(MeetingAssembly.withoutCall(mine, call: []) == mine)
        #expect(MeetingAssembly.withoutCall([], call: call).isEmpty)
    }

    @Test("Without voices everything is one unnamed person; without words there is nothing")
    func empty() {
        #expect(said(MeetingAssembly.turns(words("Just me."), voices: [])) == ["?: Just me."])
        #expect(MeetingAssembly.turns([], voices: [.init(start: 0, end: 1, person: "a")]).isEmpty)
    }

    @Test("Finding the voice agrees with looking at every voice, and no word is lost", arguments: 0..<30)
    func same(seed: Int) {
        var state = UInt64(seed + 1)
        func random(_ range: ClosedRange<Double>) -> Double {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return range.lowerBound + Double(state >> 33) / Double(UInt64(1) << 31) * (range.upperBound - range.lowerBound)
        }
        var at = 0.0
        let words = (0..<200).map { number -> MeetingDocument.Word in
            at += random(0.05...1.5)
            return .init(text: number % 9 == 0 ? "end." : "w\(number)", start: at, end: at + random(0.1...0.6))
        }
        let voices = (0..<60).map { _ -> MeetingAssembly.Voice in
            let start = random(0...at)
            return .init(start: start, end: start + random(0.2...20), person: ["a", "b", "c"][Int(random(0...2.99))])
        }.sorted { $0.start < $1.start }
        let slow = words.map { word -> Double in
            let middle = (word.start + word.end) / 2
            return voices.map { max($0.start - middle, middle - $0.end, 0) }.min()!
        }
        // The nearest distance must be the same; which of two equally near voices wins may differ.
        for (index, person) in MeetingAssembly.speakers(words, voices).enumerated() {
            let middle = (words[index].start + words[index].end) / 2
            let far = voices.filter { $0.person == person }.map { max($0.start - middle, middle - $0.end, 0) }.min()!
            #expect(abs(far - slow[index]) < 1e-9)
        }
        #expect(MeetingAssembly.turns(words, voices: voices).flatMap(\.words) == words)
    }
}
