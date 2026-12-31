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
    @Test func canBeForgotten() throws {
        let name = "OrbitMemoryTests.\(UUID())", defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let memories = OrbitMemories(defaults), memory = try #require(OrbitMemory.learn("Search for lentil soup", search, in: "food.example"))
        memories.keep(memory); memories.keep(memory)
        #expect(memories.all.count == 1 && memories.recall("Search for pie", in: "food.example")?.steps.count == 2)
        #expect(memories.recall("Search for pie", in: "evil.example") == nil)
        memories.forget(memory.id)
        #expect(memories.all.isEmpty && defaults.data(forKey: "assistant.learnedWays") == nil)
    }
}
