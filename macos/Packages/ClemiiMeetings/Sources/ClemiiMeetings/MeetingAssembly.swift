/// Turns what the two models found, words with times and voices with times, into turns to read.
public enum MeetingAssembly {
    public struct Voice: Equatable, Sendable {
        public let start: Double, end: Double, person: String
        public init(start: Double, end: Double, person: String) { self.start = start; self.end = end; self.person = person }
    }

    /// A silence this long ends a sentence even without a full stop.
    static let pause = 0.8
    /// One person speaking on gets a new paragraph at a sentence end: after a longer silence, or
    /// when the paragraph has become long.
    static let breath = 1.2, long = 10.0

    /// `words` and `voices` are in the order of their start.
    public static func turns(_ words: [MeetingDocument.Word], voices: [Voice]) -> [MeetingDocument.Turn] {
        let people = smooth(speakers(words, voices), words)
        var out: [MeetingDocument.Turn] = [], from = 0
        for index in words.indices {
            let last = index + 1 == words.count
            if !last, people[index + 1] == people[index] {
                let silence = words[index + 1].start - words[index].end, length = words[index].end - words[from].start
                guard endsSentence(words[index]), silence > breath || length > long else { continue }
            }
            out.append(.init(id: MeetingDocument.newID(), person: people[index], words: Array(words[from...index])))
            from = index + 1
        }
        return out
    }

    /// Without headphones the microphone hears the call as well, and everything would be written
    /// twice. A word both tracks have at the same moment belongs to the call.
    ///
    /// The second net, behind echo cancellation of the sound: alone it cannot bring back what was
    /// said under the call, and misheard words of the call slip through. Alone it left 3 of 103
    /// words of a test call and cost up to 3 of 159 words said over it (one MacBook, 2026-12-27).
    public static func withoutCall(_ mine: [MeetingDocument.Word], call: [MeetingDocument.Word]) -> [MeetingDocument.Word] {
        var first = 0
        return mine.filter { word in
            while first < call.count, call[first].start < word.start - near { first += 1 }
            var index = first
            while index < call.count, call[index].start <= word.start + near {
                if bare(call[index]) == bare(word) { return false }
                index += 1
            }
            return true
        }
    }

    /// Longer than the way from the loudspeaker to the microphone and the doubt in the times.
    static let near = 0.4

    /// The word without case and punctuation; a sign alone stays itself.
    private static func bare(_ word: MeetingDocument.Word) -> String {
        let letters = word.text.lowercased().filter { $0.isLetter || $0.isNumber }
        return letters.isEmpty ? word.text : letters
    }

    /// Who speaks in the middle of each word, or the nearest voice. Where two speak at once it is
    /// the shorter piece: somebody cutting in, not the one going on underneath.
    static func speakers(_ words: [MeetingDocument.Word], _ voices: [Voice]) -> [String?] {
        // Pieces that ended long ago are skipped for good, so hours stay quick.
        var first = 0, latest: Voice?
        return words.map { word in
            let middle = (word.start + word.end) / 2
            while first < voices.count, voices[first].end < middle {
                if latest.map({ $0.end < voices[first].end }) ?? true { latest = voices[first] }
                first += 1
            }
            var best = latest.map { (far: middle - $0.end, length: $0.end - $0.start, person: $0.person) }
            var index = first
            while index < voices.count {
                let voice = voices[index], far = max(voice.start - middle, middle - voice.end, 0), length = voice.end - voice.start
                if best.map({ (far, length) < ($0.far, $0.length) }) ?? true { best = (far, length, voice.person) }
                if voice.start > middle { break }
                index += 1
            }
            return best?.person
        }
    }

    /// One or two words in the middle of somebody's sentence that went to another person go back.
    /// Measured on four AMI meetings: 585 torn-off pieces become 336 and wrong words stay at
    /// 2.3 to 2.4 percent. Stronger rules read nicer but put words into the wrong mouth.
    static func smooth(_ people: [String?], _ words: [MeetingDocument.Word]) -> [String?] {
        var out = people, from = 0
        for index in words.indices {
            guard index + 1 == words.count || endsSentence(words[index]) || words[index + 1].start - words[index].end > pause else { continue }
            var runs: [Range<Int>] = []
            for at in from...index {
                if let run = runs.last, people[run.lowerBound] == people[at] { runs[runs.count - 1] = run.lowerBound..<at + 1 } else { runs.append(at..<at + 1) }
            }
            for at in runs.indices.dropFirst().dropLast() where runs[at].count <= 2 && people[runs[at - 1].lowerBound] == people[runs[at + 1].lowerBound] {
                for word in runs[at] { out[word] = people[runs[at - 1].lowerBound] }
            }
            from = index + 1
        }
        return out
    }

    private static func endsSentence(_ word: MeetingDocument.Word) -> Bool { word.text.last.map { ".?!".contains($0) } ?? false }
}
