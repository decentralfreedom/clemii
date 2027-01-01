import Foundation
import Testing
@testable import Clemii

@MainActor struct CoworkerWebAccessTests {
    @Test func knowsTheEngineNotTheNameOfTheApp() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let app = root.appendingPathComponent("Anything.app"), engine = app.appendingPathComponent("Contents/Frameworks/Some Engine.framework/Resources")
        try FileManager.default.createDirectory(at: engine, withIntermediateDirectories: true)
        #expect(!CoworkerWebAccess.isNeeded(in: app) && !CoworkerWebAccess.isNeeded(in: nil))
        try Data().write(to: engine.appendingPathComponent("icudtl.dat"))
        #expect(CoworkerWebAccess.isNeeded(in: app))
    }
    @Test func everyAppIsReadAsTheSameList() {
        // Safari writes an entry into the title, Chrome and Google's own menus into the value.
        #expect(CoworkerAX.name(role: "AXMenuItem", label: "Price: low to high", value: "") == CoworkerAX.name(role: "AXMenuItem", label: "", value: "Price: low to high"))
        #expect(CoworkerAX.name(role: "AXStaticText", label: "", value: " One way ") == "One way")
        #expect(CoworkerAX.name(role: "AXTextField", label: "", value: "anna@example.com").isEmpty, "What was typed is not the name of a field")
    }
    @Test func knowsWhatIsScrolledAway() {
        #expect(CoworkerAX.isCut(.init(x: 347, y: 960, width: 271, height: 0)) && !CoworkerAX.isCut(.init(x: 347, y: 720, width: 271, height: 40)))
        #expect(!CoworkerAX.isCut(nil) && !CoworkerAX.isCut(.zero), "No place at all says nothing")
    }
    @Test func believesWhatChromeDoesNotWhatItAnswers() {
        var on = Set<String>(), asked: [String] = []
        func ask() -> Bool { CoworkerWebAccess.ask(isOn: { on.contains($0) }, turnOn: { asked.append($0); if $0 == "AXEnhancedUserInterface" { on.insert($0) }; return false }) }
        #expect(ask() && asked == ["AXManualAccessibility", "AXEnhancedUserInterface"])
        #expect(!ask() && asked.count == 2, "Asking twice starts the wait anew")
    }
    @Test func theGentleWayIsEnough() {
        var asked: [String] = []
        #expect(CoworkerWebAccess.ask(isOn: { _ in false }, turnOn: { asked.append($0); return true }) && asked == ["AXManualAccessibility"])
        #expect(!CoworkerWebAccess.ask(isOn: { _ in false }, turnOn: { _ in false }))
    }
}
