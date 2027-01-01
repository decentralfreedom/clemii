import ApplicationServices
import Foundation

/// The way that worked last time, for the same kind of request in the same place.
///
/// Kept are the names of fields and buttons, and the request with blanks where the person's words went into a field.
/// Never kept: what was typed, what was found, anything private, and every way with a question in it. Taken again, each
/// step is still looked up by name, judged by `CoworkerCaution` and checked. Once one is not there, the way is forgotten.
nonisolated struct OrbitMemory: Codable, Equatable, Identifiable {
    struct Step: Codable, Equatable {
        let action: CoworkerReply.Action, label: String
        /// The number of the blank, or the option of a menu.
        var blank: Int?, option: String?
    }
    /// One finished step of a run, before anything is kept.
    struct Taken: Equatable, Sendable { let action: CoworkerReply.Action, role: String, label: String, content: String
        /// Read back as done. Otherwise the page only moved.
        var isVerified = true
    }

    let place: String, words: String, steps: [Step]
    var used: Date
    /// Where the result is, with the same blanks. Only where the website writes all of it into the address.
    var address: String?
    var id: String { place + "\n" + words }

    // MARK: Learning

    static func place(of page: CoworkerObservation) -> String? {
        guard page.privacy == nil else { return nil }
        if let address = page.pageURL { return URL(string: address)?.host?.lowercased() }
        return page.application.isEmpty ? nil : page.application
    }
    /// Nil whenever something in it would be a guess next time.
    static func learn(_ request: String, _ taken: [Taken], in place: String, now: Date = Date()) -> OrbitMemory? {
        var words = plain(request), steps: [Step?] = Array(repeating: nil, count: taken.count)
        guard !taken.isEmpty, taken.count <= 12, !words.contains("{") else { return nil }
        let roles = [kAXTextFieldRole, kAXComboBoxRole, kAXPopUpButtonRole, kAXCheckBoxRole, kAXRadioButtonRole, kAXButtonRole]
        // The longest first: "Ben Holm" before "Ben".
        for index in taken.indices.sorted(by: { taken[$0].content.count > taken[$1].content.count }) {
            let step = taken[index]
            guard roles.contains(step.role), !step.label.isEmpty, step.label.rangeOfCharacter(from: .decimalDigits) == nil,
                  !CoworkerCaution.asks(step.label), !CoworkerCaution.isPrivateField(step.label) else { return nil }
            if step.action == .press { steps[index] = .init(action: .press, label: step.label); continue }
            guard step.action == .fill else { return nil }
            let value = plain(step.content), pattern = "(?<![\\p{L}\\p{N}{])\(NSRegularExpression.escapedPattern(for: value))(?![\\p{L}\\p{N}}])"
            if let range = words.range(of: pattern, options: .regularExpression), words[range.upperBound...].range(of: pattern, options: .regularExpression) == nil {
                words.replaceSubrange(range, with: "{\(index)}")
                steps[index] = .init(action: .fill, label: step.label, blank: index)
            } else if step.role == kAXPopUpButtonRole { steps[index] = .init(action: .fill, label: step.label, option: step.content) }
            else { return nil }
        }
        // A number that went nowhere was a condition nobody set.
        guard words.replacingOccurrences(of: #"\{\d+\}"#, with: "", options: .regularExpression).rangeOfCharacter(from: .decimalDigits) == nil else { return nil }
        // Two things asked and one done is half a way: "City Bremen and two guests".
        let parts = words.components(separatedBy: ",").flatMap { $0.replacingOccurrences(of: #"\b(?:and|then|und|dann)\b"#, with: "\n", options: .regularExpression).components(separatedBy: "\n") }
            .filter { $0.contains(where: \.isLetter) || $0.contains("{") }
        guard parts.count <= steps.count else { return nil }
        // "Search for Ada" and only "Search" pressed: the page moved, and what was said went nowhere. Without the person's words in
        // it, a way counts when its end was verified and is what was asked for.
        if !steps.contains(where: { $0?.blank != nil || $0?.option != nil }) {
            func parts(_ text: String) -> Set<String> { Set(plain(text).components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count > 2 }) }
            guard let last = taken.last, last.isVerified, !parts(last.label).isDisjoint(with: parts(words)) else { return nil }
        }
        return .init(place: place, words: words, steps: steps.compactMap { $0 }, used: now)
    }

    /// The same way, and the place it led to. A button that is a wish of its own, "Only free shipping", has to be walked.
    func leading(to end: String?, _ taken: [Taken]) -> OrbitMemory {
        let blanks = Dictionary(uniqueKeysWithValues: steps.indices.compactMap { index in steps[index].blank.map { ($0, taken[index].content) } })
        let isOnlySearching = zip(steps, taken).allSatisfy { step, done in
            step.action == .fill || (done.role == kAXButtonRole && step.label.range(of: #"^(?:search|go|find|submit|suchen?|suche starten|finden|los)$"#, options: [.regularExpression, .caseInsensitive]) != nil)
        }
        var way = self
        way.address = isOnlySearching ? OrbitAddress.learn(from: end, in: place, blanks: blanks, options: steps.compactMap(\.option)) : nil
        return way
    }

    // MARK: Taking it again

    /// The steps with the new words in the blanks, or nil when this is another kind of request.
    func steps(for request: String) -> [CoworkerReply.Next]? {
        values(in: request).map { values in steps.map { .init(action: $0.action, label: $0.label, content: $0.blank.flatMap { values[$0] } ?? $0.option ?? "") } }
    }
    func destination(for request: String) -> (url: URL, words: [String])? {
        guard let address, let values = values(in: request), let url = OrbitAddress.fill(address, with: values) else { return nil }
        return (url, Array(values.values))
    }
    private func values(in request: String) -> [Int: String]? {
        let said = plain(request), blanks = steps.compactMap(\.blank)
        var pattern = NSRegularExpression.escapedPattern(for: words)
        for blank in blanks { pattern = pattern.replacingOccurrences(of: "\\{\(blank)\\}", with: "(?<b\(blank)>.{1,80}?)") }
        guard let regex = try? NSRegularExpression(pattern: "^\(pattern)$"), let match = regex.firstMatch(in: said, range: NSRange(said.startIndex..., in: said)) else { return nil }
        var values: [Int: String] = [:]
        for blank in blanks {
            // "cats and open the first" is not something to search for.
            guard let range = Range(match.range(withName: "b\(blank)"), in: said), said[range].range(of: #"[{},;]|\b(?:and|then|und|dann|not|nicht|under|unter|before|vor)\b"#, options: .regularExpression) == nil else { return nil }
            values[blank] = Self.original(String(said[range]), in: request)
        }
        return values
    }
    private static func original(_ value: String, in request: String) -> String {
        request.range(of: value, options: [.caseInsensitive]).map { String(request[$0]) } ?? value
    }
    private func plain(_ text: String) -> String { Self.plain(text) }
    private static func plain(_ text: String) -> String {
        text.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: " .!?"))
    }

    /// As the person reads it in Orbit's settings.
    var title: String { let text = words.replacingOccurrences(of: #"\{\d+\}"#, with: "\u{2026}", options: .regularExpression); return text.prefix(1).uppercased() + text.dropFirst() }
}

/// On this Mac only, at most a hundred, the least used go first.
@MainActor
final class OrbitMemories {
    static let shared: OrbitMemories = {
        #if DEBUG
        // Trying things out never teaches the real one.
        return OrbitMemories(UserDefaults(suiteName: "com.decentralfreedom.clemii.development") ?? .standard)
        #else
        return OrbitMemories()
        #endif
    }()
    private let defaults: UserDefaults, key = "assistant.learnedWays"
    init(_ defaults: UserDefaults = .standard) { self.defaults = defaults }

    private(set) var all: [OrbitMemory] {
        get { defaults.data(forKey: key).flatMap { try? JSONDecoder().decode([OrbitMemory].self, from: $0) } ?? [] }
        set { defaults.set(newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue), forKey: key) }
    }
    func keep(_ memory: OrbitMemory) { all = Array(([memory] + all.filter { $0.id != memory.id }).prefix(100)) }
    func forget(_ id: String) { all.removeAll { $0.id == id } }
    func forgetAll() { all = [] }
    func forgetAddress(_ id: String) { all = all.map { var way = $0; if way.id == id { way.address = nil }; return way } }
    func recall(_ request: String, in place: String) -> (id: String, steps: [CoworkerReply.Next], destination: (url: URL, words: [String])?)? {
        for memory in all where memory.place == place { if let steps = memory.steps(for: request) { return (memory.id, steps, memory.destination(for: request)) } }
        return nil
    }
}
