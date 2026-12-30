import AppKit
import Testing
@testable import Clemii

@MainActor struct OrbitMenuTests {
    private let commands: [OrbitMenu.Command] = [.init(title: "New Private Window", path: [2, 0, 1]), .init(title: "Als PDF exportieren …", path: [2, 0, 9]), .init(title: "Paste", path: [3, 0, 4], isEnabled: false),
                                                 .init(title: "Sort", path: [4, 0, 1]), .init(title: "Sort", path: [5, 0, 1])]
    private func found(_ request: String) -> String? { OrbitMenu.name(in: request).flatMap { OrbitMenu.match($0, in: commands) }?.title }

    @Test(arguments: [("New private window", "New Private Window"), ("Please choose New Private Window.", "New Private Window"), ("Als PDF exportieren, bitte", "Als PDF exportieren …"), ("Paste", "Paste")])
    func findsACommandByItsName(request: String, title: String) { #expect(found(request) == title) }
    @Test(arguments: ["Open a new private window and look for shoes", "Private window", "Sort", "Export the second page for Anna", "", "ok"])
    func guessesNothing(request: String) { #expect(found(request) == nil) }

    @Test(arguments: ["Delete", "Move to Trash", "Papierkorb leeren …", "Send", "Clear History…", "Empty Trash…", "Revert to Saved", "Zurücksetzen"])
    func asksBeforeWhatCannotBeUndone(title: String) { #expect(OrbitMenu.Command(title: title, path: []).asks) }
    @Test(arguments: ["New Tab", "Copy", "Print…", "Undo", "Bold", "Export as PDF…"])
    func doesTheRestAtOnce(title: String) { #expect(!OrbitMenu.Command(title: title, path: []).asks) }

    private func controller(_ title: String, _ chosen: @escaping () -> Void, _ mode: OrbitMode = .withMe) -> AssistantCompanionController {
        let context = CoworkerContext(application: .current, observation: .init(application: "Finder", window: "", selectedText: "", visibleText: "", elements: [], editable: false, limitation: nil))
        let controller = AssistantCompanionController(generator: Silent(), capture: { _ in context }, voiceEnabled: false, mode: { mode }, menu: { _, _ in .init(title: title, path: []) }, chooseMenu: { _, _ in chosen(); return true })
        guard let turn = controller.beginListening(from: .current) else { return controller }
        controller.receiveTranscript(title, sessionID: turn)
        return controller
    }
    private func settle(_ controller: AssistantCompanionController) async { for _ in 0..<200 where controller.isWorking { try? await Task.sleep(for: .milliseconds(20)) } }

    @Test func waitsForTheYes() async {
        var count = 0
        let controller = controller("Empty Trash", { count += 1 })
        defer { controller.dismiss() }
        await settle(controller)
        #expect(count == 0 && controller.question != nil, "\(controller.status) \(controller.response)")
        controller.answer(true); await settle(controller)
        #expect(count == 1 && controller.question == nil && controller.outcome == .worked)
    }
    @Test func aNoIsANo() async {
        var count = 0
        let controller = controller("Empty Trash", { count += 1 })
        defer { controller.dismiss() }
        await settle(controller); controller.answer(false); await settle(controller)
        #expect(count == 0)
    }
    @Test func neverStartsWhileYouStillSpeak() async throws {
        var asked = 0
        let context = CoworkerContext(application: .current, observation: .init(application: "Finder", window: "", selectedText: "", visibleText: "", elements: [], editable: false, limitation: nil))
        let controller = AssistantCompanionController(generator: Silent(), capture: { _ in context }, voiceEnabled: false, mode: { .withMe }, menu: { _, _ in asked += 1; return .init(title: "Open Everything", path: []) }, chooseMenu: { _, _ in asked += 1; return true })
        defer { controller.dismiss() }
        let turn = try #require(controller.beginListening(from: .current))
        for _ in 0..<3 { controller.receivePartial("Open Everything", sessionID: turn) }
        try await Task.sleep(for: .milliseconds(400))
        #expect(asked == 0)
    }
    @Test func choosesNothingInShowMe() async {
        var count = 0
        let controller = controller("New Folder", { count += 1 }, .showMe)
        defer { controller.dismiss() }
        await settle(controller)
        #expect(count == 0)
    }
    private struct Silent: CoworkerGenerating { func respond(to request: CoworkerRequest) async throws -> CoworkerReply { throw CancellationError() } }
}
