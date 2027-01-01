import AppKit
import Testing
@testable import Clemii

/// A whole run on a made-up website: search once, and go straight to the result the next time.
@MainActor @Suite(.serialized) struct OrbitJumpTests {
    private func run(_ site: Site, _ request: String) async throws {
        let controller = site.controller()
        defer { controller.dismiss() }
        controller.submit(request)
        // Over when it stands still, not when it pauses between two steps.
        var still = 0, last = [""]
        for _ in 0..<600 where still < 50 {
            try await Task.sleep(for: .milliseconds(20))
            still = [.ready, .stopped].contains(controller.phase) && last == site.done ? still + 1 : 0
            last = site.done
        }
    }

    @Test func learnsTheAddressAndGoesStraightThereNextTime() async throws {
        let site = Site()
        try await run(site, "Look up lentil soup in the recipes")
        #expect(site.done == ["fill lentil soup", "press Search"])
        #expect(site.memories.all.first?.address == "https://food.example/search?q=%7B0%7D")
        site.reset()
        try await run(site, "Look up apple pie in the recipes")
        #expect(site.done == ["navigate https://food.example/search?q=apple%20pie"], "One step instead of two, and no model was asked")
        #expect(site.asked == 0)
    }
    @Test func takesTheStepsWhenTheAddressLeadsNowhere() async throws {
        let site = Site()
        try await run(site, "Look up lentil soup in the recipes")
        site.reset(); site.hasMoved = true
        try await run(site, "Look up apple pie in the recipes")
        #expect(site.done == ["navigate https://food.example/search?q=apple%20pie", "fill apple pie", "press Search"])
        #expect(site.memories.all.count == 1 && site.memories.all.first?.address == nil, "The way stays, the address is gone")
    }
    @Test func theAddressPassesTheSameChecksAsEveryOther() throws {
        let page = Site().page, address = "https://food.example/search?q=apple%20pie"
        let reply = CoworkerReply(message: "", action: .navigate, content: address, target: 0, start: "", minutes: 0)
        #expect(CoworkerCaution.judge(reply, on: page, goal: "Look up apple pie in the recipes") == .go)
        #expect(try CoworkerLinkPolicy.resolve(reply, request: "Look up apple pie in the recipes", observation: page).absoluteString == address)
    }
}

@MainActor private final class Site: CoworkerGenerating, CoworkerDesktopControlling {
    let memories = OrbitMemories(UserDefaults(suiteName: "orbit.jump.\(UUID().uuidString)")!)
    var done: [String] = [], asked = 0, hasMoved = false
    private var typed = "", query = ""
    func reset() { (done, asked, typed, query) = ([], 0, "", "") }

    var page: CoworkerObservation {
        var page = CoworkerObservation(application: "Browser", window: "Food", selectedText: "", visibleText: query.isEmpty ? "Recipes" : "Results for \(query)",
                                       elements: [.init(id: 1, role: "AXTextField", label: "Search recipes", url: nil, value: typed), .init(id: 2, role: "AXButton", label: "Search", url: nil)], editable: false, limitation: nil)
        page.pageURL = query.isEmpty ? "https://food.example/" : "https://food.example/search?q=" + query.replacingOccurrences(of: " ", with: "+")
        return page
    }
    func controller() -> AssistantCompanionController {
        let controller = AssistantCompanionController(generator: self, capture: { [self] _ in CoworkerContext(application: nil, observation: page, desktop: self) }, voiceEnabled: false, mode: { .withMe })
        controller.memories = memories
        return controller
    }
    func respond(to request: CoworkerRequest) async throws -> CoworkerReply {
        asked += 1
        return typed.isEmpty ? .init(message: "I'll fill it in.", action: .fill, content: "lentil soup", target: 1, start: "", minutes: 0, more: true) : .init(message: "I'll search.", action: .press, content: "", target: 2, start: "", minutes: 0)
    }
    func frame(for reply: CoworkerReply) -> CGRect? { nil }
    func perform(_ reply: CoworkerReply, request: String) async throws -> CoworkerActionResult {
        switch reply.action {
        case .fill: typed = reply.content; done.append("fill " + reply.content)
        case .press: query = typed; done.append("press Search")
        default:
            done.append("navigate " + reply.content)
            if !hasMoved { query = URLComponents(string: reply.content)?.queryItems?.first?.value ?? "" }
        }
        return .init(message: "Done.", verification: .verified)
    }
}
