import Foundation
import Testing
@testable import Clemii

@MainActor struct OrbitBriefingTests {
    private func isWanted(_ request: String, on text: String, window: String = "") -> Bool {
        OrbitBriefing.isWanted(for: request, on: .init(application: "Safari", window: window, selectedText: "", visibleText: text, elements: [], editable: false, limitation: nil), now: Date(), calendar: .current)
    }
    @Test(arguments: ["find the cheapest flight from bremen to somewhere warm", "Finde die günstigste Hausratversicherung unter 100 Euro", "Which dishwasher is the quietest and cheapest?", "Find the nearest dentist"])
    func asksInEveryField(request: String) { #expect(isWanted(request, on: "Bremen is a city in Germany.")) }

    @Test func neverWaitsWhereItIsNotNeeded() {
        #expect(!isWanted("Find the cheapest headphones with free shipping", on: "Northwind Headphones, six models"), "It lies open already")
        #expect(!isWanted("Find the cheapest flight to Palma", on: "Explore flights"))
        #expect(!isWanted("Which file here is the largest?", on: "Reports"))
        #expect(!isWanted("Open YouTube", on: "Bremen") && !isWanted("Write Anna that I am late", on: "") && !isWanted("What does this page say?", on: ""))
        #expect(!isWanted("cheapest sofa on ikea.com", on: ""), "The person said where")
    }
    @Test func believesNoResultsAndNoDeepLinks() {
        let raw = #"{"here":false,"place":"Example Homes","address":"https://homes.example.com/search?q=1","settings":["rooms: 3","price: under €900"],"facts":["The cheapest is €640","Bremen has 23 districts"]}"#
        let briefing = OrbitBriefing.read(raw, for: "find the cheapest flat in Bremen with 3 rooms under €900")
        #expect(briefing?.address == "https://homes.example.com/")
        #expect(briefing?.facts == ["Bremen has 23 districts"] && briefing?.settings.count == 2)
        #expect(OrbitBriefing.read(raw.replacingOccurrences(of: "https://homes", with: "http://homes"), for: "")?.address == "")
    }
    @Test func aSmallModelOnlySaysWhatToSearch() {
        let briefing = OrbitBriefing.search(#"{"words":"Haftpflichtversicherung Vergleich"}"#)
        #expect(briefing?.address == "" && briefing?.known == ["Start with this web search and open the result that fits best: Haftpflichtversicherung Vergleich"])
        #expect(OrbitBriefing.search(#"{"words":""}"#) == nil && OrbitBriefing.search("https://made-up.example") == nil)
    }
    @Test func sendsNothingFromThePage() {
        let page = CoworkerObservation(application: "Safari", window: "My diagnosis", selectedText: "secret", visibleText: "secret", elements: [], editable: false, limitation: nil, pageURL: "https://www.example.com/private/123")
        let question = OrbitBriefing.question("find the cheapest bike", window: page, known: [], now: Date(), calendar: .current)
        #expect(!question.contains("secret") && !question.contains("diagnosis") && !question.contains("123") && question.contains("www.example.com"))
    }
    @Test func searchesTheWebOnlyWhenAsked() throws {
        func body(_ web: Bool) throws -> String { String(decoding: try #require(ChatGPTResponses.request(model: "m", instructions: "i", input: [], searchesWeb: web, accessToken: "t").httpBody), as: UTF8.self) }
        #expect(try body(true).contains(#""tools":[{"type":"web_search"}]"#) && !(try body(false).contains("tools")))
    }
}
