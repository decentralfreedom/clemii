import Foundation
import NaturalLanguage

/// The few words of a task or a decision that say what it is about: when, how much, or what. They
/// lead back to the moment they were said. Found without a model, so older notes have them too.
@MainActor enum KeyPhrase {
    /// macOS finds dates in many languages by itself, as Mail does; an amount of money it does not.
    private static let dates = try! NSDataDetector(types: NSTextCheckingResult.CheckingType.date.rawValue)
    private static let money = try! NSRegularExpression(pattern: #"[$€£]\s?\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*\s?(?:€|%|(?:euros?|dollars?|prozent|percent)\b)"#, options: .caseInsensitive)
    private static var known: [String: String] = [:]

    /// The words as they stand in the text, or nil if none stand out. People have a mark of their own.
    static func find(in text: String, people: [String]) -> String? {
        let key = text + "\n" + people.joined(separator: ",")
        if let found = known[key] { return found.isEmpty ? nil : found }
        if known.count > 2_000 { known = [:] }
        let found = look(text, Set(people.flatMap { $0.lowercased().split(separator: " ").map(String.init) }))
        known[key] = found ?? ""
        return found
    }

    private static func look(_ text: String, _ people: Set<String>) -> String? {
        let whole = NSRange(text.startIndex..., in: text)
        for pattern in [dates, money] {
            if let match = pattern.firstMatch(in: text, range: whole), let range = Range(match.range, in: text) { return String(text[range]) }
        }
        let tagger = NLTagger(tagSchemes: [.nameTypeOrLexicalClass])
        tagger.string = text
        if let language = NLLanguageRecognizer.dominantLanguage(for: text) { tagger.setLanguage(language, range: text.startIndex..<text.endIndex) }
        var names: [String] = [], nouns: [String] = []
        tagger.enumerateTags(in: text.startIndex..<text.endIndex, unit: .word, scheme: .nameTypeOrLexicalClass, options: [.omitWhitespace, .omitPunctuation, .joinNames]) { tag, range in
            let word = String(text[range])
            guard !people.contains(word.lowercased()), word.count > 2 else { return true }
            if tag == .placeName || tag == .organizationName { names.append(word) } else if tag == .noun, word.count > 3 { nouns.append(word) }
            return true
        }
        // The longest noun says most: "Umzugsfirma" rather than "Angebot".
        return names.first ?? nouns.max { $0.count < $1.count }
    }
}
