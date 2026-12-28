import Foundation
import NaturalLanguage

/// The few words of a task or a decision that say what it is about: when, how much, or what. They
/// lead back to the moment they were said. Found without a model, so older notes have them too.
@MainActor enum KeyPhrase {
    private static let days = "Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonnabend|Sonntag|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday"
    private static let months = "Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|January|February|March|May|June|July|October|December"
    private static let patterns: [NSRegularExpression] = {
        let before = #"(?:\b(?:[Bb]is|[Aa]m|[Aa]b|[Bb]y|[Oo]n|[Uu]ntil|[Bb]efore|[Nn]ext|[Nn]ächsten|[Kk]ommenden)\s+(?:zum\s+|the\s+|dem\s+|den\s+)?)?"#
        let number = #"(?:\d{1,2}(?:\.|st|nd|rd|th)?|\p{L}+(?:ten|th|st|nd|rd))"#
        return [
            before + "\\b\(number)\\s+(?:of\\s+)?(?:\(months))\\b", before + "\\b(?:\(months))\\s+\(number)(?!\\p{L})", before + #"\b\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})?"#,
            before + "\\b(?:\(days))\\b", #"\b(?:[Nn]ächste[rn]?|[Kk]ommende[rn]?|[Nn]ext|[Tt]his|[Dd]iese)\s+(?:Woche|Monat|week|month)\b"#,
            #"(?:\b(?:bis|by)\s+)?(?<!guten |Guten )\b(?:[Mm]orgen|[Üü]bermorgen|[Hh]eute|[Tt]omorrow|[Tt]oday|[Tt]onight)\b"#,
            #"[$€£]\s?\d[\d.,]*\d|[$€£]\s?\d|\d[\d.,]*\s?(?:€|%|Euros?\b|euros?\b|[Dd]ollars?\b|Prozent\b|percent\b)"#, #"\b\p{L}+\s+(?:Euros?|euros?|[Dd]ollars?|Prozent|percent)\b"#,
        ].map { try! NSRegularExpression(pattern: $0) }
    }()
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
        for pattern in patterns {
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
