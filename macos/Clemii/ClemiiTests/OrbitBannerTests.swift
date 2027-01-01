import Testing
@testable import Clemii

@MainActor struct OrbitBannerTests {
    private func page(_ text: String, _ labels: [String], url: String? = "https://a.example/") -> CoworkerObservation {
        var page = CoworkerObservation(application: "Safari", window: "", selectedText: "", visibleText: text,
                                       elements: labels.enumerated().map { .init(id: $0 + 1, role: "AXButton", label: $1, url: nil) }, editable: false, limitation: nil)
        page.pageURL = url
        return page
    }
    @Test(arguments: [["Accept all", "Reject all"], ["Alle akzeptieren", "Nur notwendige Cookies"], ["Zustimmen", "Ablehnen"], ["Allow all cookies", "Use necessary cookies only"]])
    func declines(labels: [String]) { #expect(OrbitBanner.refusal(on: page("We use cookies", labels)) == 2) }
    @Test func mayBePressedWithoutAsking() {
        for label in ["Reject all", "Decline", "Alle ablehnen", "Nur notwendige Cookies"] { #expect(!CoworkerCaution.asks(label), "\(label)") }
    }
    @Test func neverAcceptsAndNeverGuesses() {
        #expect(OrbitBanner.refusal(on: page("We use cookies", ["Accept all", "Settings"])) == nil, "No plain no: it stays for the person")
        #expect(OrbitBanner.refusal(on: page("We use cookies", ["Accept all", "Reject and subscribe"])) == nil)
        #expect(OrbitBanner.refusal(on: page("Anna invites you to dinner", ["Accept", "Decline"])) == nil, "An invitation is not a cookie notice")
        #expect(OrbitBanner.refusal(on: page("Our cookie recipes", ["Decline"])) == nil)
        #expect(OrbitBanner.refusal(on: page("We use cookies", ["Accept all", "Reject all"], url: nil)) == nil)
    }
}
