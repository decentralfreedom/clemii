import Foundation

/// A meeting as a document people can change: turns whose words keep their times, and notes
/// between them. The website stores the same shape (`webapp/packages/transcript`), and both
/// versions must pass the cases in its `fixtures/cases.json`.
public struct MeetingDocument: Equatable, Sendable, Identifiable {
    /// The newest this clemii reads. A file only says 2 if it has `notes`, so a meeting without them
    /// stays as it was for the website and for older versions.
    public static let version = 2

    public var id: String
    public var title: String
    /// When it was recorded, as an ISO time.
    public var created: String
    public var seconds: Double
    /// Names by key. A key never changes, so a rename touches one place.
    public var people: [String: String]
    /// Voices a person said are one, so that it can be taken back.
    public var joined: [Joined] = []

    public struct Joined: Codable, Equatable, Sendable {
        /// Who it was before, what it was called, whom it belongs to now, and what it had said.
        public var person: String, name: String, into: String, turns: [String]
        /// The notes in which its name was replaced.
        public var notes: [String]? = nil
    }
    /// The transcript, with the marks and notes set in it.
    public var blocks: [Block]
    /// The page beside the transcript: the summary and what the person adds. Nothing if there never was one.
    public var notes: [Note]?

    public init(id: String = UUID().uuidString.lowercased(), title: String, created: String, seconds: Double, people: [String: String] = [:], blocks: [Block], notes: [Note]? = nil) {
        self.id = id
        self.title = title
        self.created = created
        self.seconds = seconds
        self.people = people
        self.blocks = blocks
        self.notes = notes
    }

    public struct Word: Codable, Equatable, Sendable {
        public var text: String
        public var start: Double
        public var end: Double

        public init(text: String, start: Double, end: Double) {
            self.text = text
            self.start = start
            self.end = end
        }
    }

    /// What somebody said without a break. `person` is unknown until voices are told apart.
    public struct Turn: Equatable, Sendable {
        public var id: String
        public var person: String?
        public var words: [Word]

        public init(id: String = MeetingDocument.newID(), person: String? = nil, words: [Word]) {
            self.id = id
            self.person = person
            self.words = words
        }

        public var text: String { words.map(\.text).joined(separator: " ") }
    }

    public struct Note: Equatable, Sendable {
        public enum Kind: Equatable, Sendable { case heading, text, bullet, todo(done: Bool), summary }
        public var id: String
        public var kind: Kind
        public var text: String
        /// The moment in the recording it comes from.
        public var start: Double?

        public init(id: String = MeetingDocument.newID(), kind: Kind, text: String, start: Double? = nil) {
            self.id = id
            self.kind = kind
            self.text = text
            self.start = start
        }
    }

    public enum Block: Equatable, Sendable { case turn(Turn), note(Note) }

    public static func newID() -> String { String(UUID().uuidString.prefix(8)).lowercased() }

    /// An imported transcript can be without times: then nothing says when, and nothing can be played.
    public var hasTimes: Bool { seconds > 0 }

    public var turns: [Turn] {
        blocks.compactMap { if case .turn(let turn) = $0 { turn } else { nil } }
    }
}

// MARK: - Reading and writing

public enum MeetingDocumentError: LocalizedError, Equatable {
    /// Refused, not half read: saving it again would lose what this version does not know.
    case newer
    public var errorDescription: String? { "This recording was saved by a newer clemii." }
}

extension MeetingDocument: Codable {
    private enum Key: String, CodingKey { case version, id, title, created, seconds, people, blocks, notes, joined }

    public init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: Key.self)
        guard (1...Self.version).contains(try values.decode(Int.self, forKey: .version)) else { throw MeetingDocumentError.newer }
        id = try values.decode(String.self, forKey: .id)
        title = try values.decode(String.self, forKey: .title)
        created = try values.decode(String.self, forKey: .created)
        seconds = try values.decode(Double.self, forKey: .seconds)
        people = try values.decode([String: String].self, forKey: .people)
        blocks = try values.decode([Block].self, forKey: .blocks)
        joined = try values.decodeIfPresent([Joined].self, forKey: .joined) ?? []
        notes = try values.decodeIfPresent([Block].self, forKey: .notes)?.map {
            guard case .note(let note) = $0 else { throw MeetingDocumentError.newer }
            return note
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var values = encoder.container(keyedBy: Key.self)
        try values.encode(notes == nil ? 1 : 2, forKey: .version)
        try values.encode(id, forKey: .id)
        try values.encode(title, forKey: .title)
        try values.encode(created, forKey: .created)
        try values.encode(seconds, forKey: .seconds)
        try values.encode(people, forKey: .people)
        try values.encode(blocks, forKey: .blocks)
        if !joined.isEmpty { try values.encode(joined, forKey: .joined) }
        try values.encodeIfPresent(notes?.map(Block.note), forKey: .notes)
    }
}

extension MeetingDocument.Block: Codable {
    private enum Key: String, CodingKey { case id, type, person, words, text, done, start }

    public init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: Key.self)
        let id = try values.decode(String.self, forKey: .id)
        func note(_ kind: MeetingDocument.Note.Kind) throws -> Self {
            .note(.init(id: id, kind: kind, text: try values.decode(String.self, forKey: .text), start: try values.decodeIfPresent(Double.self, forKey: .start)))
        }
        switch try values.decode(String.self, forKey: .type) {
        case "turn":
            self = .turn(.init(id: id, person: try values.decodeIfPresent(String.self, forKey: .person), words: try values.decode([MeetingDocument.Word].self, forKey: .words)))
        case "heading": self = try note(.heading)
        case "text": self = try note(.text)
        case "bullet": self = try note(.bullet)
        case "summary": self = try note(.summary)
        case "todo": self = try note(.todo(done: values.decode(Bool.self, forKey: .done)))
        default: throw MeetingDocumentError.newer
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var values = encoder.container(keyedBy: Key.self)
        switch self {
        case .turn(let turn):
            try values.encode(turn.id, forKey: .id)
            try values.encode("turn", forKey: .type)
            try values.encodeIfPresent(turn.person, forKey: .person)
            try values.encode(turn.words, forKey: .words)
        case .note(let note):
            try values.encode(note.id, forKey: .id)
            try values.encode(note.text, forKey: .text)
            try values.encodeIfPresent(note.start, forKey: .start)
            switch note.kind {
            case .heading: try values.encode("heading", forKey: .type)
            case .text: try values.encode("text", forKey: .type)
            case .bullet: try values.encode("bullet", forKey: .type)
            case .summary: try values.encode("summary", forKey: .type)
            case .todo(let done):
                try values.encode("todo", forKey: .type)
                try values.encode(done, forKey: .done)
            }
        }
    }
}

// MARK: - Changing

extension MeetingDocument {
    /// A turn gets a new time after this long, at the end of a sentence.
    private static let turnSeconds = 10.0

    private static func ended(_ word: Word) -> Bool {
        var text = Substring(word.text)
        if let last = text.last, "\"')]".contains(last) { text = text.dropLast() }
        return text.last.map { ".!?…".contains($0) } ?? false
    }

    /// Words as turns: a new one for a new person, after a pause, and every few sentences.
    public static func turns(of words: [Word], people: [String?]? = nil) -> [Turn] {
        var out: [Turn] = []
        for (index, word) in words.enumerated() {
            let person = people?[index]
            if let current = out.last, current.person == person {
                let before = words[index - 1]
                let new = ended(before) && (word.start - before.end > 1.2 || word.end - current.words[0].start > turnSeconds)
                if !new { out[out.count - 1].words.append(word); continue }
            }
            out.append(Turn(person: person, words: [word]))
        }
        return out
    }

    /// More was recorded: it goes to the end, and nothing that was changed before is touched.
    public func appending(_ words: [Word], seconds more: Double) -> Self {
        var next = self
        next.blocks += Self.turns(of: words.map { Word(text: $0.text, start: $0.start + seconds, end: $0.end + seconds) }).map(Block.turn)
        next.seconds += more
        return next
    }

    /// Gives every word its person; `who` answers for the words in order. A turn in which the
    /// person changes is split there. Corrections, notes and names given before stay.
    public func assigning(_ who: [String], names: [String: String]) -> Self {
        var next = self, at = 0
        next.blocks = blocks.flatMap { block -> [Block] in
            guard case .turn(let turn) = block else { return [block] }
            var parts: [Turn] = []
            for word in turn.words {
                let person = who[at]
                at += 1
                if parts.last?.person == person { parts[parts.count - 1].words.append(word) }
                else { parts.append(Turn(id: parts.isEmpty ? turn.id : Self.newID(), person: person, words: [word])) }
            }
            return parts.map(Block.turn)
        }
        next.people = names.merging(people.filter { names[$0.key] != nil }) { _, given in given }
        return next
    }

    /// Gives a person a name. A name somebody else has already makes the two one person.
    public func renaming(_ person: String, to name: String) -> Self {
        var next = self
        if let old = people[person] { next.notes = notes?.map { var note = $0; note.text = Self.replacing(old, with: name, in: note.text); return note } }
        guard let same = people.keys.sorted().first(where: { $0 != person && people[$0] == name }) else {
            next.people[person] = name
            return next
        }
        next.people[person] = nil
        next.blocks = blocks.map { block in
            guard case .turn(var turn) = block, turn.person == person else { return block }
            turn.person = same
            return .turn(turn)
        }
        return next
    }

    /// Where a name stands in a text as a word of its own: "Speaker 1" is not in "Speaker 12".
    static func places(of name: String, in text: String) -> [NSRange] {
        let string = text as NSString
        var out: [NSRange] = [], from = 0
        func isPart(_ index: Int) -> Bool {
            guard index >= 0, index < string.length, let scalar = Unicode.Scalar(string.character(at: index)) else { return false }
            return CharacterSet.alphanumerics.contains(scalar)
        }
        while !name.isEmpty, from < string.length {
            let found = string.range(of: name, options: .literal, range: NSRange(location: from, length: string.length - from))
            guard found.location != NSNotFound else { break }
            if !isPart(found.location - 1), !isPart(NSMaxRange(found)) { out.append(found) }
            from = NSMaxRange(found)
        }
        return out
    }
    static func replacing(_ old: String, with new: String, in text: String) -> String {
        let out = NSMutableString(string: text)
        for place in places(of: old, in: text).reversed() { out.replaceCharacters(in: place, with: new) }
        return out as String
    }

    /// People by number, for their colours: the person at this Mac first, then in the order they speak.
    public var order: [String: Int] {
        var seen: Set<String> = []
        let speaking = turns.compactMap(\.person).filter { seen.insert($0).inserted }
        let sorted = speaking.filter { $0 == MeetingWriter.me } + speaking.filter { $0 != MeetingWriter.me }
        return Dictionary(uniqueKeysWithValues: sorted.enumerated().map { ($1, $0) })
    }

    /// The words of a turn after its text was changed. Words that are still there keep their time;
    /// the ones between two of them share the time that was between them.
    public static func retime(_ before: [Word], text: String) -> [Word] {
        let next = text.split(whereSeparator: \.isWhitespace).map(String.init)
        guard let first = before.first?.start, let last = before.last?.end, !next.isEmpty else { return [] }
        // The same start and end is the usual case: one word was corrected.
        var head = 0, tail = 0
        while head < before.count, head < next.count, before[head].text == next[head] { head += 1 }
        while tail < before.count - head, tail < next.count - head, before[before.count - 1 - tail].text == next[next.count - 1 - tail] { tail += 1 }
        let old = Array(before[head..<(before.count - tail)]), fresh = Array(next[head..<(next.count - tail)])
        // The longest run of words both have, in order.
        let width = fresh.count + 1
        var table = [Int32](repeating: 0, count: (old.count + 1) * width)
        for row in stride(from: old.count - 1, through: 0, by: -1) {
            for column in stride(from: fresh.count - 1, through: 0, by: -1) {
                table[row * width + column] = old[row].text == fresh[column]
                    ? table[(row + 1) * width + column + 1] + 1
                    : max(table[(row + 1) * width + column], table[row * width + column + 1])
            }
        }
        var middle: [Word] = []
        /// Spreads new words over the time of the old ones they replace, longer words longer.
        func fill(_ texts: ArraySlice<String>, from: Double, to: Double, gone: ArraySlice<Word>) {
            guard !texts.isEmpty else { return }
            let start = gone.first?.start ?? from, end = max(start, gone.last?.end ?? to)
            let letters = Double(texts.reduce(0) { $0 + $1.utf16.count })
            var at = start
            for item in texts {
                let until = at + (end - start) * Double(item.utf16.count) / letters
                middle.append(Word(text: item, start: at, end: until))
                at = until
            }
        }
        var row = 0, column = 0, oldFrom = 0, freshFrom = 0
        func between() {
            let previous = middle.last?.end ?? (head > 0 ? before[head - 1].end : first)
            let following = row < old.count ? old[row].start : tail > 0 ? before[before.count - tail].start : last
            fill(fresh[freshFrom..<column], from: previous, to: following, gone: old[oldFrom..<row])
        }
        while row < old.count, column < fresh.count {
            if old[row].text == fresh[column] {
                between()
                middle.append(old[row])
                row += 1
                column += 1
                oldFrom = row
                freshFrom = column
            } else if table[(row + 1) * width + column] >= table[row * width + column + 1] { row += 1 }
            else { column += 1 }
        }
        row = old.count
        column = fresh.count
        between()
        return before[..<head] + middle + before[(before.count - tail)...]
    }
}
