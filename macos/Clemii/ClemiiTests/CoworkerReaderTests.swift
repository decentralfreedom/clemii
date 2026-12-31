import Foundation
import Testing
@testable import Clemii

@MainActor struct CoworkerReaderTests {
    private func request(_ text: String, _ page: String) -> CoworkerRequest {
        .init(text: text, observation: .init(application: "Any", window: "", selectedText: "", visibleText: page, elements: [], editable: false, limitation: nil),
              history: [], now: Date(), timeZone: .current)
    }
    private let shop = """
    Aria One: €129, 4.8 stars, free shipping
    Basso Lite: €39, 3.9 stars, shipping €5
    Duet Mini: €59, 4.4 stars, free shipping
    Forte Air: €74, 4.7 stars, shipping €5
    """
    private func items(_ items: [(String, String, String, Bool)]) -> String {
        #"{"items":["# + items.map { #"{"name":"\#($0.0)","rating":"\#($0.1)","figure":"","price":"\#($0.2)","fits":\#($0.3)}"# }.joined(separator: ",") + "]}"
    }

    @Test func calculatesTheWinner() {
        let raw = items([("Aria One", "€129", "€129", true), ("Basso Lite", "€39", "€39", false), ("Duet Mini", "€59", "€59", true), ("Forte Air", "€74", "€74", false)])
        #expect(CoworkerReader.best(in: raw, for: request("Find the cheapest with free shipping", shop)) == "Duet Mini: €59.")
        let rated = items([("Aria One", "4.8", "€129", true), ("Basso Lite", "3.9", "€39", true), ("Forte Air", "4.7", "€74", true)])
        #expect(CoworkerReader.best(in: rated, for: request("Which has the best rating?", shop)) == "Aria One: 4.8, €129.")
        #expect(CoworkerReader.best(in: rated, for: request("Which has the best rating under €100?", shop)) == "Forte Air: 4.7, €74.", "The limit is calculated, not believed")
        #expect(CoworkerReader.best(in: rated, for: request("Which has the best rating under €20?", shop))?.hasPrefix("None of the 3") == true)
    }
    @Test func comparesTheWholePageRightAway() {
        var page = request("", "Aria One: \u{20AC}129, 4.8 stars").observation
        page.pageText = "Aria One: \u{20AC}129, 4.8 stars\nEcho Studio: \u{20AC}249, 4.9 stars"
        let raw = items([("Aria One", "4.8", "\u{20AC}129", true), ("Echo Studio", "4.9", "\u{20AC}249", true)])
        #expect(CoworkerReader.best(in: raw, for: .init(text: "Which has the best rating?", observation: page, history: [], now: Date(), timeZone: .current)) == "Echo Studio: 4.9, \u{20AC}249.", "The winner stands further down")
        func can(_ text: String) -> Bool { CoworkerReader.canCompare(text, on: request("", "Headphones\n" + shop).observation, now: Date(), calendar: .current) }
        #expect(can("Find the cheapest headphones with free shipping") && can("Which one has the best rating and what does it cost?"))
        #expect(!can("Show the cheapest headphones first") && !can("cheapest headphones tomorrow") && !can("cheapest flight from Hamburg to Palma") && !can("Buy the cheapest headphones") && !can("What is this?"))
    }
    @Test func believesOnlyWhatIsThere() {
        let raw = items([("Zeta", "€1", "€1", true), ("Duet Mini", "€59", "€59", true), ("Aria One", "€129", "€129", true)])
        #expect(CoworkerReader.best(in: raw, for: request("cheapest", shop)) == nil, "One that is not there spoils the comparison")
        #expect(CoworkerReader.answer(in: #"{"found":true,"answer":"It costs €59."}"#, on: request("", shop).observation) == "It costs €59.")
        #expect(CoworkerReader.answer(in: #"{"found":true,"answer":"It costs €61."}"#, on: request("", shop).observation) == nil)
        #expect(CoworkerReader.answer(in: #"{"found":false,"answer":"x"}"#, on: request("", shop).observation) == nil)
    }
    @Test func aLinkWithoutAnAddressIsClicked() {
        let page = CoworkerObservation(application: "Safari", window: "", selectedText: "", visibleText: "", elements: [.init(id: 1, role: "AXLink", label: "Explore", url: nil), .init(id: 2, role: "AXLink", label: "Help", url: "https://a.example/help")], editable: false, limitation: nil)
        func open(_ id: Int) -> CoworkerReply { CoworkerReply(message: "", action: .navigate, content: "", target: id, start: "", minutes: 0, more: true).onPage(page) }
        #expect(open(1).action == .press && open(1).more && open(2).action == .navigate)
    }
    @Test func aPriceElsewhereIsNotPartOfTakingAway() {
        let page = request("", "Vouchers worth up to 500 €").observation
        #expect(!CoworkerCaution.question(label: "Bremen Remove place", chosen: nil, on: page, german: false).contains("500"))
        #expect(CoworkerCaution.question(label: "Buy now", chosen: nil, on: page, german: false).contains("500"))
        #expect(CoworkerCaution.asks("Bremen Remove place"))
    }
    @Test func whatFailedHereIsNotTriedAgainHere() {
        func page(_ address: String) -> CoworkerObservation {
            var page = CoworkerObservation(application: "Safari", window: "", selectedText: "", visibleText: "", elements: [.init(id: 4, role: "AXComboBox", label: "Ticket type", url: nil), .init(id: 5, role: "AXButton", label: "Search", url: nil)], editable: false, limitation: nil)
            page.pageURL = address
            return page
        }
        func step(_ action: CoworkerReply.Action, _ id: Int, _ content: String = "") -> CoworkerReply { .init(message: "Next", action: action, content: content, target: id, start: "", minutes: 0) }
        var progress = CoworkerProgress(goal: "Find a flight", conversation: [])
        progress.note(failed: step(.fill, 4, "One way"), on: page("https://a.example/one"))
        #expect(progress.hasFailed(step(.fill, 4, "One-way"), on: page("https://a.example/one")), "Other words, same control")
        #expect(!progress.hasFailed(step(.press, 4), on: page("https://a.example/one")), "Another way to use it")
        #expect(!progress.hasFailed(step(.fill, 4, "One way"), on: page("https://a.example/two")), "Another page")
    }
    @Test func aQuestionCarriesNoClaim() {
        #expect(CoworkerCaution.withoutClaims("I've filled the feedback form. What destination would you like?") == "What destination would you like?")
        #expect(CoworkerCaution.withoutClaims("Ich habe alles eingetragen. Welcher Tag?") == "Welcher Tag?")
        #expect(CoworkerCaution.withoutClaims("The Aria One costs €129. Shall I go on?") == "The Aria One costs €129. Shall I go on?")
        #expect(CoworkerCaution.asks("contact info AutoFill") && !CoworkerCaution.asks("Fill in"))
    }
    @Test func whatLiesFurtherDownIsReadToo() {
        var page = request("", shop).observation
        page.pageText = "Abfahrt 11:15. Ankunft 18:18. 7 Stunden 3 Minuten 147,99 €"
        #expect(CoworkerCaution.isRead("Abfahrt 11:15. Ankunft 18:18: 7 Stunden 3 Minuten, 147,99 €.", from: page))
        #expect(!CoworkerCaution.isRead("Abfahrt 11:15: 139,99 €.", from: page))
    }
    @Test func checksTheRatingItself() {
        let raw = items([("Basso Lite", "3.9", "€39", true), ("Duet Mini", "4.4", "€59", true), ("Forte Air", "4.7", "€74", true), ("Aria One", "4.8", "€129", true)])
        #expect(CoworkerReader.best(in: raw, for: request("Was ist der günstigste Kopfhörer unter 80 Euro mit mindestens 4,5 Sternen?", shop)) == "Forte Air: €74.")
        #expect(CoworkerReader.best(in: raw, for: request("Welcher ist am besten bewertet und kostet unter 100 Euro?", shop)) == "Forte Air: 4.7, €74.")
        #expect(CoworkerReader.leastRating("the cheapest with a rating above 8") == 8 && CoworkerReader.leastRating("under 100 euros") == nil)
    }
    @Test(arguments: [("€1,249.00", 1249), ("8.9", 8.9), ("8,9", 8.9), ("3 h 20 min", 200), ("12 MB", 12e6), ("590,000", 590000), ("none", nil)] as [(String, Double?)])
    func readsFigures(text: String, value: Double?) { #expect(CoworkerReader.value(of: text) == value) }
    @Test func knowsWhichEndIsMeant() {
        #expect(CoworkerReader.direction("Welche Datei ist die größte?") == .highest && CoworkerReader.direction("günstigstes Hotel") == .lowest)
        #expect(CoworkerReader.direction("Open the issues") == nil && !CoworkerReader.isQuestion("Open the issues"))
    }
}
