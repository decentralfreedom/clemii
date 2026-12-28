import Foundation
import Testing
@testable import ClemiiMeetings

@Suite("Whose words the microphone heard")
struct OwnVoiceTests {
    private struct Case: Decodable {
        let name: String, words: [MeetingDocument.Word], callWords: [MeetingDocument.Word], keep: [Int]
        let microphone: [Double], cleaned: [Double], call: [Double]
    }

    /// The method was measured with a Python program; the app must decide exactly the same. The
    /// cases here are invented. CLEMII_OWN_VOICE_CASES names a file with the measured ones.
    @Test("Decides as the measured version does")
    func sameAsMeasured() throws {
        let file = ProcessInfo.processInfo.environment["CLEMII_OWN_VOICE_CASES"].map { URL(filePath: $0) }
            ?? URL(filePath: #filePath).deletingLastPathComponent().appending(path: "own-voice.json")
        let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: file))
        #expect(!cases.isEmpty)
        for item in cases {
            let kept = OwnVoice.words(item.words, callWords: item.callWords, microphone: item.microphone, cleaned: item.cleaned, call: item.call)
            #expect(kept == item.keep.map { item.words[$0] }, "\(item.name)")
        }
        print("OWN VOICE \(cases.count) cases, \(cases.reduce(0) { $0 + $1.words.count }) words, \(cases.reduce(0) { $0 + $1.keep.count }) kept")
    }

    private func words(_ text: String, from start: Double) -> [MeetingDocument.Word] {
        text.split(separator: " ").enumerated().map { .init(text: String($1), start: start + Double($0) * 0.4, end: start + Double($0) * 0.4 + 0.3) }
    }

    @Test("Remains of the call go, a real yes over the same yes stays")
    func sameWord() {
        let steps = 1000
        // Until second 5 the canceller removes 30 dB; after that the person speaks, and it removes nothing.
        let microphone = [Double](repeating: 1e6, count: steps), call = microphone
        let cleaned = (0..<steps).map { $0 < 500 ? 1e3 : 1e6 }
        let mine = words("we go live on friday", from: 1) + words("Yes I will do that", from: 6)
        let theirs = words("We go live on Friday.", from: 1) + words("Yes.", from: 6)
        #expect(OwnVoice.words(mine, callWords: theirs, microphone: microphone, cleaned: cleaned, call: call).map(\.text) == ["Yes", "I", "will", "do", "that"])
    }

    @Test("With headphones every word stays")
    func headphones() {
        let voice = (0..<1000).map { 1e6 + Double($0 % 37) * 1e4 }
        let mine = words("one two three four five six", from: 1)
        #expect(OwnVoice.words(mine, callWords: words("other things said meanwhile", from: 1), microphone: voice, cleaned: voice, call: [Double](repeating: 1e6, count: 1000)) == mine)
        #expect(OwnVoice.words([], callWords: mine, microphone: voice, cleaned: voice, call: voice).isEmpty)
        // Words with times after the end of the sound are not thrown away unheard.
        #expect(OwnVoice.words(mine, callWords: [], microphone: [], cleaned: [], call: []) == mine)
    }
}
