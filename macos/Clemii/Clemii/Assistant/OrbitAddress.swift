import Foundation

/// Many websites write what was searched for into the address of the result. Where that worked once, the same kind of
/// request goes straight to the result, and the person is spared the way there.
///
/// Kept is the address with blanks. Nothing is kept that could be a word of the person, a date, an account or a key of a session.
nonisolated enum OrbitAddress {
    /// Nil whenever a condition would silently be lost, or something in it is not understood.
    static func learn(from end: String?, in place: String, blanks: [Int: String], options: [String]) -> String? {
        guard !blanks.isEmpty, let end, var parts = URLComponents(string: end), parts.scheme?.lowercased() == "https", parts.host?.lowercased() == place,
              parts.user == nil, parts.password == nil, parts.port == nil, (parts.fragment ?? "").isEmpty,
              parts.path.rangeOfCharacter(from: .decimalDigits) == nil, !CoworkerCaution.asks(words(parts.path)) else { return nil }
        var found = Set<Int>(), kept: [URLQueryItem] = [], rest = options.map(folded)
        for item in items(of: parts) {
            let value = item.value ?? ""
            if let blank = blanks.first(where: { folded($0.value) == folded(value) }) {
                guard found.insert(blank.key).inserted else { return nil }
                kept.append(.init(name: item.name, value: "{\(blank.key)}"))
            } else if item.name.lowercased().hasPrefix("utm_") || value.isEmpty { continue }
            else {
                // A short plain word is a setting. Everything else may be a date, a place from last time or a key.
                guard value.count <= 16, value.range(of: "^[A-Za-z]?[a-z]*(?:[-_][a-z]+)*$", options: .regularExpression) != nil, item.name.count <= 24, !CoworkerCaution.asks(words(value)) else { return nil }
                rest.removeAll { $0 == folded(value) }
                kept.append(.init(name: item.name, value: value))
            }
        }
        guard found.count == blanks.count, rest.isEmpty else { return nil }
        parts.queryItems = kept
        return parts.string
    }

    /// The address with the new words in the blanks.
    static func fill(_ address: String, with values: [Int: String]) -> URL? {
        guard var parts = URLComponents(string: address) else { return nil }
        parts.queryItems = parts.queryItems?.map { item in
            guard let value = item.value, let blank = values.first(where: { value == "{\($0.key)}" }) else { return item }
            return .init(name: item.name, value: blank.value)
        }
        // "+" means a space here, and "C++" is not "C  ".
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return parts.url
    }

    /// The page really is about what was asked for.
    static func shows(_ values: [String], on page: CoworkerObservation) -> Bool {
        let text = folded(([page.window, page.visibleText, page.pageText ?? ""] + page.elements.flatMap { [$0.label, $0.value ?? ""] }).joined(separator: "\n"))
        return values.allSatisfy { text.contains(folded($0)) }
    }

    private static func items(of parts: URLComponents) -> [URLQueryItem] {
        var form = URLComponents()
        form.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        return form.queryItems ?? []
    }
    private static func words(_ text: String) -> String { text.components(separatedBy: CharacterSet.alphanumerics.inverted).joined(separator: " ") }
    private static func folded(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}
