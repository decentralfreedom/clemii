import Foundation

/// What an expert would know before starting: the best place for this, and what has to be set there.
///
/// The same three questions in every field, travel, housing, health or crafts: what is missing, where would an expert
/// look, which settings there hold the conditions. Never the result: prices and times are found live, where the person
/// can see it. The question holds only the request and the name of the open window, never what stands in it.
nonisolated struct OrbitBriefing: Decodable, Equatable, Sendable {
    var here = false
    var place = "", address = ""
    var settings: [String] = [], facts: [String] = []

    static let instructions = """
    You prepare a task for an assistant that then works in the user's own browser and apps. You know every field the way an expert does. Answer:
    here: true when the open window already is a good place for this task.
    place, address: otherwise the ONE well-known website an expert would use, because its own search can hold the most of the user's conditions. Name and https address of its start page. Empty when unsure.
    settings: up to 5 settings or filters of that website that hold the user's conditions, each as "setting: value".
    facts: up to 3 facts that decide where or what to look for and that the user did not give. Only facts you are sure of.
    Never name a result, a price, a time or an availability: these are looked up live afterwards.
    """
    static let schema = #"{"type":"object","properties":{"here":{"type":"boolean"},"place":{"type":"string","maxLength":60},"address":{"type":"string","maxLength":120},"settings":{"type":"array","maxItems":5,"items":{"type":"string","maxLength":120}},"facts":{"type":"array","maxItems":3,"items":{"type":"string","maxLength":200}}},"required":["here","place","address","settings","facts"],"additionalProperties":false}"#

    static func question(_ request: String, window: CoworkerObservation, known: [String], now: Date, calendar: Calendar) -> String {
        let place = OrbitMemory.place(of: window) ?? "a private window"
        return "Open now: \(place)\nToday: \(now.formatted(Date.ISO8601FormatStyle(timeZone: calendar.timeZone).year().month().day()))\n"
            + (known.isEmpty ? "" : "Already known: \(known.joined(separator: " "))\n") + "Task: \(request)"
    }

    /// Something is compared, and it is not about what lies open. Everything else never waits for this.
    static func isWanted(for request: String, on page: CoworkerObservation, now: Date, calendar: Calendar) -> Bool {
        guard page.privacy == nil, CoworkerReader.direction(request) != nil || OrbitConditions.read(request, now: now, calendar: calendar).isSearch else { return false }
        let said = request.lowercased()
        if said.range(of: #"\b(?:here|this|these|hier|diese[rsnm]?|file|files|datei|dateien|folder|ordner)\b|https?:|\b[a-z0-9-]+\.(?:com|de|org|net|io|eu)\b"#, options: .regularExpression) != nil { return false }
        // The thing itself already stands in this window: "headphones" in a shop for headphones.
        let common: Set = ["cheapest", "fastest", "highest", "lowest", "under", "from", "with", "tomorrow", "find", "best", "rating", "after", "before", "what", "which", "where", "around", "radius", "europe", "somewhere", "something",
                           "günstigste", "günstigsten", "günstigster", "schnellste", "schnellster", "unter", "morgen", "mindestens", "suche", "finde", "welche", "welcher", "besten", "beste", "nach", "over", "least", "next", "week", "free"]
        let words = Set(said.components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count > 3 && !common.contains($0) && $0.rangeOfCharacter(from: .decimalDigits) == nil })
        let shown = (page.window + " " + page.visibleText + " " + page.elements.map(\.label).joined(separator: " ")).lowercased()
        // Places a person names stand on many pages. The first thing named is what it is about.
        let thing = said.components(separatedBy: CharacterSet.alphanumerics.inverted).first { words.contains($0) }
        return thing.map { !shown.contains($0.count > 5 ? String($0.prefix($0.count - 1)) : $0) } ?? false
    }

    /// Only what may be believed: a real address, and nothing that sounds like a result.
    static func read(_ raw: String, for request: String) -> OrbitBriefing? {
        guard var briefing = try? JSONDecoder().decode(OrbitBriefing.self, from: Data(raw.utf8)) else { return nil }
        let given = Set(CoworkerFacts.amounts(in: request))
        func isResult(_ text: String) -> Bool { !Set(CoworkerFacts.amounts(in: text)).subtracting(given).isEmpty }
        briefing.facts.removeAll { isResult($0) || $0.isEmpty }
        briefing.settings.removeAll { isResult($0) || $0.isEmpty }
        if let url = URL(string: briefing.address), url.scheme == "https", let host = url.host, host.contains("."), url.user == nil {
            // Only the start page. A made-up deep link leads nowhere.
            briefing.address = "https://\(host)/"
        } else { (briefing.place, briefing.address) = ("", "") }
        return briefing
    }
    /// For the model that then plans the steps.
    var known: [String] {
        var known = facts
        if !here, !address.isEmpty { known.append("Best place for this: \(place), \(address). Open it first, then work there.") }
        if !settings.isEmpty { known.append("Set there: \(settings.joined(separator: "; "))") }
        return known
    }
}

extension LLMRuntime {
    /// Nil when nobody could say. ChatGPT may look on the web, a model on the Mac goes by what it knows.
    func brief(_ question: String, for request: String, provider: LLMProvider) async throws -> OrbitBriefing? {
        do {
            if provider == .chatGPT {
                let instructions = OrbitBriefing.instructions + "\nSearch the web only when you are not sure.\nReply with exactly one JSON object that matches this schema, no other text:\n" + OrbitBriefing.schema
                func ask(web: Bool) async throws -> String { try await ChatGPTAccount.shared.write(instructions: instructions, input: [.init(role: "user", content: question)], searchesWeb: web) }
                var raw: String
                // Whether searching is allowed depends on the account and the model.
                do { raw = try await ask(web: true) } catch ChatGPTError.unsupported { raw = try await ask(web: false) }
                raw = ChatGPTResponses.jsonObject(in: raw) ?? ""
                return OrbitBriefing.read(raw, for: request)
            }
            guard let model = QwenModel(provider: provider) else { return nil }
            return OrbitBriefing.read(try await fillInForm(instructions: OrbitBriefing.instructions, text: question, schema: OrbitBriefing.schema, model: model), for: request)
        } catch {
            try Task.checkCancellation()
            return nil
        }
    }
}
