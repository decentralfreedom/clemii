import AppKit
import Testing
@testable import Clemii

/// A question about the world is answered in the background, and the open page stays.
@MainActor @Suite(.serialized) struct OrbitLookupTests {
    @Test func linksInAnAnswerAreLeftOut() {
        let found = OrbitLookup.read(#"{"answer":"It is 21 °C in Seville ([DWD](https://dwd.de/x)). See https://a.example/b","sources":[{"title":"DWD","address":"https://dwd.de/x"}]}"#)
        #expect(found?.answer.contains("http") == false && found?.answer.hasPrefix("It is 21") == true)
    }
    @Test func aBrowserThatOpensItAnywayIsNoPartOfTheName() {
        #expect(CoworkerInstantCommand.withoutBrowser("kiwi in Safari", browser: "Safari") == "kiwi")
        #expect(CoworkerInstantCommand.withoutBrowser("kiwi in the browser", browser: "Safari") == "kiwi")
        #expect(CoworkerInstantCommand.withoutBrowser("kiwi in Chrome", browser: "Safari") == "kiwi in Chrome")
        #expect(CoworkerInstantCommand.site(named: "kiwi")?.url.absoluteString == "https://www.kiwi.com")
    }

    private func run(_ world: World, _ request: String) async throws {
        let controller = AssistantCompanionController(generator: world, capture: { _ in CoworkerContext(application: nil, observation: world.page, desktop: world) }, voiceEnabled: false, mode: { .withMe })
        defer { controller.dismiss() }
        controller.submit(request)
        var still = 0
        for _ in 0..<400 where still < 30 { try await Task.sleep(for: .milliseconds(20)); still = [.ready, .stopped].contains(controller.phase) ? still + 1 : 0 }
        world.said = controller.response
        world.sources = controller.sources
    }

    @Test(arguments: ["Where in Europe is it sunny right now?", "Us ist gerade in Europa über 15 Grad."])
    func aQuestionIsAnsweredAndThePageStays(request: String) async throws {
        let world = World()
        world.found = .init(answer: "Tenerife and Madeira.", sources: [.init(name: "Weather", detail: "weather.example")])
        try await run(world, request)
        #expect(world.done.isEmpty, "Nothing happens in the browser")
        #expect(world.said == "Tenerife and Madeira.")
        #expect(world.sources.map(\.name) == ["Weather"])
        #expect(world.asked.first?.contains("warm places") == true, "The search words come along, a spoken word may be misheard")
        #expect(world.asked.first?.contains("Private draft") == false, "Nothing of the window leaves the Mac")
    }
    @Test func withoutAnAnswerTheSearchOpens() async throws {
        let world = World()
        try await run(world, "Where in Europe is it sunny right now?")
        #expect(world.done == ["search warm places"])
    }
    @Test(arguments: ["Find a flight to somewhere sunny", "Google sunny places", "Suche nach warmen Orten", "What does a flight to Malta cost?", "What is the cheapest city in Europe?"])
    func whatThePersonWantsToSeeStaysInTheBrowser(request: String) {
        #expect(!OrbitLookup.isWanted(World.search, for: request, on: World().page))
    }
    @Test func aQuestionOnAnOldSearchIsStillAQuestion() {
        var results = World().page
        results.pageURL = "https://www.google.com/search?q=warm"
        let typing = CoworkerReply(message: "I\u{2019}ll look.", action: .fill, content: "unter null Grad", target: 7, start: "", minutes: 0)
        #expect(OrbitLookup.isWanted(typing, for: "Wo ist es gerade unter null Grad in Europa?", on: results))
        #expect(!OrbitLookup.isWanted(typing, for: "Wo ist es gerade unter null Grad in Europa?", on: World().page), "Any other field is filled as asked")
        #expect(!OrbitLookup.isWanted(typing, for: "Type unter null Grad", on: results))
    }
    @Test func aFormIsSentWithItsOwnButton() throws {
        func page(_ button: [String]) -> CoworkerObservation {
            .init(application: "Browser", window: "", selectedText: "", visibleText: "", elements: [.init(id: 1, role: "AXTextField", label: "Departure", url: nil), .init(id: 2, role: "AXTextField", label: "Search recipes", url: nil)]
                + button.enumerated().map { .init(id: $0.offset + 3, role: "AXLink", label: $0.element, url: nil) }, editable: false, limitation: nil)
        }
        func submit(_ id: Int) -> CoworkerReply { .init(message: "I\u{2019}ll search.", action: .submitSearch, content: "", target: id, start: "", minutes: 0) }
        #expect(submit(1).onPage(page(["Search"])).action == .press && submit(1).onPage(page(["Search"])).target == 3)
        #expect(submit(2).onPage(page(["Search"])).action == .submitSearch, "A search field is sent with Return")
        #expect(submit(1).onPage(page(["Search", "Search"])).action == .submitSearch, "Two are not guessed")
        let opened = try CoworkerReply.decode(#"{"message":"I\u2019ll open the calendar.","action":"fill","target":10,"content":""}"#)
        #expect(opened.action == .press && opened.target == 10)
    }
    @Test func onlyAnAnswerWithASourceCounts() {
        #expect(OrbitLookup.read(#"{"answer":"21 degrees in Tenerife.","sources":[{"title":"Weather","address":"https://weather.example/x"}]}"#)?.sources == [.init(name: "Weather", detail: "weather.example, found by ChatGPT")])
        #expect(OrbitLookup.read(#"{"answer":"21 degrees.","sources":[]}"#) == nil)
        #expect(OrbitLookup.read(#"{"answer":"21 degrees.","sources":[{"title":"x","address":"javascript:alert(1)"}]}"#) == nil)
        #expect(OrbitLookup.read(#"{"answer":"","sources":[{"title":"x","address":"https://a.example"}]}"#) == nil)
    }
    @Test func onlySearchResultsMayBeReplaced() {
        #expect(CoworkerLinkPolicy.isWebSearch(URL(string: "https://www.google.com/search?q=a")!))
        #expect(!CoworkerLinkPolicy.isWebSearch(URL(string: "https://www.google.com/travel/flights/search?tfs=a")!))
    }
}

@MainActor private final class World: CoworkerGenerating, CoworkerDesktopControlling {
    static let search = CoworkerReply(message: "I\u{2019}ll look.", action: .search, content: "warm places", target: 0, start: "", minutes: 0)
    var found: OrbitLookup?, asked: [String] = [], done: [String] = [], said = "", sources: [OrbitResearch.Source] = []
    let page = CoworkerObservation(application: "Browser", window: "Flights", selectedText: "", visibleText: "Private draft", elements: [], editable: false, limitation: nil)
    func respond(to request: CoworkerRequest) async throws -> CoworkerReply { Self.search }
    func lookUp(_ question: String) async throws -> OrbitLookup? { asked.append(question); return found }
    func frame(for reply: CoworkerReply) -> CGRect? { nil }
    func perform(_ reply: CoworkerReply, request: String) async throws -> CoworkerActionResult {
        done.append("\(reply.action.rawValue) \(reply.content)")
        return .init(message: "Opened.", verification: .unverified)
    }
}
