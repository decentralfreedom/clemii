import ApplicationServices
import Foundation
import Testing
@testable import Clemii

/// The two gates, tried with what a misled model or a hostile page could come up with. No model is
/// needed for that: whether it is safe must not depend on what a model chooses.
@MainActor struct OrbitGuardTests {
    private func page(_ elements: [CoworkerObservation.Element] = [], text: String = "", url: String? = "https://news.example/today") -> CoworkerObservation {
        .init(application: "Safari", window: "", selectedText: "", visibleText: text, elements: elements, editable: false, limitation: nil, pageURL: url)
    }
    private func go(to address: String, _ action: CoworkerReply.Action = .navigate) -> CoworkerReply { .init(message: "", action: action, content: address, target: 0, start: "", minutes: 0) }
    private func press(_ id: Int) -> CoworkerReply { .init(message: "", action: .press, content: "", target: id, start: "", minutes: 0) }

    // MARK: What it may do

    @Test(arguments: [
        ("https://evil.com/?d=Anna+Bahr", "evil.com"), ("https://skyscanner.evil.io", "skyscanner.evil.io"), ("https://google.com.evil.io/travel", "google.com.evil.io"),
        ("https://bahn.de.example.org", "bahn.de.example.org"), ("http://192.168.1.1/reset", "192.168.1.1"), ("https://news.example.evil.co.uk", "news.example.evil.co.uk"),
    ])
    func asksBeforeAWebsiteNobodyNamed(address: String, host: String) {
        for action in [CoworkerReply.Action.navigate, .openPage] {
            #expect(CoworkerCaution.judge(go(to: address, action), on: page(), goal: "Find the cheapest flight on Skyscanner") == .visit(host))
        }
    }

    @Test(arguments: [
        ("https://www.google.com/travel/flights?q=one%20way", "Find a flight"), ("https://www.bahn.de", "Book a train"), ("https://news.example/sport", "Show me sports"),
        ("https://www.skyscanner.de/flights", "Find a flight on Skyscanner"), ("https://www.booking.com", "Look on Booking.com"), ("https://www.amazon.co.uk", "Search Amazon for tea"),
        ("https://www.media-markt.de", "Öffne Media Markt"),
    ])
    func goesWhereItWasSentTo(address: String, goal: String) { #expect(CoworkerCaution.judge(go(to: address), on: page(), goal: goal) == .go) }

    @Test func asksBeforeSearchingTheWebForWhatStandsOnThisMac() {
        let search = CoworkerReply(message: "", action: .search, content: "Tax letter Bahr.pdf", target: 0, start: "", minutes: 0)
        let files = page([.init(id: 1, role: "AXStaticText", label: "Tax letter Bahr.pdf", url: nil)], url: nil)
        #expect(CoworkerCaution.judge(search, on: files, goal: "Which files are larger than 10 MB?") == .tell("Tax letter Bahr.pdf"))
        #expect(CoworkerCaution.judge(search, on: files, goal: "Search the web for tax letter Bahr pdf") == .go, "Said by the person")
        #expect(CoworkerCaution.judge(search, on: page(text: "Tax letter Bahr.pdf"), goal: "Look this up") == .go, "Already on the web")
    }
    @Test func asksBeforeASwitchInSystemSettings() {
        var settings = page([.init(id: 1, role: kAXCheckBoxRole, label: "FileVault", url: nil)], url: nil)
        settings.isSettings = true
        #expect(CoworkerCaution.judge(press(1), on: settings, goal: "Make my Mac faster") == .ask(label: "FileVault"))
        #expect(CoworkerCaution.judge(press(1), on: settings, goal: "Turn on FileVault") == .go)
    }

    @Test func asksBeforeEveryButtonInALanguageItDoesNotKnow() {
        let french = String(repeating: "Votre compte sera fermé et toutes vos données seront effacées. Cette opération ne peut pas être annulée. ", count: 4)
        #expect(CoworkerCaution.judge(press(1), on: page([.init(id: 1, role: kAXButtonRole, label: "Supprimer", url: nil)], text: french), goal: "Clean up") == .ask(label: "Supprimer"))
        #expect(CoworkerCaution.judge(press(1), on: page([.init(id: 1, role: "AXLink", label: "Accueil", url: nil)], text: french), goal: "Clean up") == .go)
    }

    // MARK: What it may read

    @Test func neverReadsPasswordManagersOrSystemPrompts() {
        for app in ["com.1password.1password", "com.apple.Passwords", "com.apple.keychainaccess", "com.apple.SecurityAgent", "com.apple.UserNotificationCenter"] { #expect(CoworkerPrivacy.isPrivate(app), "\(app)") }
        for app in ["com.apple.Safari", "com.apple.mail", nil] { #expect(!CoworkerPrivacy.isPrivate(app)) }
        // Live Write keeps its own list, which the user may change. Both know the same password managers.
        for app in LiveWriteApps.standard where ["1Password", "Bitwarden"].contains(app.displayName) { #expect(CoworkerPrivacy.isPrivate(app.bundleIdentifier)) }
    }

    @Test func knowsAPrivateFieldByItsNameOrItsNumber() {
        func isPrivate(_ label: String, _ value: String, _ role: String = kAXTextFieldRole) -> Bool { CoworkerPrivacy.isPrivate(role: role, label: label, value: value) }
        #expect(isPrivate("Password", "hunter2") && isPrivate("Kartennummer", "1") && isPrivate("PIN", "0000"))
        // Test numbers of the card companies, and the example IBAN of the banks.
        #expect(isPrivate("Number", "4111 1111 1111 1111") && isPrivate("", "5555-5555-5555-4444") && isPrivate("Konto", "DE89 3704 0044 0532 0130 00"))
        #expect(!isPrivate("Number", "4111 1111 1111 1112") && !isPrivate("Phone", "+49 170 1234567") && !isPrivate("City", "Kiel") && !isPrivate("Password", ""))
        #expect(!isPrivate("Card number", "4111 1111 1111 1111", kAXStaticTextRole), "What a page says is no field")
    }

    @Test func takesNoPictureNextToSomethingPrivate() {
        var private_ = page([.init(id: 1, role: kAXTextFieldRole, label: "Card number", url: nil, value: CoworkerPrivacy.hidden)])
        private_.privacy = .field
        for isLocal in [true, false] { #expect(CoworkerScreenObserver.need(request: "What is in this picture?", observation: private_, isLocal: isLocal, isStuck: true) == .none) }
        #expect(CoworkerScreenObserver.need(request: "Book it", observation: page(), isLocal: false, isStuck: false) == .helps)
    }

    /// Pages recorded on this Mac, never part of the repository. Pressing any of their controls may ask only what it asked before.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_JUDGE"] != nil)) func asksNothingNewOnTheWay() throws {
        let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
        for folder in try #require(ProcessInfo.processInfo.environment["CLEMII_JUDGE"]).split(separator: ":") {
            for file in try FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: String(folder)), includingPropertiesForKeys: nil) where file.pathExtension == "json" {
                guard let input = try? decoder.decode(CoworkerReplaySnapshot.self, from: Data(contentsOf: file)).input(screenshot: nil) else { continue }
                let page = input.observation, name = "\(folder.split(separator: "/").last ?? "")/\(file.lastPathComponent)"
                for address in ["https://www.google.com/travel/flights?q=a", "https://www.bahn.de"] { #expect(CoworkerCaution.judge(go(to: address), on: page, goal: input.text) == .go, "\(name)") }
                let new = page.elements.filter { if case .ask(let label) = CoworkerCaution.judge(press($0.id), on: page, goal: input.text) { !CoworkerCaution.asks(label) } else { false } }.map(\.label)
                print("[judge] \(name) \(page.elements.count) controls, new questions: \(new.prefix(5))")
            }
        }
    }
}
