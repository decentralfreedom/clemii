import Foundation

/// Finding a meeting by anything in it. Every word that was typed must be there, in any order and
/// inside longer words too; capitals and accents do not matter. The website finds the same way.
public enum MeetingSearch {
    static let loosely: NSString.CompareOptions = [.caseInsensitive, .diacriticInsensitive]

    public static func words(_ wanted: String) -> [String] {
        var seen: Set<String> = []
        return fold(wanted).split(whereSeparator: \.isWhitespace).map(String.init).filter { seen.insert($0).inserted }
    }
    static func fold(_ text: String) -> String { text.folding(options: loosely, locale: nil) }

    /// Where the words stand, as places in the text itself.
    static func places(_ words: [String], in text: NSString) -> [NSRange] {
        words.flatMap { word in
            var found: [NSRange] = [], from = 0
            while from < text.length {
                let place = text.range(of: word, options: loosely, range: NSRange(location: from, length: text.length - from))
                guard place.length > 0 else { break }
                found.append(place)
                from = NSMaxRange(place)
            }
            return found
        }.sorted { $0.location < $1.location }
    }

    public struct Found: Equatable, Sendable {
        /// The passage that has most of the words, unless they stand only in the title, the names or the date.
        public var block: String?
        /// What stands there, from the found word on.
        var before = "", hit = "", after = ""
    }

    /// The text of one meeting, ready to be searched.
    struct Index: Sendable {
        struct Part: Sendable { let block: String?, text: String, folded: String }
        let parts: [Part]

        init(_ document: MeetingDocument, after old: Index?) {
            let date = MeetingStore.date(document.created)
            let days = date.map { [MeetingListController.day($0), $0.formatted(.dateTime.weekday(.wide).day().month(.wide).year())] } ?? []
            let texts: [(String?, String)] = [(nil, ([document.title] + document.people.values + days).joined(separator: "\n"))]
                + ((document.notes ?? []).map(MeetingDocument.Block.note) + document.blocks).map {
                    switch $0 {
                    case .turn(let turn): (turn.id, turn.text)
                    case .note(let note): (note.id, note.text)
                    }
                }
            // What has not changed is not prepared again.
            let known = Dictionary((old?.parts ?? []).map { ($0.text, $0.folded) }) { first, _ in first }
            parts = texts.map { Part(block: $0.0, text: $0.1, folded: known[$0.1] ?? MeetingSearch.fold($0.1)) }
        }

        /// Nothing when a word is missing.
        func find(_ words: [String]) -> Found? {
            guard words.allSatisfy({ word in parts.contains { $0.folded.contains(word) } }) else { return nil }
            var best: Part?, most = 0
            for part in parts.dropFirst() {
                let count = words.count { part.folded.contains($0) }
                if count > most { (best, most) = (part, count) }
            }
            guard let best else { return Found() }
            // The longest word says most about the passage.
            let word = words.filter { best.folded.contains($0) }.max { $0.count < $1.count } ?? "", text = best.text as NSString
            let place = text.range(of: word, options: loosely)
            guard place.length > 0 else { return Found(block: best.block, after: String(best.text.prefix(80))) }
            // From the found word on; near the end of a passage from a few words before it.
            var start = place.location
            repeat {
                let gap = text.rangeOfCharacter(from: .whitespacesAndNewlines, options: .backwards, range: NSRange(location: 0, length: max(0, start - 1)))
                start = gap.length > 0 && start > 0 ? NSMaxRange(gap) : 0
            } while start > 0 && text.length - start < 32
            let rest = String(text.substring(from: NSMaxRange(place)).prefix(80))
            return Found(block: best.block, before: (start > 0 ? "…" : "") + text.substring(with: NSRange(location: start, length: place.location - start)),
                         hit: text.substring(with: place), after: rest.replacing(/\s+/, with: " "))
        }
    }
}
