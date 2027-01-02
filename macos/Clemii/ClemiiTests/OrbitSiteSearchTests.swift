import ApplicationServices
import Foundation
import Testing
@testable import Clemii

@MainActor struct OrbitSiteSearchTests {
    private func page(fields: [String] = ["Search"]) -> CoworkerObservation {
        .init(application: "Safari", window: "YouTube", selectedText: "", visibleText: "YouTube",
              elements: fields.enumerated().map { .init(id: $0.offset + 1, role: kAXComboBoxRole, label: $0.element, url: nil) } + [.init(id: 9, role: kAXButtonRole, label: "Search", url: nil)],
              editable: true, limitation: nil, pageURL: "https://www.youtube.com/", availableActions: [.answer, .navigate, .press, .fill])
    }

    @Test(arguments: [("Search for David Gedder.", "David Gedder"), ("Hey clemii, please search for lofi music", "lofi music"), ("Such bitte nach David Guetta", "David Guetta"), ("Suche nach Kopfhörern.", "Kopfhörern")])
    func aPlainSearchNeedsNoModel(request: String, query: String) {
        let reply = CoworkerDirectCommand.search(request, on: page())
        #expect(reply?.action == .searchPage && reply?.content == query && reply?.target == 1)
    }

    @Test(arguments: ["Search for David Guetta and open the first video", "Search for a flight from Bremen to Munich", "Do not search for private emails", "Search for the cheapest headphones", "Such nach Kopfhörern unter 100 Euro", "Search for this song", "Search"])
    func whatHasAConditionIsUnderstoodFirst(request: String) { #expect(CoworkerDirectCommand.search(request, on: page()) == nil) }

    @Test func onlyWhereThereIsOneSearchField() {
        #expect(CoworkerDirectCommand.search("Search for lofi", on: page(fields: ["Where from?"])) == nil)
        #expect(CoworkerDirectCommand.search("Search for lofi", on: page(fields: ["Search", "Search the help"])) == nil)
    }

    @Test func typingAndTheSearchButtonAreOneStep() {
        var reply = CoworkerReply(message: "", action: .fill, content: "David Guetta", target: 1, start: "", minutes: 0, more: true)
        reply.then = [.init(action: .press, label: "Search", content: "")]
        #expect(reply.onPage(page()).action == .searchPage)
        #expect(reply.onPage(page(fields: ["Where to?"])).action == .fill)
    }

    @Test func resultsThatAreOpenAreNotSearchedAgain() {
        #expect(CoworkerSiteSearch.shows("David Guetta", at: URL(string: "https://www.youtube.com/results?search_query=david+guetta")))
        #expect(!CoworkerSiteSearch.shows("David Guetta", at: URL(string: "https://www.youtube.com/results?search_query=david+gedder")))
        #expect(!CoworkerSiteSearch.shows("David Guetta", at: URL(string: "https://www.youtube.com/")))
    }

    @Test func aFlightIsNamedByItsParts() {
        let page = "Leaves Bremen Airport at 1:15 PM. Lufthansa Total duration 1 hr 15 min. 160 euros"
        #expect(CoworkerReader.stands("Lufthansa, 1:15 PM", in: page) && !CoworkerReader.stands("Lufthansa, 5:50 PM", in: page) && !CoworkerReader.stands("Ryanair", in: page))
    }
}
