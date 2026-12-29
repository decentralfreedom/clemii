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
        ("Öffne YouTube", "https://www.youtube.com"), ("YouTube öffnen.", "https://www.youtube.com"), ("Open YouTube.", "https://www.youtube.com"), ("Geh auf You Tube", "https://www.youtube.com"), ("Mach mal YouTube auf", "https://www.youtube.com"),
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
        func pressed(_ sentence: String) -> Int? { Instant.pressing(sentence).flatMap { Instant.control(named: $0, in: page) }?.id }
        #expect(pressed("Click Continue") == 1)
        #expect(pressed("Klick auf Weiter.") == 2)
        #expect(pressed("Drück bitte auf den Knopf Weiter") == 2)
        #expect(pressed("Click More") == nil, "Two could be meant")
        #expect(pressed("Klick auf jetzt kaufen") == nil, "Buying stays with you")
        #expect(pressed("Click Name") == nil)
        #expect(pressed("Click Continue and then More") == nil)
    }

    @Test(arguments: ["Buchen", "Jetzt kaufen", "Zahlungspflichtig bestellen", "Abschicken", "Book now", "Place order", "Konto löschen", "Remove", "Veröffentlichen"])
    func neverPressesWhatCannotBeTakenBack(label: String) { #expect(!CoworkerDesktopControl.isAllowedLabel(label)) }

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
