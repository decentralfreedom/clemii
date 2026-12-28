import Foundation

/// From the two tracks of a finished recording to its text: takes the call out of the microphone,
/// lets the speech model hear both sides, and puts them in order.
public enum MeetingWriter {
    /// The words in a piece of sound (16 kHz, at most 30 seconds), timed from its start.
    public typealias Hear = @Sendable ([Float]) async throws -> [MeetingDocument.Word]

    /// Who speaks when in a sound file. Without an answer everybody in the call is one.
    public typealias Voices = @Sendable (URL) async throws -> [MeetingAssembly.Voice]

    static let cleaned = "microphone-cleaned.caf"
    static let me = "me", others = "others"

    /// Gives back `document` with what was said in place of its blocks.
    public static func write(_ document: MeetingDocument, in folder: URL, hear: Hear, voices: Voices = { _ in [] }) async throws -> MeetingDocument {
        let microphone = folder.appending(path: MeetingRecorder.microphone), call = folder.appending(path: MeetingRecorder.call)
        let clean = folder.appending(path: cleaned)
        // Added from a file, there is only one track.
        let hasMicrophone = FileManager.default.fileExists(atPath: microphone.path(percentEncoded: false))
        let mayHoldCall = try hasMicrophone && EchoCleaner.clean(microphone: microphone, call: call, to: clean)

        let theirs = try await words(call, hear)
        var mine = hasMicrophone ? try await words(mayHoldCall ? clean : microphone, hear) : []
        if mayHoldCall {
            mine = OwnVoice.words(mine, callWords: theirs, microphone: try power(microphone), cleaned: try power(clean), call: try power(call))
        }
        var people: [MeetingAssembly.Voice] = []
        // The words matter more than the names: without the voices there is still a text.
        if !theirs.isEmpty { do { people = try await voices(call) } catch { try Task.checkCancellation() } }

        var document = document, names = [me: "Me", others: "Others"], numbers: [String: String] = [:]
        let turns = (Self.turns(mine, [.init(start: 0, end: .infinity, person: me)], between: theirs)
            + Self.turns(theirs, people.isEmpty ? [.init(start: 0, end: .infinity, person: others)] : people, between: mine))
            .sorted { $0.words[0].start < $1.words[0].start }
            .map { turn -> MeetingDocument.Turn in
                var turn = turn
                // Counted in the order they first speak, so no number is missing on the page.
                if let person = turn.person, names[person] == nil {
                    let number = numbers[person] ?? "\(numbers.count + 1)"
                    (numbers[person], turn.person) = (number, number)
                }
                return turn
            }
        document.blocks = MeetingMarks.place(MeetingMarks.read(folder), in: turns)
        for number in numbers.values { names[number] = "Speaker \(number)" }
        let speaking = Set(document.turns.compactMap(\.person))
        document.people = names.filter { speaking.contains($0.key) }
        return document
    }

    /// The sound to listen to again: the person without the echo, and the call.
    public static func sound(in folder: URL) -> [URL] {
        let clean = folder.appending(path: cleaned)
        let mine = FileManager.default.fileExists(atPath: clean.path(percentEncoded: false)) ? clean : folder.appending(path: MeetingRecorder.microphone)
        return [mine, folder.appending(path: MeetingRecorder.call)].filter { FileManager.default.fileExists(atPath: $0.path(percentEncoded: false)) }
    }

    /// One side's words as paragraphs. An answer from the other side ends one as well.
    static func turns(_ words: [MeetingDocument.Word], _ voices: [MeetingAssembly.Voice], between others: [MeetingDocument.Word]) -> [MeetingDocument.Turn] {
        var stretches: [[MeetingDocument.Word]] = [], next = 0
        for word in words {
            guard let last = stretches.last?.last else { stretches.append([word]); continue }
            while next < others.count, others[next].start < last.end { next += 1 }
            let answered = next < others.count && others[next].start < word.start && word.start - last.end > MeetingAssembly.pause
            if answered { stretches.append([word]) } else { stretches[stretches.count - 1].append(word) }
        }
        return stretches.flatMap { MeetingAssembly.turns($0, voices: voices) }
    }

    /// Hears a track in pieces of up to 29 seconds, each cut at its quietest moment near the end.
    static func words(_ url: URL, _ hear: Hear) async throws -> [MeetingDocument.Word] {
        let track = try TrackReader(url), longest = 29 * 16_000, step = 320
        var rest: [Int16] = [], from = 0, out: [MeetingDocument.Word] = []
        while true {
            try Task.checkCancellation()
            rest += try track.read(longest - rest.count)
            guard !rest.isEmpty else { return out }
            var size = rest.count
            if size == longest {
                let last = longest / step
                size = step * (last - 400..<last).min { loudness(rest, $0, step) < loudness(rest, $1, step) }!
            }
            let piece = rest.prefix(size), start = Double(from) / TrackFile.rate
            // Complete silence need not be heard, which is most of a track where one side listens.
            if piece.contains(where: { abs(Int($0)) > 33 }) {
                out += try await hear(piece.map { Float($0) / 32768 }).map { .init(text: $0.text, start: $0.start + start, end: $0.end + start) }
            }
            rest.removeFirst(size)
            from += size
        }
    }

    private static func loudness(_ samples: [Int16], _ at: Int, _ step: Int) -> Int {
        samples[at * step..<(at + 1) * step].reduce(0) { $0 + Int($1) * Int($1) }
    }

    private static func power(_ url: URL) throws -> [Double] {
        let track = try TrackReader(url)
        var out: [Double] = []
        while true {
            let piece = try track.read(160_000)
            guard !piece.isEmpty else { return out }
            out += OwnVoice.power(piece)
        }
    }
}
