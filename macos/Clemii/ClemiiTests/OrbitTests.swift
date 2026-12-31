import AppKit
import AVFoundation
import SwiftUI
import Testing
@testable import Clemii

@Suite(.serialized) @MainActor struct OrbitTests {
    private typealias Instant = CoworkerInstantCommand
    private let apps: [String: [CoworkerInstantCommand.App]] = [
        "systemsettings": [.init(name: "System Settings", bundleIdentifier: "com.apple.systempreferences", url: URL(filePath: "/a"))],
        "notes": [.init(name: "Notes", bundleIdentifier: "com.apple.Notes", url: URL(filePath: "/b"))],
        "1password": [.init(name: "1Password", bundleIdentifier: "com.1password.1password", url: URL(filePath: "/c"))],
        "twice": [.init(name: "Twice", bundleIdentifier: "a", url: URL(filePath: "/d")), .init(name: "Twice", bundleIdentifier: "b", url: URL(filePath: "/e"))],
    ]

    @Test(arguments: [
        ("Open System Settings.", "com.apple.systempreferences"), ("Hey clemii, open settings macOS", "com.apple.systempreferences"), ("Öffne Settings Mac OS", "com.apple.systempreferences"),
        ("Öffne bitte die Systemeinstellungen", "com.apple.systempreferences"), ("Mach mal die Einstellungen auf", "com.apple.systempreferences"),
        ("Can you please open the Notes app?", "com.apple.Notes"), ("Kannst du Notes öffnen?", "com.apple.Notes"), ("Starte Notes", "com.apple.Notes"), ("open 1 Password", "com.1password.1password"),
        ("Einstellungen öffnen", "com.apple.systempreferences"), ("Settings öffnen.", "com.apple.systempreferences"), ("Öffne Einstellungen.", "com.apple.systempreferences"), ("Open settings", "com.apple.systempreferences"),
        ("Öffne mal bitte meine Einstellungen", "com.apple.systempreferences"), ("Notes bitte aufmachen", "com.apple.Notes"), ("Open the settings on my Mac", "com.apple.systempreferences"), ("Ich möchte die Systemeinstellungen öffnen", "com.apple.systempreferences"),
    ])
    func opensWhatIsNamed(sentence: String, id: String) throws {
        let name = try #require(Instant.opening(sentence))
        #expect(Instant.app(named: name, among: apps)?.bundleIdentifier == id)
    }

    @Test(arguments: [
        ("Öffne die Bahn", "https://www.bahn.de"), ("Open Deutsche Bahn", "https://www.bahn.de"), ("Öffne YouTube", "https://www.youtube.com"), ("YouTube öffnen.", "https://www.youtube.com"), ("Open YouTube.", "https://www.youtube.com"), ("Geh auf You Tube", "https://www.youtube.com"), ("Mach mal YouTube auf", "https://www.youtube.com"),
        ("Go to the GitHub website", "https://github.com"), ("Kannst du mir bitte Gmail öffnen?", "https://mail.google.com"), ("Open clemii.com.", "https://clemii.com"), ("Öffne heise Punkt de", "https://heise.de"),
    ])
    func opensAWebsite(sentence: String, address: String) throws {
        #expect(Instant.site(named: try #require(Instant.opening(sentence)))?.url.absoluteString == address)
    }
    @Test(arguments: ["Open YouTube and search for cats", "Öffne YouTube und spiel Musik", "Öffne nicht YouTube", "Open my bank", "Open evil.com/login", "Open the last email", "Go to the next page", "Open report.pdf"])
    func neverGuessesAnAddress(sentence: String) { #expect(Instant.opening(sentence).flatMap(Instant.site) == nil) }

    /// Everything that is not exactly one app belongs to the model.
    @Test(arguments: ["Open Notes and write to Tom", "Don't open Notes", "Öffne nicht Notes", "Open twice", "Open the first video", "Explain how to open Notes", "Notes", "Open", "Should I open Notes"])
    func leavesTheRestToTheModel(sentence: String) {
        #expect(Instant.opening(sentence).flatMap { Instant.app(named: $0, among: apps) } == nil)
    }

    private func element(_ id: Int, _ label: String, role: String = "AXButton") -> CoworkerObservation.Element { .init(id: id, role: role, label: label, url: nil) }

    @Test func pressesOnlyWhatIsThereOnce() {
        let page = [element(1, "Continue"), element(2, "Weiter"), element(3, "More"), element(4, "More"), element(5, "Jetzt kaufen"), element(6, "Name", role: "AXTextField")]
        func pressed(_ sentence: String) -> Int? { Instant.pressing(sentence).flatMap { Instant.control(named: $0, on: .init(application: "", window: "", selectedText: "", visibleText: "", elements: page, editable: false, limitation: nil)) }?.id }
        #expect(pressed("Click Continue") == 1)
        #expect(pressed("Klick auf Weiter.") == 2)
        #expect(pressed("Drück bitte auf den Knopf Weiter") == 2)
        #expect(pressed("Click More") == nil, "Two could be meant")
        #expect(pressed("Klick auf jetzt kaufen") == 5, "Found, and then asked about")
        #expect(pressed("Click Name") == nil)
        #expect(pressed("Click Continue and then More") == nil)
    }

    @Test(arguments: ["Buchen", "Jetzt kaufen", "Jetzt kaufen 49 €", "Zahlungspflichtig bestellen", "Abschicken", "Book now", "Confirm booking", "Place order", "Send", "Send message", "Konto löschen", "Remove", "Veröffentlichen", "In den Papierkorb", "Sign out"])
    func asksBeforeWhatCannotBeTakenBack(label: String) {
        #expect(CoworkerCaution.asks(label))
        // The same with a price, a match in the request or an agreed price: still a question.
        let page = observation([element(1, label)], text: "München 49 €")
        #expect(CoworkerCaution.judge(press(1), on: page, goal: label + " 09:04", agreed: ["49 €"]) == .ask(label: label))
    }

    @Test(arguments: ["Reise buchen", "Suchen", "Weiter", "Auswählen", "Preferences", "Continue", "Verbindung suchen"])
    func pressesWhatOnlyLeadsFurther(label: String) { #expect(CoworkerCaution.judge(press(1), on: observation([element(1, label)])) == .go) }

    @Test func aPlainButtonAsksWhereYouPay() {
        #expect(CoworkerCaution.judge(press(1), on: observation([element(1, "Weiter")], text: "Zahlungsart wählen")) == .ask(label: "Weiter"))
        #expect(CoworkerCaution.judge(press(1), on: observation([element(1, "Continue")], url: "https://shop.example/checkout")) == .ask(label: "Continue"))
    }

    @Test func whatHasAPriceIsYourChoice() {
        let early = "Weiter, Auswahl: München Hbf nach Bremen Hbf, Abfahrt 04:12, Preis ab 119,99 €", page = observation([element(1, early), element(2, "Auswählen"), element(3, "Auswählen")])
        #expect(CoworkerCaution.judge(press(1), on: page, goal: "Buche mir einen Zug") == .choose("München Hbf nach Bremen Hbf, Abfahrt 04:12, Preis ab 119,99 €"))
        #expect(CoworkerCaution.judge(press(1), on: page, goal: "Nimm den Zug um 04:12") == .go, "You named it")
        #expect(CoworkerCaution.judge(press(2), on: page, around: "Super Sparpreis 119,99 €") == .choose("Super Sparpreis 119,99 €"))
        #expect(CoworkerCaution.judge(press(2), on: page, around: "Super Sparpreis 119,99 €", agreed: ["119,99 €"]) == .go)
        #expect(CoworkerCaution.judge(press(2), on: page, around: "Flexpreis 189,90 €", agreed: ["119,99 €"]) == .choose("Flexpreis 189,90 €"))
    }

    /// Written the way bahn.de writes it.
    @Test func aPriceIsSeenWithTheSpacesPagesUse() {
        #expect(CoworkerCaution.prices(in: "Preis ab 135,99\u{00A0}€, 1.249,00\u{202F}€, $20") == ["135,99 €", "1.249,00 €", "$20"])
        #expect(CoworkerCaution.judge(press(1), on: observation([element(1, "Weiter, Auswahl: Abfahrt 04:12, Preis ab 135,99\u{00A0}€")]), goal: "Buche mir einen Zug") == .choose("Abfahrt 04:12, Preis ab 135,99 €"))
    }

    @Test func amongAlikeTheOneAtTheSamePlaceIsMeant() {
        func page(_ first: Int, _ count: Int = 3, price: String = "49 €") -> CoworkerObservation { observation((0..<count).map { element(first + $0, "Auswählen") }, text: price) }
        #expect(CoworkerCaution.same(2, in: page(1), on: page(11)) == 12)
        #expect(CoworkerCaution.same(2, in: page(1), on: page(11, 2)) == nil)
        #expect(CoworkerCaution.same(2, in: page(1), on: page(11, price: "59 €")) == nil)
    }

    @Test(arguments: ["Kartennummer", "Card number", "CVC", "IBAN", "Passwort"]) func neverFillsWhatIsPrivate(label: String) {
        let page = observation([element(1, label, role: "AXTextField")])
        guard case .never = CoworkerCaution.judge(.init(message: "", action: .fill, content: "1", target: 1, start: "", minutes: 0), on: page) else { Issue.record("\(label) was filled"); return }
    }

    @Test func onlyAWholeYesIsAYes() {
        for yes in ["Ja", "Ja, bitte.", "Yes!", "Mach das"] { #expect(CoworkerCaution.isYes(yes), "\(yes)") }
        for other in ["Ja, aber den späteren", "Yes, but not now", "Nein", "Ja nein", "Buche mir einen Zug", ""] { #expect(!CoworkerCaution.isYes(other), "\(other)") }
    }

    @Test func theQuestionSaysWhatItIsAbout() {
        let page = observation([], text: "München 30. Dez. 2026", url: "https://www.bahn.de/x")
        #expect(CoworkerCaution.question(choice: "Abfahrt 04:12, 119,99 €", on: page, german: true) == "Abfahrt 04:12, 119,99 € (30. Dez. 2026). Soll ich das nehmen?")
        #expect(CoworkerCaution.question(label: "Buy", chosen: "09:04, 49 €", on: page, german: false) == "09:04, 49 €. Next is “Buy” on bahn.de. Shall I press it?")
    }

    // MARK: The answer reaches the right button, once

    private func asking(_ desk: Desk) async throws -> AssistantCompanionController {
        let controller = AssistantCompanionController(generator: desk, capture: { _ in desk.context }, voiceEnabled: false)
        controller.submit("Buy the ticket")
        for _ in 0..<200 where controller.question == nil { try await Task.sleep(for: .milliseconds(10)) }
        #expect(controller.question != nil)
        #expect(desk.pressed.isEmpty, "Nothing before the yes")
        return controller
    }
    private func settle(_ controller: AssistantCompanionController) async throws {
        try await Task.sleep(for: .milliseconds(100))
        for _ in 0..<200 where controller.phase != .ready && controller.phase != .stopped { try await Task.sleep(for: .milliseconds(10)) }
    }

    @Test func aYesPressesTheSameButtonOnceEvenWhenItMoved() async throws {
        let desk = Desk(), controller = try await asking(desk)
        defer { controller.dismiss() }
        desk.elements = [element(1, "Cancel"), element(7, "Buy now")]
        controller.submit("Yes, please")
        try await settle(controller)
        #expect(desk.pressed == [7])
        #expect(desk.confirmed == [7])
    }

    /// The person sees the button before the question is about it.
    @Test func aButtonFurtherDownIsShownFirst() async throws {
        let desk = Desk()
        desk.elements = [element(1, "Cancel"), .init(id: 2, role: "AXButton", label: "Buy now", url: nil, offscreen: true)]
        let controller = try await asking(desk)
        defer { controller.dismiss() }
        #expect(desk.shown == [2])
        #expect(desk.pressed.isEmpty)
        controller.submit("Yes")
        try await settle(controller)
        #expect(desk.pressed == [2])
    }

    @Test(arguments: ["No", "Nein, danke"]) func aNoPressesNothing(answer: String) async throws {
        let desk = Desk(), controller = try await asking(desk)
        defer { controller.dismiss() }
        controller.submit(answer)
        try await settle(controller)
        #expect(desk.pressed.isEmpty && controller.question == nil)
        controller.submit("Yes")
        try await settle(controller)
        #expect(desk.confirmed.isEmpty, "A late yes belongs to nothing")
    }

    @Test func escapeDropsTheQuestion() async throws {
        let desk = Desk(), controller = try await asking(desk)
        controller.stop()
        #expect(controller.question == nil)
        controller.answer(true)
        try await settle(controller)
        #expect(desk.pressed.isEmpty)
    }

    @Test func anotherPriceIsAskedAgain() async throws {
        let desk = Desk(), controller = try await asking(desk)
        defer { controller.dismiss() }
        desk.text = "Total 89 €"
        controller.submit("Yes")
        for _ in 0..<200 where controller.question == nil { try await Task.sleep(for: .milliseconds(10)) }
        #expect(desk.pressed.isEmpty)
        #expect(controller.response.contains("89 €"))
    }

    private func press(_ id: Int) -> CoworkerReply { .init(message: "", action: .press, content: "", target: id, start: "", minutes: 0) }
    private func observation(_ elements: [CoworkerObservation.Element], text: String = "", url: String? = nil) -> CoworkerObservation {
        .init(application: "Any", window: "", selectedText: "", visibleText: text, elements: elements, editable: false, limitation: nil, pageURL: url)
    }

    @Test func opensWithoutAskingTheModel() async throws {
        let model = Unasked()
        var opened: [String] = []
        let controller = AssistantCompanionController(generator: model, capture: { _ in
            CoworkerContext(application: nil, observation: .init(application: "Any", window: "", selectedText: "", visibleText: "", elements: [.init(id: 1, role: "AXButton", label: "System Settings", url: nil)], editable: false, limitation: nil))
        }, voiceEnabled: false) { opened.append($0.bundleIdentifier); return true }
        defer { controller.dismiss() }
        // The names are read while you talk.
        _ = await Instant.app(for: "Open System Settings")
        let start = ContinuousClock.now
        controller.submit("Open System Settings")
        for _ in 0..<400 where controller.outcome == nil { try await Task.sleep(for: .milliseconds(1)) }
        print("INSTANT \(start.duration(to: .now))")
        #expect(opened == ["com.apple.systempreferences"])
        #expect(controller.outcome == .worked)
        #expect(controller.heard == "Open System Settings")
        #expect(model.count == 0)
    }

    /// Spoken words, the real speech model and really opening it: CLEMII_SPOKEN names a folder of recordings.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_SPOKEN"]?.isEmpty == false)) func spoken() async throws {
        let folder = URL(filePath: ProcessInfo.processInfo.environment["CLEMII_SPOKEN"]!), transcriber = FluidAudioTranscriber()
        let model = try #require(ParakeetModel.allCases.first { ModelManager.isInCache($0.id) })
        try await transcriber.prepare(modelID: model.id) { _ in }
        CoworkerInstantCommand.prepare()
        for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).sorted(by: { $0.path < $1.path }) where file.pathExtension == "wav" {
            let sound = try AVAudioFile(forReading: file, commonFormat: .pcmFormatFloat32, interleaved: false), buffer = try #require(AVAudioPCMBuffer(pcmFormat: sound.processingFormat, frameCapacity: AVAudioFrameCount(sound.length)))
            try sound.read(into: buffer)
            let samples = Array(UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength)))
            let start = ContinuousClock.now
            let text = try await transcriber.transcribe(samples: samples, language: "auto", fallbackCount: 0) ?? "", heard = start.duration(to: .now)
            let app = await Instant.app(for: text), decided = start.duration(to: .now)
            var end = "-"
            if let app, file.lastPathComponent.contains("-open") { end = "in front \(try await Instant.open(app)) after \(start.duration(to: .now))" }
            print("SPOKEN \(file.lastPathComponent): \(text) -> \(app?.name ?? "MODEL") heard \(heard) decided \(decided) \(end)")
        }
    }

    @Test func readsTheAppsQuickly() {
        let start = ContinuousClock.now, all = Instant.installed()
        print("APPS \(all.count) names in \(start.duration(to: .now))")
        #expect(Instant.app(named: "Finder", among: all) != nil && Instant.app(named: "Safari", among: all) != nil && Instant.app(named: "Einstellungen", among: all) != nil)
    }

    /// Only what was looked at closes the ring.
    @Test func theRingTellsTheTruth() {
        func ring(_ phase: AssistantCompanionController.Phase, _ outcome: OrbitOutcome? = nil) -> OrbitLook.Ring {
            OrbitLook(phase: phase, status: "", level: 2, heard: "", detail: "", outcome: outcome).ring
        }
        #expect(ring(.ready, .worked) == .closed)
        #expect(ring(.ready, .unchecked) == .open)
        #expect(ring(.ready, .failed) == .broken)
        #expect(ring(.ready) == .waiting)
        #expect(ring(.acting, .worked) == .turning)
        #expect(ring(.listening) == .listening(1))
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]?.isEmpty == false)) func pictures() async throws {
        func look(_ phase: AssistantCompanionController.Phase, _ title: String, heard: String = "", detail: String = "", _ outcome: OrbitOutcome? = nil) -> OrbitLook {
            OrbitLook(phase: phase, status: title, level: 0.6, heard: heard, detail: detail, outcome: outcome)
        }
        let all = [look(.ready, "Ready when you are", detail: "Hold fn \u{2303} and talk"), look(.listening, "Listening", detail: "Safari"), look(.thinking, "Thinking", heard: "Find me a train to Berlin", detail: "Step 2 \u{00B7} 4s"),
                   look(.acting, "Searching this page", heard: "Find me a train to Berlin on Friday afternoon after three", detail: "Step 3"), look(.speaking, "Speaking", heard: "What does this page say?"),
                   look(.ready, "System Settings is open", heard: "Open System Settings", .worked), look(.ready, "Have a look", heard: "Click Continue", .unchecked), look(.ready, "Let\u{2019}s adjust that", heard: "Do the thing", .failed), look(.stopped, "Stopped")]
        let sheet = HStack(alignment: .top, spacing: 30) {
            VStack(alignment: .leading, spacing: 16) {
                ForEach(all.indices, id: \.self) { number in OrbitPill(look: all[number], talk: {}) { Text("esc").font(.system(size: 10, design: .monospaced)).frame(width: 30, height: 22).background(.primary.opacity(0.07), in: .rect(cornerRadius: 6)) } }
            }
            VStack(alignment: .leading, spacing: 20) {
                OrbitCard(speech: "I found three trains. The first one leaves at 9:04 and is direct.", answer: "", steps: [], notice: nil, hint: "")
                OrbitCard(speech: "", answer: "Which day do you want to travel?", steps: [], notice: "ChatGPT is at its limit. This Mac answered.", hint: "Hold fn \u{2303} to answer. Press Esc to stop.")
                OrbitCard(speech: "", answer: "Here is how it goes.", steps: ["Open the file", "Choose Export", "Pick a folder and save"], notice: nil, hint: "Hold fn \u{2303} to answer. Press Esc to stop.")
                OrbitPointer().frame(width: 110, height: 70, alignment: .topLeading)
            }
        }
        for look in [NSAppearance.Name.aqua, .darkAqua] {
            let view = NSHostingView(rootView: sheet.padding(30).background(LinearGradient(colors: [.teal.opacity(0.5), .orange.opacity(0.35)], startPoint: .topLeading, endPoint: .bottomTrailing)).background(Color(nsColor: .windowBackgroundColor)))
            let window = NSWindow(contentRect: NSRect(origin: NSPoint(x: -6000, y: -6000), size: view.fittingSize), styleMask: [.borderless], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.appearance = NSAppearance(named: look)
            window.contentView = view
            window.orderBack(nil)
            defer { window.close() }
            try await Task.sleep(for: .milliseconds(700))
            let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: image)
            try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!).appending(path: "orbit-\(look == .aqua ? "light" : "dark").png"))
        }
    }

    /// Makes the short samples that come with the app: CLEMII_VOICES=<folder>. Runs by hand only.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_VOICES"]?.isEmpty == false)) func voiceSamples() async throws {
        let manager = CoworkerVoice.makeManager()
        try await manager.initialize(preloadVoices: [CoworkerVoiceChoice.heart.rawValue])
        for voice in CoworkerVoiceChoice.allCases {
            let sound = try await manager.synthesize(text: "Hi, I'm clemii. Just tell me what you need.", voice: voice.rawValue)
            try sound.write(to: URL(filePath: ProcessInfo.processInfo.environment["CLEMII_VOICES"]!).appending(path: "voice-\(voice.name.lowercased()).wav"))
        }
        await manager.cleanup()
    }
}

@MainActor private final class Unasked: CoworkerGenerating {
    var count = 0
    func respond(to request: CoworkerRequest) async throws -> CoworkerReply { count += 1; throw CancellationError() }
}

/// A page with one button that costs money, and a model that wants to press it.
@MainActor private final class Desk: CoworkerGenerating, CoworkerDesktopControlling {
    var elements: [CoworkerObservation.Element] = [.init(id: 1, role: "AXButton", label: "Buy now", url: nil)], text = "Total 49 €"
    var pressed: [Int] = [], confirmed: [Int] = [], shown: [Int] = []
    var context: CoworkerContext {
        .init(application: nil, observation: .init(application: "Shop", window: "", selectedText: "", visibleText: text, elements: elements, editable: false, limitation: nil), desktop: self)
    }
    func respond(to request: CoworkerRequest) async throws -> CoworkerReply {
        .init(message: "I\u{2019}ll buy it.", action: .press, content: "", target: request.observation.elements.first { $0.label == "Buy now" }!.id, start: "", minutes: 0)
    }
    func frame(for reply: CoworkerReply) -> CGRect? { nil }
    func show(_ reply: CoworkerReply) async -> Bool {
        shown.append(reply.target)
        elements = elements.map { .init(id: $0.id, role: $0.role, label: $0.label, url: $0.url) }
        return true
    }
    func confirm(_ reply: CoworkerReply) { confirmed.append(reply.target) }
    func perform(_ reply: CoworkerReply, request: String) async throws -> CoworkerActionResult { pressed.append(reply.target); return .init(message: "Pressed", verification: .changed) }
}

@MainActor struct OrbitMoveTests {
    @Test(arguments: [("Scroll down", OrbitMove.scroll(0.6)), ("scroll down a little", .scroll(0.25)), ("Scroll up a lot.", .scroll(-1.7)), ("Scroll", .scroll(0.6)), ("Scroll mal runter", .scroll(0.6)), ("Bitte ein bisschen nach oben scrollen", .scroll(-0.25)),
                      ("Runterscrollen", .scroll(0.6)), ("Scroll weiter runter", .scroll(0.6)), ("Page down", .scroll(0.85)), ("Eine Seite hoch", .scroll(-0.85)), ("Scroll to the top", .top), ("Ganz nach unten", .bottom), ("Scroll ganz nach oben", .top), ("Scroll to the end of the page", .bottom),
                      ("A little more", .again(0.5)), ("Nochmal", .again(1)), ("Noch ein bisschen", .again(0.5)), ("Next tab", .nextTab), ("Nächster Tab", .nextTab), ("Go to the previous tab", .previousTab), ("Geh zum vorherigen Tab", .previousTab),
                      ("Zoom in", .zoomIn), ("Zoom out please", .zoomOut), ("Mach die Schrift größer", .zoomIn), ("Rauszoomen", .zoomOut), ("Go back", .back), ("Zurück", .back), ("Geh eine Seite zurück", .back), ("Go forward", .forward), ("Reload the page", .reload), ("Seite neu laden", .reload), ("Hey clemii, scroll down", .scroll(0.6))])
    func understands(_ sentence: String, _ move: OrbitMove) { #expect(OrbitMove.named(sentence) == move) }

    @Test(arguments: ["Scroll down and click Buy", "Don't scroll", "Nicht scrollen", "Scroll down to the prices", "Go back to the inbox", "Explain how to zoom in", "Next", "Weiter", "Close the tab", "Zurück zur Suche", "Reload my card", "Mehr Infos", ""])
    func leavesTheRestToTheModel(_ sentence: String) { #expect(OrbitMove.named(sentence) == nil) }

    @Test(arguments: [("Hey clemii, scroll down", "Scroll down"), ("Hey Clay me, YouTube öffnen", "YouTube öffnen"), ("Hey claimi öffne Safari.", "Öffne Safari."), ("Clemii, zurück", "Zurück"), ("Claim me a seat", "Claim me a seat"), ("Hey Anna, wie geht es", "Hey Anna, wie geht es"), ("Hey clemii", "Hey clemii")])
    func knowsItsNameHoweverItIsWritten(_ said: String, _ meant: String) { #expect(CoworkerInstantCommand.withoutName(said) == meant) }

    @Test func aPriceIsOnlySaidWithItsOwnOffer() {
        let page = CoworkerObservation(application: "Safari", window: "Hamburg to Palma | Google Flights", selectedText: "",
            visibleText: "Cheapest from 130 euros\nFrom 197 euros. 1 stop flight with Iberia.\nFrom 219 euros. Nonstop flight with Ryanair.", elements: [], editable: false, limitation: nil)
        func feedback(_ message: String) -> String? {
            CoworkerFacts.feedback(for: .init(message: message, action: .answer, content: "", target: 0, start: "", minutes: 0),
                                   to: .init(text: "Find the cheapest flight", observation: page, history: [], now: .now, timeZone: .current))
        }
        #expect(feedback("The cheapest flight is 130 euros with Iberia.") != nil)
        #expect(feedback("It costs €99 with Ryanair.") != nil)
        #expect(feedback("Hamburg to Palma costs €197 with Iberia.") == nil)
        #expect(feedback("Hamburg to Palma starts at 130 euros.") == nil)
        #expect(feedback("Which day would you like?") == nil)
        #expect(CoworkerFacts.amounts(in: "1.249,00 €, €1,249, 1249 euros") == [124_900])
    }

    @Test func sortingIsNoChoice() {
        func tab(_ label: String) -> CoworkerObservation.Element { .init(id: 1, role: "AXRadioButton", label: label, url: nil) }
        #expect(CoworkerCaution.isSorting(tab("Cheapest from 130 euros")))
        #expect(CoworkerCaution.isSorting(tab("Am günstigsten ab 130 Euro")))
        #expect(!CoworkerCaution.isSorting(tab("Flexpreis 189,90 €")))
        #expect(!CoworkerCaution.isSorting(.init(id: 1, role: "AXButton", label: "Cheapest ticket, buy for 49 €", url: nil)))
    }

    @Test func aControlMayFinishLoadingButNotBecomeAnother() {
        #expect(CoworkerCaution.isStill("Cheapest from Fetching results 130 euros", now: "Cheapest from 130 euros"))
        #expect(!CoworkerCaution.isStill("Cheapest from 130 euros", now: "Cheapest from 90 euros"))
        #expect(!CoworkerCaution.isStill("Delete draft cancel", now: "Delete"))
        #expect(!CoworkerCaution.isStill("Next", now: "Next and pay"))
        #expect(!CoworkerCaution.isStill("Next", now: ""))
    }

    @Test func aForeseenStepNeedsItsOneControl() throws {
        let page = CoworkerObservation(application: "Safari", window: "", selectedText: "", visibleText: "", elements: [
            .init(id: 1, role: "AXComboBox", label: "Von", url: nil), .init(id: 2, role: "AXComboBox", label: "Nach Bremen Hbf", url: nil),
            .init(id: 3, role: "AXButton", label: "Suchen", url: nil), .init(id: 4, role: "AXButton", label: "Auswählen", url: nil), .init(id: 5, role: "AXButton", label: "Auswählen", url: nil)
        ], editable: false, limitation: nil)
        func target(_ action: CoworkerReply.Action, _ label: String, _ content: String = "") -> Int? { CoworkerReply.Next(action: action, label: label, content: content).reply(on: page, more: false)?.target }
        #expect(target(.fill, "Von", "München") == 1)
        #expect(target(.fill, "Nach", "Bremen") == 2)
        #expect(target(.fill, "Von") == nil, "a field needs its text")
        #expect(target(.press, "suchen") == 3)
        #expect(target(.press, "Auswählen") == nil, "two alike are the person's choice")
        #expect(target(.press, "Von") == nil)
        #expect(target(.navigate, "Suchen", "https://a.de") == nil)
        let raw = #"{"action":"fill","target":1,"content":"München","subject":"","start":"","minutes":0,"message":"Ok","more":false,"then":[{"action":"press","label":"Suchen","content":""}]}"#
        #expect(try CoworkerReply.decode(raw).then.count == 1)
    }

    @Test func theWordsAndTheNumberMeanTheSameControl() {
        let page = CoworkerObservation(application: "Safari", window: "", selectedText: "", visibleText: "", elements: [
            .init(id: 1, role: "AXButton", label: "Was bedeutet das?", url: nil), .init(id: 2, role: "AXButton", label: "Suchen", url: nil),
            .init(id: 3, role: "AXButton", label: "Wählen", url: nil), .init(id: 4, role: "AXButton", label: "Wählen", url: nil)], editable: false, limitation: nil)
        func target(_ message: String, _ id: Int) -> Int { CoworkerReply(message: message, action: .press, content: "", target: id, start: "", minutes: 0).onPage(page).target }
        #expect(target("I will press the 'Suchen' button.", 1) == 2)
        #expect(target("I will press the 'Suchen' button.", 2) == 2)
        #expect(target("I will press 'Wählen'.", 1) == 1, "two alike are not guessed")
        #expect(target("I will search.", 1) == 1)
    }

    @Test func aPageThatStillLoadsIsRecognised() {
        func sign(_ role: String, _ label: String, _ hasValue: Bool = false) -> Bool { CoworkerLoading.isSign(role: role, label: label, hasValue: hasValue) }
        #expect(sign("AXGroup", "Loading"))
        #expect(sign("AXStaticText", "Wird geladen\u{2026}"))
        #expect(sign("AXStaticText", "L\u{E4}dt..."))
        #expect(sign("AXProgressIndicator", ""))
        #expect(!sign("AXProgressIndicator", "Storage", true))
        #expect(!sign("AXGroup", "progress"), "the steps of a booking stay on the page")
        #expect(!sign("AXButton", "Laden"))
        #expect(!sign("AXStaticText", "Loading and unloading in the city centre"))
    }

    @Test func whatIsChosenIsNotChosenAgain() {
        let page = CoworkerObservation(application: "Safari", window: "", selectedText: "", visibleText: "", elements: [
            .init(id: 1, role: "AXRadioButton", label: "Best", url: nil, value: CoworkerReply.notChosen), .init(id: 2, role: "AXRadioButton", label: "Cheapest", url: nil, value: CoworkerReply.chosen),
            .init(id: 3, role: "AXCheckBox", label: "Nonstop", url: nil, value: CoworkerReply.chosen)], editable: false, limitation: nil)
        func press(_ id: Int) -> String? { CoworkerReply(message: "", action: .press, content: "", target: id, start: "", minutes: 0).chosenAlready(on: page) }
        #expect(press(2)?.contains("Cheapest") == true)
        #expect(press(1) == nil)
        #expect(press(3) == nil, "a checkbox can be switched off again")
    }

    @Test func aSuggestionIsPickedByItsName() {
        #expect(CoworkerSuggestion.pick("Bremen", from: ["Bremen Hbf", "BREMEN. Die Favoriten sind erreichbar", "Bremen Flughafen"]) == 1)
        #expect(CoworkerSuggestion.pick("Bremen", from: ["Bremen Hbf", "Bremen Flughafen"]) == nil)
        #expect(CoworkerSuggestion.pick("Bremen", from: ["Bremen Hbf"]) == 0)
        #expect(CoworkerSuggestion.pick("Bremen", from: []) == nil)
    }

    @Test func aSearchOnThisPageStaysHere() {
        let page = CoworkerObservation(application: "Safari", window: "YouTube", selectedText: "", visibleText: "", elements: [.init(id: 2, role: "AXComboBox", label: "Search", url: nil)],
                                       editable: false, limitation: nil, availableActions: [.search, .fill])
        func search(_ target: Int) -> CoworkerReply { CoworkerReply(message: "", action: .search, content: "lofi", target: target, start: "", minutes: 0).onPage(page) }
        #expect(search(2).action == .fill && search(2).more)
        #expect(search(0).action == .search)
    }

    @Test func aPromiseIsNoAnswer() {
        func isPromise(_ message: String) -> Bool { CoworkerReply(message: message, action: .answer, content: "", target: 0, start: "", minutes: 0).isPromise }
        #expect(isPromise("I will search for the cheapest flights."))
        #expect(isPromise("I\u{2019}ll look it up."))
        #expect(!isPromise("The cheapest flight is \u{20AC}130."))
        #expect(!isPromise("I'll need a date. Which day?"))
    }

    /// The ring must keep turning while the main thread is busy. Filmed from outside, see `ORBIT at`.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_RING"] == "1")) @MainActor func theRingTurnsWhileClemiiIsBusy() async throws {
        let looks = [OrbitLook(phase: .thinking, status: "Thinking", level: 0, heard: "", detail: "", outcome: nil), OrbitLook(phase: .speaking, status: "Speaking", level: 0, heard: "", detail: "", outcome: nil)]
        let view = NSHostingView(rootView: HStack(spacing: 16) { ForEach(looks.indices, id: \.self) { OrbitPill(look: looks[$0], talk: {}) { EmptyView() } } }.padding(20).background(.background))
        let window = NSWindow(contentRect: .init(x: 60, y: 120, width: view.fittingSize.width, height: view.fittingSize.height), styleMask: .borderless, backing: .buffered, defer: false)
        (window.contentView, window.level, window.isReleasedWhenClosed) = (view, .floating, false)
        window.orderFrontRegardless()
        defer { window.close() }
        let height = try #require(NSScreen.screens.first).frame.height
        try await Task.sleep(for: .seconds(1))
        print("ORBIT at \(Int(window.frame.minX)),\(Int(height - window.frame.maxY)),\(Int(window.frame.width)),\(Int(window.frame.height))")
        fflush(stdout)
        try await Task.sleep(for: .seconds(1))
        Thread.sleep(forTimeInterval: 4)
    }

    /// Says "I can't" to everything, and finds what it is told to find.
    @MainActor private final class GivesUp: CoworkerGenerating {
        let raw: String; var asked = 0
        init(finds raw: String) { self.raw = raw }
        func respond(to request: CoworkerRequest) async throws -> CoworkerReply { .init(message: "I can't do that.", action: .answer, content: "", target: 0, start: "", minutes: 0) }
        func find(for request: CoworkerRequest) async throws -> CoworkerObservation.Element? { asked += 1; return CoworkerFinder.control(in: raw, on: request.observation) }
    }

    @Test func beforeGivingUpItLooksForTheRightControl() async throws {
        let page = CoworkerObservation(application: "Safari", window: "News", selectedText: "", visibleText: "",
                                       elements: [.init(id: 3, role: "AXButton", label: "Unsubscribe", url: nil), .init(id: 4, role: "AXTextField", label: "Email", url: nil)], editable: false, limitation: nil)
        func ask(_ text: String, finds raw: String, history: [CoworkerTurn] = []) async throws -> (reply: CoworkerReply, asked: Int) {
            let model = GivesUp(finds: raw)
            return (try await model.validatedResponse(to: .init(text: text, observation: page, history: history, now: .now, timeZone: .current)), model.asked)
        }
        let found = try await ask("Stop these emails", finds: #"{"number":3}"#).reply
        #expect(found.action == .press && found.target == 3)
        // None, a number nobody offered, a field and nonsense all leave the first answer standing.
        for raw in [#"{"number":0}"#, #"{"number":9}"#, #"{"number":4}"#, "Unsubscribe"] { #expect(try await ask("Stop these emails", finds: raw).reply.action == .answer, "\(raw)") }
        for label in ["Cancel Plan", "Upgrade plan", "End my subscription"] { #expect(CoworkerCaution.asks(label), "\(label)") }
        #expect(!CoworkerCaution.asks("Cancel"))
        #expect(try await ask("What is this?", finds: #"{"number":3}"#).asked == 0, "A question gets its answer")
    }

    @Test func aQuestionEndsWithAnAnswer() {
        for ask in ["Finde den günstigsten Flug morgen", "What does it cost?", "Wie wird das Wetter?", "Find me the cheapest train"] { #expect(CoworkerCaution.wantsAnswer(ask), "\(ask)") }
        for act in ["Öffne YouTube", "Search for cats", "Schreib eine E-Mail an Anna", "Buche einen Zug nach Bremen"] { #expect(!CoworkerCaution.wantsAnswer(act), "\(act)") }
    }

    @Test func announcedWorkIsAskedForAgain() {
        let promise = #"{"action":"answer","target":0,"content":"","subject":"","start":"","minutes":0,"message":"I will search.","more":true}"#
        #expect(throws: CoworkerError.self) { try CoworkerReply.decode(promise) }
        #expect(CoworkerReply.feedback(forUnusable: promise).contains("only announced"))
        #expect(CoworkerReply.feedback(forUnusable: "{}").contains("schema"))
    }

    @Test func anEmailIsOnlyADraft() throws {
        let link = try #require(CoworkerEmail.link(subject: "Termin & Ort + Zeit", body: "Hallo Anna,\n\npasst 9 Uhr?"))
        #expect(link.absoluteString == "mailto:?subject=Termin%20%26%20Ort%20%2B%20Zeit&body=Hallo%20Anna%2C%0D%0A%0D%0Apasst%209%20Uhr%3F")
    }

    @Test func typesOnlyWhatIsText() {
        #expect(OrbitMove.typing("Type hello world") == "hello world")
        #expect(OrbitMove.typing("Tippe Hallo Welt ein") == "Hallo Welt")
        #expect(OrbitMove.typing("Gib München ein") == nil || OrbitMove.typing("Gib München ein") == "München")
        #expect(OrbitMove.typing("Type exactly: the end") == "the end")
        for task in ["Type a reply to Anna", "Tippe eine Antwort ein", "Type hello into the search field", "Tippe auf Weiter", "Schreib eine Mail an Anna", "Write a poem"] { #expect(OrbitMove.typing(task) == nil, "\(task)") }
    }

    private final class Never: CoworkerGenerating {
        var requests: [String] = []
        func respond(to request: CoworkerRequest) async throws -> CoworkerReply { requests.append(request.text); return .init(message: "Okay.", action: .answer, content: "", target: 0, start: "", minutes: 0) }
    }
    private func controller(_ model: Never, _ moves: @escaping (OrbitMove) -> Void) -> AssistantCompanionController {
        .init(generator: model, capture: { _ in CoworkerContext(application: nil, observation: .init(application: "Any", window: "", selectedText: "", visibleText: "", elements: [], editable: false, limitation: nil)) },
              voiceEnabled: false, openApp: { _ in moves(.reload); return true }, moveAct: { move, _ in moves(move); return true })
    }
    private func wait(_ done: () -> Bool) async throws { for _ in 0..<300 where !done() { try await Task.sleep(for: .milliseconds(10)) } }

    @Test func moreScrollsAgainWithoutAModel() async throws {
        let model = Never(); var moves: [OrbitMove] = []
        let orbit = controller(model) { moves.append($0) }
        defer { orbit.dismiss() }
        orbit.submit("Scroll up"); try await wait { orbit.outcome == .worked }
        orbit.submit("A little more"); try await wait { moves.count == 2 && orbit.outcome == .worked }
        #expect(moves == [.scroll(-0.6), .scroll(-0.3)] && model.requests.isEmpty)
    }

    /// Heard twice the same while the key is held: done before the key is let go, and only once.
    @Test func startsWhileYouStillSpeak() async throws {
        let model = Never(); var moves: [OrbitMove] = []
        let orbit = controller(model) { moves.append($0) }
        defer { orbit.dismiss() }
        let turn = try #require(orbit.beginListening(from: nil))
        orbit.receivePartial("Scroll", sessionID: turn)
        orbit.receivePartial("Scroll down", sessionID: turn)
        try await Task.sleep(for: .milliseconds(50))
        #expect(moves.isEmpty, "You may still be speaking")
        orbit.receivePartial("Scroll down", sessionID: turn)
        try await wait { !moves.isEmpty }
        #expect(moves == [.scroll(0.6)] && orbit.phase == .listening)
        orbit.captureState("transcribing", turnID: turn)
        orbit.receiveTranscript("Scroll down.", sessionID: turn)
        try await wait { orbit.outcome == .worked }
        #expect(moves.count == 1 && model.requests.isEmpty)
    }

    @Test func whatFollowsIsStillDone() async throws {
        let model = Never(); var moves: [OrbitMove] = []
        let orbit = controller(model) { moves.append($0) }
        defer { orbit.dismiss() }
        let turn = try #require(orbit.beginListening(from: nil))
        for _ in 0..<2 { orbit.receivePartial("Scroll down", sessionID: turn) }
        try await wait { !moves.isEmpty }
        orbit.receiveTranscript("Scroll down and read me the prices", sessionID: turn)
        try await wait { !model.requests.isEmpty }
        #expect(model.requests == ["read me the prices"] && moves.count == 1)
    }

    /// Pressing is not among what starts early.
    @Test func nothingIsPressedEarly() async throws {
        let model = Never(); var moves: [OrbitMove] = []
        let orbit = controller(model) { moves.append($0) }
        defer { orbit.dismiss() }
        let turn = try #require(orbit.beginListening(from: nil))
        for _ in 0..<3 { orbit.receivePartial("Click Buy now", sessionID: turn) }
        try await Task.sleep(for: .milliseconds(80))
        #expect(moves.isEmpty && model.requests.isEmpty)
    }

    @Test func theModelGetsTextAndPicture() {
        func page(_ count: Int) -> CoworkerObservation { .init(application: "Any", window: "", selectedText: "", visibleText: String(repeating: "text ", count: count * 20), elements: (0..<count).map { .init(id: $0, role: "AXButton", label: "B\($0)", url: nil) }, editable: false, limitation: nil) }
        func need(_ count: Int, local: Bool = true, stuck: Bool = false) -> CoworkerScreenObserver.Need { CoworkerScreenObserver.need(request: "Book a train", observation: page(count), isLocal: local, isStuck: stuck) }
        #expect(need(10, local: false) == .helps)
        #expect(need(10) == .none)
        #expect(need(1) == .helps && need(10, stuck: true) == .helps)
        // When this Mac steps in for ChatGPT, it does not have to read the picture as well.
        func left(_ text: String) -> Data? { var request = CoworkerRequest(text: text, observation: page(10), history: [], now: .now, timeZone: .current); request.screenshot = Data([1]); return CoworkerLocalGenerator.lighter(request).screenshot }
        #expect(left("Book a train") == nil)
        #expect(left("What is in this picture?") != nil)
        #expect(CoworkerScreenObserver.need(request: "What is in this picture?", observation: page(10), isLocal: true, isStuck: false) == .required)
    }
}

/// Show Me: clemii points, the person clicks.
@MainActor struct OrbitShowMeTests {
    private final class Guide: CoworkerGenerating, CoworkerDesktopControlling {
        var pressed = 0, pointedAt: [Int] = [], action = CoworkerReply.Action.press, result = OrbitFollow.Result.done, asked = 0, isForgetful = false, replans = 0, stumbles = 0, lastWords = "That was all."
        var context: CoworkerContext {
            .init(application: nil, observation: .init(application: "Shop", window: "", selectedText: "", visibleText: "Total 49 €. Step \(asked) \(pressed)", elements: [.init(id: 1, role: action == .press || action == .write ? "AXButton" : "AXTextField", label: isForgetful ? "Add a note" : "Buy now", url: nil)], editable: true, limitation: nil), desktop: self)
        }
        func respond(to request: CoworkerRequest) async throws -> CoworkerReply {
            asked += 1
            if request.validationFeedback == CoworkerProgress.stuck { replans += 1 }
            if isForgetful { return .init(message: "Next step.", action: .press, content: "", target: 1, start: "", minutes: 0) }
            return asked > 2 ? .init(message: lastWords, action: .answer, content: "", target: 0, start: "", minutes: 0)
                : .init(message: "Next step.", action: action, content: [.fill, .searchPage, .write].contains(action) ? "Kiel" : "", target: action == .write ? 0 : 1, start: "", minutes: 0, more: true)
        }
        func frame(for reply: CoworkerReply) -> CGRect? { nil }
        func follow(_ reply: CoworkerReply, moved: @escaping @MainActor (CGRect?) -> Void) async throws -> OrbitFollow.Result { pointedAt.append(reply.target); return result }
        func perform(_ reply: CoworkerReply, request: String) async throws -> CoworkerActionResult {
            if stumbles > 0 { stumbles -= 1; throw CoworkerError.changedContext }
            pressed += 1; return .init(message: "", verification: .verified)
        }
    }
    private func run(_ guide: Guide, _ request: String, _ mode: OrbitMode = .showMe) async -> AssistantCompanionController {
        let controller = AssistantCompanionController(generator: guide, capture: { _ in guide.context }, voiceEnabled: false, mode: { mode })
        controller.submit(request)
        for _ in 0..<300 where controller.isWorking || controller.isPointing { try? await Task.sleep(for: .milliseconds(20)) }
        return controller
    }

    @Test(arguments: [CoworkerReply.Action.press, .fill, .submitSearch, .searchPage])
    func neverClicksOrTypes(action: CoworkerReply.Action) async {
        let guide = Guide(); guide.action = action
        let controller = await run(guide, "Get me two of these")
        defer { controller.dismiss() }
        #expect(guide.pressed == 0)
        #expect(guide.pointedAt == [1, 1], "\(controller.status) \(controller.response). It goes on to the next step after the person's own click")
        #expect(controller.question == nil, "The click itself is the yes")
    }
    @Test func neverClicksWithoutAModelEither() async {
        let guide = Guide(); guide.asked = 2
        let controller = await run(guide, "Click Buy now")
        defer { controller.dismiss() }
        #expect(guide.pressed == 0 && guide.pointedAt == [1])
    }
    @Test func showsATextInsteadOfTypingIt() async {
        let guide = Guide(); guide.action = .write
        let controller = await run(guide, "Write a line about the sea")
        defer { controller.dismiss() }
        #expect(guide.pressed == 0 && guide.pointedAt.isEmpty && controller.response == "Kiel")
    }
    @Test func endsQuietlyWhenNothingHappens() async {
        let guide = Guide(); guide.result = .nothing
        let controller = await run(guide, "Get me two of these")
        defer { controller.dismiss() }
        #expect(guide.pointedAt == [1] && controller.outcome == nil && guide.pressed == 0)
    }
    @Test(arguments: [("Click A and then click B", 2), ("Klick auf A, dann auf B", 2), ("Open YouTube and click Search, then type cats", 3), ("Find a hotel and a flight", 1), ("Click Then", 1), ("Klick auf Weiter", 1)])
    func countsTheStepsThatWereNamed(request: String, count: Int) { #expect(CoworkerCaution.steps(in: request).count == count) }
    @Test func namedClicksNeedNoModel() {
        #expect(CoworkerCaution.clicks(in: "Click Add gift wrap and then click Add a note").map(\.label) == ["Add gift wrap", "Add a note"])
        #expect(CoworkerCaution.clicks(in: "Klick auf Weiter, dann klick auf Fertig.").map(\.label) == ["Weiter", "Fertig"])
        #expect(CoworkerCaution.clicks(in: "Click Search and then find the cheapest one").isEmpty && CoworkerCaution.clicks(in: "Click Next").isEmpty)
    }
    @Test func namedClicksEndWithTheLastOne() async {
        let guide = Guide(); guide.isForgetful = true
        let controller = await run(guide, "Click Add a note and then click Add a note", .withMe)
        defer { controller.dismiss() }
        #expect(guide.pressed == 2 && guide.asked == 0, "\(guide.pressed) \(guide.asked) \(controller.status)")
    }
    @Test func neverRepeatsAClickBecauseMoreWasNamed() async {
        let guide = Guide(); guide.isForgetful = true
        let controller = await run(guide, "Get this and then get that", .withMe)
        defer { controller.dismiss() }
        #expect(guide.pressed == 1 && guide.asked == 3 && guide.replans == 1, "\(guide.pressed) \(guide.asked) \(controller.status)")
    }
    @Test func somethingElseIsNoStepAndNeverDone() async {
        let guide = Guide(); guide.result = .elsewhere
        let controller = await run(guide, "Click Buy now and then click Buy now")
        defer { controller.dismiss() }
        #expect(guide.pointedAt.count == 4 && controller.outcome == nil && guide.pressed == 0, "\(guide.pointedAt) \(controller.status)")
    }
    @Test func onlyTheStepThatWasShownCounts() {
        let start = ContinuousClock.now
        func after(_ action: CoworkerReply.Action, _ act: (inout OrbitFollow) -> Void, changed: Bool = true, value: OrbitFollow.Value = .same, secret: Bool = false, _ seconds: Double = 5) -> OrbitFollow.Result? {
            var state = OrbitFollow(action: action); act(&state)
            return state.result(changed: changed, settled: true, value: value, isSecret: secret, at: start + .seconds(seconds))
        }
        #expect(after(.press, { $0.click(inside: true, at: start) }) == .done)
        #expect(after(.press, { $0.click(inside: true, at: start) }, changed: false) == .done)
        #expect(after(.press, { $0.click(inside: false, at: start) }) == .elsewhere)
        #expect(after(.press, { $0.click(inside: false, at: start) }, changed: false) == nil)
        #expect(after(.press, { $0.key(.space, inTarget: true, at: start) }) == .done && after(.press, { $0.key(.space, inTarget: false, at: start) }) == .elsewhere)
        #expect(after(.fill, { $0.key(.other, inTarget: true, at: start) }, value: .new, 0.3) == nil, "Not at the first letter")
        #expect(after(.fill, { $0.key(.other, inTarget: true, at: start) }, value: .new) == .done)
        #expect(after(.fill, { $0.click(inside: true, at: start) }, changed: false) == nil, "A click into the field is not yet the text")
        #expect(after(.fill, { $0.key(.other, inTarget: true, at: start) }, secret: true) == .done)
        #expect(after(.searchPage, { $0.key(.other, inTarget: true, at: start) }, value: .new) == nil && after(.searchPage, { $0.key(.enter, inTarget: true, at: start) }, value: .new) == .done)
    }
    @Test func fillsAgainWhenThePageWasStillBeingBuilt() async {
        let guide = Guide(); guide.action = .fill; guide.stumbles = 1
        let controller = await run(guide, "Fill in Kiel", .withMe)
        defer { controller.dismiss() }
        #expect(guide.stumbles == 0 && guide.pressed >= 1 && controller.outcome != .failed, "\(guide.pressed) \(controller.status) \(controller.response)")
    }
    @Test func keepsTheAnswerAndSaysWhatIsOpen() async {
        let guide = Guide(); guide.action = .fill; guide.lastWords = "The cheapest is 49 €."
        let controller = await run(guide, "Find the cheapest one without a change, there by 18:00", .withMe)
        defer { controller.dismiss() }
        #expect(controller.response.hasPrefix("The cheapest is 49 €. Please check yourself:") && controller.response.contains("18:00"), "\(controller.response)")
    }
    @Test func givesUpWhenItNeverStandsStill() async {
        let guide = Guide(); guide.action = .fill; guide.stumbles = 9
        let controller = await run(guide, "Fill in Kiel", .withMe)
        defer { controller.dismiss() }
        #expect(guide.stumbles == 6 && guide.pressed == 0)
    }
    @Test func saysWhatIsYoursToDo() {
        func reply(_ action: CoworkerReply.Action, _ content: String = "") -> CoworkerReply { .init(message: "", action: action, content: content, target: 1, start: "", minutes: 0) }
        #expect(OrbitMode.words(for: reply(.press), label: "Weiter", german: true) == "Klick auf “Weiter”")
        #expect(OrbitMode.words(for: reply(.fill, "Kiel"), label: "City", german: false) == "Type “Kiel”")
        #expect(OrbitMode.words(for: reply(.fill, "4111"), label: "Card number", german: false) == "Fill in “Card number”")
    }
}
