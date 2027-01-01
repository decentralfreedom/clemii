import Foundation
import Testing
@testable import Clemii

@MainActor struct OrbitMemoryTests {
    private typealias Taken = OrbitMemory.Taken
    private let search = [Taken(action: .fill, role: "AXTextField", label: "Search recipes", content: "lentil soup"), Taken(action: .press, role: "AXButton", label: "Go", content: "")]

    @Test func keepsTheWayNotTheWords() throws {
        let memory = try #require(OrbitMemory.learn("Search for lentil soup.", search, in: "food.example"))
        #expect(memory.words == "search for {0}" && memory.title == "Search for \u{2026}")
        #expect(!String(decoding: try JSONEncoder().encode(memory), as: UTF8.self).contains("lentil"))
        let again = memory.steps(for: "search for Apple Pie")
        #expect(again?.map(\.content) == ["Apple Pie", ""] && again?.map(\.label) == ["Search recipes", "Go"])
    }
    @Test(arguments: ["search for cats and open the first", "open the issues", "search for a flight under 100", "please search for cats"])
    func isOnlyForTheSameKindOfRequest(text: String) throws {
        #expect(try #require(OrbitMemory.learn("Search for lentil soup", search, in: "x")).steps(for: text) == nil)
    }
    @Test func neverKeepsAGuess() {
        func learn(_ request: String, _ steps: [Taken]) -> OrbitMemory? { OrbitMemory.learn(request, steps, in: "x") }
        #expect(learn("Fly tomorrow", [.init(action: .fill, role: "AXTextField", label: "Date", content: "2026-12-31")]) == nil, "A date that was worked out")
        #expect(learn("Pick Friday", [.init(action: .press, role: "AXButton", label: "Friday 2 January", content: "")]) == nil, "A date on a button")
        #expect(learn("Search for soup under 5", [.init(action: .fill, role: "AXTextField", label: "Search", content: "soup")]) == nil, "A condition nobody set")
        #expect(learn("Trag als Stadt Bremen ein und zwei Gäste", [.init(action: .fill, role: "AXTextField", label: "City", content: "Bremen")]) == nil, "Half of what was asked")
        #expect(learn("Send it", [.init(action: .press, role: "AXButton", label: "Send", content: "")]) == nil)
        #expect(learn("My card is x", [.init(action: .fill, role: "AXTextField", label: "Card number", content: "x")]) == nil)
        #expect(learn("Open the mail", [.init(action: .press, role: "AXLink", label: "Invoice from the doctor", content: "")]) == nil, "Names of links are what the page says")
    }
    @Test func aWayWithoutTheWordsNeedsAVerifiedEnd() {
        func learn(_ request: String, _ label: String, isVerified: Bool) -> OrbitMemory? {
            OrbitMemory.learn(request, [.init(action: .press, role: "AXButton", label: label, content: "", isVerified: isVerified)], in: "x")
        }
        #expect(learn("Search for Ada Lovelace", "Search", isVerified: false) == nil, "What was said went nowhere")
        #expect(learn("Open the newest stories", "show", isVerified: true) == nil, "Another page than the one asked for")
        #expect(learn("Open my invoices", "Invoices", isVerified: true) != nil)
    }
    // MARK: Straight to the result

    private func address(_ end: String, _ blanks: [Int: String] = [0: "lentil soup"], options: [String] = []) -> String? { OrbitAddress.learn(from: end, in: "food.example", blanks: blanks, options: options) }

    @Test func goesStraightToTheResultNextTime() throws {
        let way = try #require(OrbitMemory.learn("Search for lentil soup", search, in: "food.example")).leading(to: "https://food.example/search?q=lentil+soup&sort=newest&utm_source=x", search)
        #expect(way.address == "https://food.example/search?q=%7B0%7D&sort=newest")
        let next = try #require(way.destination(for: "search for C++ & tea"))
        #expect(next.url.absoluteString == "https://food.example/search?q=C%2B%2B%20%26%20tea&sort=newest" && next.words == ["C++ & tea"])
        #expect(!String(decoding: try JSONEncoder().encode(way), as: UTF8.self).contains("lentil"))
    }
    @Test func neverLosesAConditionOnTheWay() {
        #expect(address("https://food.example/search?q=lentil+soup", [0: "lentil soup", 1: "Bremen"]) == nil, "One of two words is not in the address")
        #expect(address("https://food.example/search?q=lentil+soup", options: ["Vegan"]) == nil, "A chosen option is not in the address")
        #expect(address("https://food.example/search?q=lentil+soup&diet=vegan", options: ["Vegan"]) != nil)
        let filter = [search[0], Taken(action: .press, role: "AXButton", label: "Free shipping", content: "")]
        #expect(OrbitMemory.learn("search for lentil soup, free shipping", filter, in: "food.example")?.leading(to: "https://food.example/search?q=lentil+soup", filter).address == nil)
    }
    @Test(arguments: [
        "https://food.example/search?q=lentil+soup&date=2026-12-31", "https://food.example/search?q=lentil+soup&sid=aGVsbG8gd29ybGQtdG9rZW4", "https://food.example/search?q=lentil+soup&tfs=CBwQAxoO",
        "https://food.example/user/4711/search?q=lentil+soup", "https://food.example/cart/delete?q=lentil+soup", "https://food.example/search?q=lentil+soup#page", "http://food.example/search?q=lentil+soup",
        "https://evil.example/search?q=lentil+soup", "https://anna@food.example/search?q=lentil+soup", "https://food.example/search",
    ])
    func keepsNoAddressItDoesNotUnderstand(end: String) { #expect(address(end) == nil) }

    @Test func aWayFromBeforeStillReads() throws {
        let old = #"{"place":"food.example","words":"search for {0}","steps":[{"action":"fill","label":"Search","blank":0}],"used":0}"#
        let way = try JSONDecoder().decode(OrbitMemory.self, from: Data(old.utf8))
        #expect(way.address == nil && way.destination(for: "search for pie") == nil && way.steps(for: "search for pie")?.count == 1)
    }

    @Test func canBeForgotten() throws {
        let name = "OrbitMemoryTests.\(UUID())", defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let memories = OrbitMemories(defaults), memory = try #require(OrbitMemory.learn("Search for lentil soup", search, in: "food.example"))
        memories.keep(memory); memories.keep(memory)
        #expect(memories.all.count == 1 && memories.recall("Search for pie", in: "food.example")?.steps.count == 2)
        #expect(memories.recall("Search for pie", in: "evil.example") == nil)
        memories.keep(memory.leading(to: "https://food.example/?q=lentil+soup", search))
        #expect(memories.recall("Search for pie", in: "food.example")?.destination?.url.absoluteString == "https://food.example/?q=pie")
        memories.forgetAddress(memory.id)
        #expect(memories.recall("Search for pie", in: "food.example")?.destination == nil && memories.all.count == 1)
        memories.forget(memory.id)
        #expect(memories.all.isEmpty && defaults.data(forKey: "assistant.learnedWays") == nil)
    }
}
