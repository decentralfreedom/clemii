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
        #"{"items":["# + items.map { #"{"name":"\#($0.0)","number":"\#($0.1)","price":"\#($0.2)","fits":\#($0.3)}"# }.joined(separator: ",") + "]}"
    }

    @Test func calculatesTheWinner() {
        let raw = items([("Aria One", "€129", "€129", true), ("Basso Lite", "€39", "€39", false), ("Duet Mini", "€59", "€59", true), ("Forte Air", "€74", "€74", false)])
        #expect(CoworkerReader.best(in: raw, for: request("Find the cheapest with free shipping", shop)) == "Duet Mini: €59.")
        let rated = items([("Aria One", "4.8", "€129", true), ("Basso Lite", "3.9", "€39", true), ("Forte Air", "4.7", "€74", true)])
        #expect(CoworkerReader.best(in: rated, for: request("Which has the best rating?", shop)) == "Aria One: 4.8, €129.")
        #expect(CoworkerReader.best(in: rated, for: request("Which has the best rating under €100?", shop)) == "Forte Air: 4.7, €74.", "The limit is calculated, not believed")
        #expect(CoworkerReader.best(in: rated, for: request("Which has the best rating under €20?", shop))?.hasPrefix("None of the 3") == true)
    }
    @Test func believesOnlyWhatIsThere() {
        let raw = items([("Zeta", "€1", "€1", true), ("Duet Mini", "€9", "€9", true), ("Aria One", "€129", "€129", true)])
        #expect(CoworkerReader.best(in: raw, for: request("cheapest", shop)) == nil, "One real item is no comparison")
        #expect(CoworkerReader.answer(in: #"{"found":true,"answer":"It costs €59."}"#, on: request("", shop).observation) == "It costs €59.")
        #expect(CoworkerReader.answer(in: #"{"found":true,"answer":"It costs €61."}"#, on: request("", shop).observation) == nil)
        #expect(CoworkerReader.answer(in: #"{"found":false,"answer":"x"}"#, on: request("", shop).observation) == nil)
    }
    @Test(arguments: [("€1,249.00", 1249), ("8.9", 8.9), ("8,9", 8.9), ("3 h 20 min", 200), ("12 MB", 12e6), ("590,000", 590000), ("none", nil)] as [(String, Double?)])
    func readsFigures(text: String, value: Double?) { #expect(CoworkerReader.value(of: text) == value) }
    @Test func knowsWhichEndIsMeant() {
        #expect(CoworkerReader.direction("Welche Datei ist die größte?") == .highest && CoworkerReader.direction("günstigstes Hotel") == .lowest)
        #expect(CoworkerReader.direction("Open the issues") == nil && !CoworkerReader.isQuestion("Open the issues"))
    }
}
