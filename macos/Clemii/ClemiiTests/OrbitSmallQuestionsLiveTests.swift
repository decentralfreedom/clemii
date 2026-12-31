import Foundation
import Testing
@testable import Clemii

/// The small questions, asked of the model that is on this Mac. By hand only: `TEST_RUNNER_CLEMII_SMALL_LIVE=1`.
@Suite(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_SMALL_LIVE"] != nil), .serialized)
@MainActor struct OrbitSmallQuestionsLiveTests {
    private let provider = LLMProvider.qwen35_4b
    private func page(_ text: String, _ elements: [CoworkerObservation.Element] = []) -> CoworkerObservation {
        .init(application: "Safari", window: "", selectedText: "", visibleText: text, elements: elements, editable: false, limitation: nil)
    }
    private func ask(_ text: String, _ page: CoworkerObservation) -> CoworkerRequest { .init(text: text, observation: page, history: [], now: Date(), timeZone: .current) }
    private func timed(_ name: String, _ work: () async throws -> String) async {
        let start = ContinuousClock.now
        do { let answer = try await work(); print("SMALL \(name) [\(start.duration(to: .now).formatted(.units(allowed: [.seconds], fractionalPart: .show(length: 1))))] \(answer)") } catch { print("SMALL \(name) ERROR \(error)") }
    }

    @Test func fillsForms() async {
        let form = page("", ["First name", "Last name", "City", "Number of guests", "Notes"].enumerated().map { .init(id: $0 + 1, role: "AXTextField", label: $1, url: nil) } + [.init(id: 6, role: "AXCheckBox", label: "Vegetarian lunch", url: nil, value: CoworkerReply.notChosen), .init(id: 7, role: "AXButton", label: "Send request", url: nil)])
        let shop = page("", [.init(id: 1, role: "AXTextField", label: "Maximum price", url: nil), .init(id: 2, role: "AXCheckBox", label: "Free shipping only", url: nil, value: CoworkerReply.notChosen), .init(id: 3, role: "AXPopUpButton", label: "Sort by", url: nil, value: "Recommended"), .init(id: 4, role: "AXButton", label: "Apply filters", url: nil)])
        for (text, page) in [("Trag als Stadt Bremen ein und zwei Gäste", form), ("Fill in Ben Holm from Kiel with 3 guests and tick vegetarian lunch, but don't send it", form), ("Show only free shipping under 100 euros, cheapest first", shop), ("Sort by best rating and then tick free shipping only", shop), ("Set the maximum price to 90 and apply the filters", shop), ("My first name is Greta and my last name is Lind. Fill that in", form), ("Ich bin Jonas Weber aus Köln, wir kommen zu viert, bitte ohne Nüsse", form)] {
            await timed(text) {
                let input = ask(text, page), raw = try await LLMRuntime.shared.askSmall(CoworkerForm.instructions, CoworkerForm.question(input), schema: CoworkerForm.schema, provider: provider) ?? "nil"
                return raw + " => " + CoworkerForm.steps(in: raw, for: input).map { "\($0.label)=\($0.content)" }.joined(separator: " | ")
            }
        }
    }
    @Test func compares() async {
        let shop = page("Headphones\nAria One: €129, 4.8 stars, free shipping\nBasso Lite: €39, 3.9 stars, shipping €5\nCello Pro: €89, 4.6 stars, free shipping\nDuet Mini: €59, 4.4 stars, free shipping\nEcho Studio: €249, 4.9 stars, free shipping\nForte Air: €74, 4.7 stars, shipping €5")
        for text in ["Finde die günstigste Haftpflichtversicherung", "Which is the cheapest bike?", "Welcher ist am besten bewertet und kostet unter 100 Euro?", "Find the cheapest headphones with free shipping", "Was ist der günstigste Kopfhörer unter 80 Euro mit mindestens 4,5 Sternen?", "Which one has the best rating and what does it cost?"] {
            await timed(text) {
                let input = ask(text, shop), raw = try await LLMRuntime.shared.askSmall(CoworkerReader.comparing, CoworkerReader.question(input), schema: CoworkerReader.comparingSchema, provider: provider) ?? "nil"
                return raw + " => " + (CoworkerReader.best(in: raw, for: input) ?? "nil")
            }
        }
    }
    @Test func choosesByMeaning() async {
        for (wanted, options) in [("günstigste zuerst", ["Recommended", "Price: low to high", "Price: high to low", "Best rating"]), ("best rating", ["Empfohlen", "Preis aufsteigend", "Preis absteigend", "Beste Bewertung"]), ("newest first", ["Name", "Date Modified", "Size", "Kind"]), ("vegetarian", ["Small", "Medium", "Large"])] {
            await timed("menu \(wanted)") { await CoworkerForm.choose(wanted, among: options).map { options[$0] } ?? "none" }
        }
    }
    @Test func knowsFieldsLikeAnExpert() async {
        for text in ["find the cheapest flight from bremen 150km radius to somewhere warm in europe under 100 EUR tomorrow or day after", "Finde die günstigste 3-Zimmer-Wohnung in Bremen unter 900 Euro", "Find the best rated dentist in Hamburg that is open on Saturday",
                     "Finde die günstigste Haftpflichtversicherung für zwei Personen", "find the cheapest used MacBook Air M2 under 600 euros near Bremen", "Find the fastest way to file my German tax return for free", "Find the highest cited paper on sleep and memory since 2020", "Finde das am besten bewertete Rezept für vegane Lasagne unter 45 Minuten"] {
            await timed(text) {
                let question = OrbitBriefing.question(text, window: page("x"), known: [], now: Date(), calendar: .current)
                guard let b = try await LLMRuntime.shared.brief(question, for: text, provider: provider) else { return "nil" }
                return "here=\(b.here) \(b.words) \(b.place)"
            }
        }
    }
}
