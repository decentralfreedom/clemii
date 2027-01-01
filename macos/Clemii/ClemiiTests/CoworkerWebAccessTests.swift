import Foundation
import Testing
@testable import Clemii

@MainActor struct CoworkerWebAccessTests {
    @Test func asksOnlyWhereItIsNeeded() {
        #expect(CoworkerWebAccess.isNeeded(bundleIdentifier: "com.google.Chrome", bundleURL: nil))
        #expect(!CoworkerWebAccess.isNeeded(bundleIdentifier: "com.apple.Safari", bundleURL: URL(fileURLWithPath: "/Applications/Safari.app")))
        #expect(!CoworkerWebAccess.isNeeded(bundleIdentifier: nil, bundleURL: nil))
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
