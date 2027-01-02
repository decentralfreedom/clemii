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
    here: true only when the open website is the best place for ALL conditions of this task, not just one that would do.
    place, address: otherwise the ONE well-known website an expert would use, because its own search can hold the most of the user's conditions. Name and https address of its start page. Empty when unsure.
    When something is left open, such as the place or the day, prefer the site and the view that shows many options at once: a map, "explore", "anywhere", a radius, a price calendar.
    Name at most four values for one setting. With more, name the one wider value that covers them, such as a region, a radius or "Anywhere".
    settings: first the page or view to open there by its exact name, when it is not the start page, then up to 5 settings or filters of that website that hold the user's conditions, each as "setting: value".
    facts: up to 3 facts that decide where or what to look for and that the user did not give. Only facts you are sure of.
    Never name a result, a price, a time or an availability: these are looked up live afterwards.
    """
    static let schema = #"{"type":"object","properties":{"here":{"type":"boolean"},"place":{"type":"string"},"address":{"type":"string"},"settings":{"type":"array","items":{"type":"string"}},"facts":{"type":"array","items":{"type":"string"}}},"required":["here","place","address","settings","facts"],"additionalProperties":false}"#

    static let searching = "You know how to search the web. For the task, give the words that find the best website or service to do it on, not the result itself: 3 to 7 words, in the language of the task. Leave out names of persons, addresses, and the user's own numbers."
    static let searchingSchema = #"{"type":"object","properties":{"words":{"type":"string"}},"required":["words"],"additionalProperties":false}"#
    /// What to search for first, when nobody could name a place for sure.
    var words = ""
    static func search(_ raw: String) -> OrbitBriefing? {
        struct Answer: Decodable { let words: String }
        guard let answer = try? JSONDecoder().decode(Answer.self, from: Data(raw.utf8)) else { return nil }
        let words = answer.words.split(whereSeparator: \.isWhitespace).prefix(8).joined(separator: " ")
        guard words.count > 5, !words.contains("{") else { return nil }
        return .init(words: words)
    }
    private enum CodingKeys: String, CodingKey { case here, place, address, settings, facts }

    static func question(_ request: String, window: CoworkerObservation, known: [String], now: Date, calendar: Calendar) -> String {
        let place = OrbitMemory.place(of: window) ?? "a private window"
        return "Open now: \(place)\nToday: \(now.formatted(Date.ISO8601FormatStyle(timeZone: calendar.timeZone).year().month().day()))\n"
            + (known.isEmpty ? "" : "Already known: \(known.joined(separator: " "))\n") + "Task: \(request)"
    }

    /// Something is compared, and it is not about what lies open. Everything else never waits for this.
    static func isWanted(for request: String, on page: CoworkerObservation, now: Date, calendar: Calendar) -> Bool {
        guard page.privacy == nil, CoworkerReader.direction(request) != nil || OrbitConditions.read(request, now: now, calendar: calendar).isSearch else { return false }
        let said = request.lowercased()
        if said.range(of: #"\b(?:here|this|these|hier|diese[rsnm]?|which one|of them|davon|von denen|file|files|datei|dateien|folder|ordner)\b|https?:|\b[a-z0-9-]+\.(?:com|de|org|net|io|eu)\b"#, options: .regularExpression) != nil { return false }
        // The thing itself already stands in this window: "headphones" in a shop for headphones.
        let common: Set = ["cheapest", "fastest", "highest", "lowest", "under", "from", "with", "tomorrow", "find", "best", "rating", "after", "before", "what", "which", "where", "around", "radius", "europe", "somewhere", "something",
                           "günstigste", "günstigsten", "günstigster", "schnellste", "schnellster", "unter", "morgen", "mindestens", "suche", "finde", "welche", "welcher", "besten", "beste", "nach", "over", "least", "next", "week", "free", "does", "have", "that", "cost", "costs", "kostet", "gibt", "there"]
        let words = Set(said.components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count > 3 && !common.contains($0) && $0.rangeOfCharacter(from: .decimalDigits) == nil })
        let shown = (page.window + " " + page.visibleText + " " + page.elements.map(\.label).joined(separator: " ")).lowercased()
        // Places a person names stand on many pages. The first thing named is what it is about.
        let thing = said.components(separatedBy: CharacterSet.alphanumerics.inverted).first { words.contains($0) }
        return thing.map { !shown.contains($0.count > 5 ? String($0.prefix($0.count - 1)) : $0) } ?? false
    }

    /// The person already said where: "look at Kiwi". Then nobody has to find out where to look.
    static func namesPlace(_ request: String) -> Bool {
        let words = request.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }
        let said = Set(words + zip(words, words.dropFirst()).map { $0 + $1 })
        return !said.isDisjoint(with: ["googleflights", "googleflight", "skyscanner", "kiwi"])
            || CoworkerInstantCommand.knownHosts.contains { host in host.split(separator: ".").dropLast().last.map { $0.count > 3 && said.contains(String($0)) } ?? false }
    }

    /// Only what may be believed: a real address, and nothing that sounds like a result.
    static func read(_ raw: String, for request: String) -> OrbitBriefing? {
        guard var briefing = try? JSONDecoder().decode(OrbitBriefing.self, from: Data(raw.utf8)) else { return nil }
        let given = Set(CoworkerFacts.amounts(in: request))
        func isResult(_ text: String) -> Bool { !Set(CoworkerFacts.amounts(in: text)).subtracting(given).isEmpty }
        briefing.facts = Array(briefing.facts.filter { !isResult($0) && !$0.isEmpty && $0.count <= 200 }.prefix(3))
        briefing.settings = Array(briefing.settings.filter { !isResult($0) && !$0.isEmpty && $0.count <= 120 }.prefix(5))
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
        if !words.isEmpty { known.append("Start with this web search and open the result that fits best: \(words)") }
        if !settings.isEmpty { known.append("Set there: \(settings.joined(separator: "; "))") }
        return known
    }
}

extension LLMRuntime {
    /// Nil when nobody could say. ChatGPT may look on the web, a model on the Mac goes by what it knows.
    func brief(_ question: String, for request: String, provider: LLMProvider) async throws -> OrbitBriefing? {
        do {
            if provider == .chatGPT, ChatGPTAccount.shared.isUsable {
                let instructions = OrbitBriefing.instructions + "\nSearch the web only when you are not sure.\nReply with exactly one JSON object that matches this schema, no other text:\n" + OrbitBriefing.schema
                func ask(web: Bool) async throws -> String { try await ChatGPTAccount.shared.write(instructions: instructions, input: [.init(role: "user", content: question)], searchesWeb: web) }
                var raw: String
                // Whether searching is allowed depends on the account and the model.
                do { raw = try await ask(web: true) } catch ChatGPTError.unsupported { raw = try await ask(web: false) }
                raw = ChatGPTResponses.jsonObject(in: raw) ?? ""
                return OrbitBriefing.read(raw, for: request)
            }
            // A small model makes up websites and facts. It only says what to look for, and the browser shows what there is.
            guard let raw = try await askSmall(OrbitBriefing.searching, question, schema: OrbitBriefing.searchingSchema, provider: provider) else { return nil }
            return OrbitBriefing.search(raw)
        } catch {
            try Task.checkCancellation()
            return nil
        }
    }
}
