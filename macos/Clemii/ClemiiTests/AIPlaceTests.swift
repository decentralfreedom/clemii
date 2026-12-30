import AppKit
import ClemiiMeetings
import SwiftUI
import Testing
@testable import Clemii

@Suite(.serialized) @MainActor struct AIPlaceTests {
    private func forgetful() -> UserDefaults {
        UserDefaults.standard.removePersistentDomain(forName: "clemii.test.ai")
        return UserDefaults(suiteName: "clemii.test.ai")!
    }
    private func until(_ condition: () -> Bool) async { for _ in 0..<600 where !condition() { try? await Task.sleep(for: .milliseconds(25)) } }

    /// From the first page to Orbit without a click too many, and never again afterwards.
    @Test func isSetUpOnce() async {
        let defaults = forgetful()
        let model = AIPlaceModel(mac: .pretended(isNew: true), defaults: defaults, isStill: { true })
        model.open()
        #expect(model.stage == .welcome)
        model.go(.allow)
        model.allow()
        await until { model.stage == .voice }
        #expect(model.facts.hasAllRights)
        model.learn()
        #expect(model.stage == .learning)
        var last = 0.0
        await until { let goesBack = model.amount < last; last = model.amount; #expect(!goesBack); return model.stage == .room }
        #expect(model.feature == .orbit)
        let again = AIPlaceModel(mac: .pretended(isNew: false), defaults: defaults, isStill: { true })
        again.open()
        #expect(again.stage == .room && again.feature == .orbit)
        again.go(.room, .updraft)
        again.open()
        #expect(again.feature == .updraft, "It opens where you left it")
    }

    @Test func saysTheTruthAboutPrivacy() {
        #expect(AIPlaceModel.privacy(updraft: false, orbit: false, in: .orbit) == "Everything stays on this Mac.")
        #expect(AIPlaceModel.privacy(updraft: false, orbit: true, in: .orbit).contains("OpenAI"))
        #expect(AIPlaceModel.privacy(updraft: true, orbit: false, in: .updraft).contains("OpenAI"))
        #expect(AIPlaceModel.privacy(updraft: true, orbit: false, in: .orbit) == "Everything stays on this Mac.")
    }

    @Test func takesWebsitesAsTheyArePasted() {
        #expect(QuietPanel.website("https://www.example.com/a?b=1")?.host == "example.com")
        #expect(QuietPanel.website("nonsense") == nil)
        #expect(QuietPanel.website("") == nil)
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]?.isEmpty == false)) func pictures() async throws {
        let folder = URL(filePath: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!)
        for (look, size) in [(NSAppearance.Name.aqua, NSSize(width: 1040, height: 720)), (.darkAqua, NSSize(width: 880, height: 600))] {
            let model = AIPlaceModel(mac: .pretended(isNew: true), defaults: forgetful(), isStill: { true })
            let window = NSWindow(contentRect: NSRect(origin: NSPoint(x: -6000, y: -6000), size: size), styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.appearance = NSAppearance(named: look)
            window.contentViewController = AIPlaceViewController(model: model)
            window.setContentSize(size)
            window.orderBack(nil)
            defer { window.close() }
            func picture(_ name: String) async throws {
                // The way into Orbit takes two seconds.
                try await Task.sleep(for: .seconds(name.hasPrefix("5") ? 3 : 1.4))
                let view = try #require(window.contentView)
                let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
                view.cacheDisplay(in: view.bounds, to: image)
                try image.representation(using: .png, properties: [:])!.write(to: folder.appending(path: "ai-\(name)-\(look == .aqua ? "light" : "dark-small").png"))
            }
            model.open()
            try await picture("1-welcome")
            model.go(.allow)
            try await picture("2-allow")
            model.go(.voice)
            try await picture("3-voice")
            model.learn()
            try await picture("4-learning")
            model.go(.room, .orbit)
            try await picture("5-orbit")
            model.go(.room, .updraft)
            try await picture("6-updraft")
        }
    }

    /// Popovers are windows of their own; here each is drawn alone.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]?.isEmpty == false)) func panels() async throws {
        let folder = URL(filePath: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!)
        let model = AIPlaceModel(mac: .pretended(isNew: false), defaults: forgetful(), isStill: { true })
        let all: [(String, AnyView, NSAppearance.Name)] = [
            ("voice", AnyView(VoicePanel(model: model)), .darkAqua), ("rights", AnyView(RightsPanel(model: model)), .darkAqua),
            ("orbit-model", AnyView(ModelPanel(model: model, feature: .orbit)), .darkAqua), ("updraft-model", AnyView(ModelPanel(model: model, feature: .updraft)), .aqua),
            ("personas", AnyView(PersonaPanel(model: model)), .aqua), ("quiet", AnyView(QuietPanel(model: model)), .aqua),
        ]
        for (name, panel, look) in all {
            let view = NSHostingView(rootView: panel.background(Color(nsColor: .windowBackgroundColor)))
            let window = NSWindow(contentRect: NSRect(origin: NSPoint(x: -6000, y: -6000), size: view.fittingSize), styleMask: [.borderless], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.appearance = NSAppearance(named: look)
            window.contentView = view
            window.orderBack(nil)
            defer { window.close() }
            try await Task.sleep(for: .milliseconds(500))
            let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: image)
            try image.representation(using: .png, properties: [:])!.write(to: folder.appending(path: "panel-\(name).png"))
        }
    }

    @Test func theWayBackIsTheButtonOfMeetings() throws {
        let model = AIPlaceModel(mac: .pretended(isNew: true), defaults: UserDefaults(suiteName: "back.\(UUID())")!, isStill: { true })
        var backs = 0
        model.onBack = { backs += 1 }
        let window = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1040, height: 720), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = AIPlaceViewController(model: model)
        window.setContentSize(NSSize(width: 1040, height: 720))
        window.orderBack(nil)
        defer { window.close() }
        window.layoutIfNeeded()
        func find(_ view: NSView) -> QuietButton? { (view as? QuietButton) ?? view.subviews.lazy.compactMap(find).first }
        let button = try #require(window.contentView.flatMap(find))
        #expect(button.alignmentRect(forFrame: button.frame).size == NSSize(width: 30, height: 30), "\(button.frame)")
        button.performClick(nil)
        #expect(backs == 1)
    }
}

/// What the setup costs, step by step: CLEMII_SMOOTH=1. Runs by hand only.
@Suite(.serialized) @MainActor struct AIPlaceSmoothTests {
    private func processor() -> Double {
        var use = rusage()
        getrusage(RUSAGE_SELF, &use)
        return Double(use.ru_utime.tv_sec + use.ru_stime.tv_sec) + Double(use.ru_utime.tv_usec + use.ru_stime.tv_usec) / 1_000_000
    }
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_SMOOTH"]?.isEmpty == false)) func smooth() async throws {
        let model = AIPlaceModel(mac: .pretended(isNew: true), defaults: UserDefaults(suiteName: "smooth.\(UUID())")!, isStill: { false })
        let window = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1040, height: 720), styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = AIPlaceViewController(model: model)
        window.setContentSize(NSSize(width: 1040, height: 720))
        window.orderBack(nil)
        defer { window.close() }
        let beat = SpeedTests.Beat()
        defer { beat.stop() }
        func step(_ name: String, _ seconds: Double, _ change: () -> Void) async throws {
            model.isSeen = true
            beat.reset()
            let before = processor(), start = CACurrentMediaTime()
            change()
            try await Task.sleep(for: .seconds(seconds))
            let load = (processor() - before) / (CACurrentMediaTime() - start) * 100
            print("SMOOTH \(name): longest \(Int(beat.longest * 1000)) ms, late \(Int(beat.held / seconds * 100)) %, processor \(Int(load)) %")
        }
        try await step("warm up", 2) { model.open() }
        try await step("welcome", 5) { model.go(.welcome) }
        try await Task.sleep(for: .seconds(13))
        try await step("welcome at rest", 3) { }
        try await step("allow", 3) { model.go(.allow) }
        try await step("voice", 3) { model.go(.voice) }
        try await step("learning", 6) { model.learn() }
        try await step("flight", 2.5) { model.go(.room, .orbit) }
        try await step("orbit", 7) { }
        try await Task.sleep(for: .seconds(9))
        try await step("orbit at rest", 3) { }
        try await step("updraft", 5) { model.go(.room, .updraft) }
    }
}

/// Going into clemii AI and back, in a real window, to be filmed or measured: CLEMII_PASSAGE=1. Runs by hand only.
@Suite(.serialized) @MainActor struct PassageTests {
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_PASSAGE"]?.isEmpty == false)) func inAndOut() async throws {
        UserDefaults.standard.register(defaults: [AIPlaceModel.finishedKey: true])
        let center = ClemiiControlCenterViewController(coordinator: nil, previewMode: true, meetings: Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))))
        let window = NSWindow(contentRect: NSRect(x: 80, y: 80, width: 1100, height: 760), styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: false)
        (window.isReleasedWhenClosed, window.titlebarAppearsTransparent, window.titleVisibility, window.level) = (false, true, .hidden, .floating)
        window.contentViewController = center
        window.setFrame(NSRect(x: 80, y: 80, width: 1100, height: 760), display: true)
        window.orderFrontRegardless()
        defer { window.close() }
        print("PASSAGE at 80,\(Int((window.screen?.frame.height ?? 0) - 840)),1100,760")
        let beat = SpeedTests.Beat()
        defer { beat.stop() }
        func step(_ name: String, _ seconds: Double, _ change: () -> Void) async throws {
            beat.reset()
            change()
            print("PASSAGE \(name) began \(Date().timeIntervalSince1970)")
            try await Task.sleep(for: .seconds(seconds))
            print("PASSAGE \(name): longest \(Int(beat.longest * 1000)) ms, late \(Int(beat.held / seconds * 100)) %")
        }
        try await step("dashboard", 3) { }
        try await step("into Orbit", 2.6) { center.navigate(to: .assistant) }
        try await step("back", 1.4) { center.navigate(to: .dashboard) }
        try await step("into Updraft", 2) { center.navigate(to: .liveWrite()) }
        try await step("back again", 1.4) { center.navigate(to: .dashboard) }
        try await step("into Orbit again", 2.6) { center.navigate(to: .assistant) }
        // The hand over the way back, with the real pointer, which returns to where it was.
        func find(_ view: NSView) -> QuietButton? { view.isHidden ? nil : (view as? QuietButton) ?? view.subviews.lazy.compactMap(find).first }
        let height = NSScreen.screens.first?.frame.height ?? 0, before = NSEvent.mouseLocation
        NSApp.setActivationPolicy(.accessory)
        // macOS shows the hand only in the active app.
        print("PASSAGE wants to be in front: \(ProcessInfo.processInfo.processIdentifier)")
        for _ in 0..<40 where !(NSApp.isActive && window.isKeyWindow) {
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
            try await Task.sleep(for: .milliseconds(100))
        }
        // The first look after coming to the front finds the old pointer; it does not count.
        for (name, place) in [("nothing yet", ClemiiDestination.meetings), ("clemii AI", .assistant), ("Meetings", .meetings), ("clemii AI", .assistant)] {
            center.navigate(to: place)
            try await Task.sleep(for: .seconds(1))
            let button = try #require(find(center.view)), at = window.convertPoint(toScreen: button.convert(NSPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil))
            for step in 0...8 {
                CGWarpMouseCursorPosition(CGPoint(x: at.x + Double(80 - step * 10), y: height - at.y))
                try await Task.sleep(for: .milliseconds(40))
            }
            try await Task.sleep(for: .milliseconds(500))
            print("PASSAGE pointer in \(name): key \(window.isKeyWindow), there \(hypot(NSEvent.mouseLocation.x - at.x, NSEvent.mouseLocation.y - at.y) < 3), active \(NSApp.isActive), over \(window.contentView?.hitTest(window.contentView!.superview!.convert(button.convert(NSPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil), from: nil)).map { String(describing: type(of: $0)).prefix(30) } ?? "-"), hand \(NSCursor.currentSystem?.hotSpot == NSCursor.pointingHand.hotSpot), \(button.toolTip ?? "")")
        }
        CGWarpMouseCursorPosition(CGPoint(x: before.x, y: height - before.y))
        center.navigate(to: .assistant)
        try await Task.sleep(for: .seconds(1))
        // Turning round halfway.
        center.navigate(to: .dashboard)
        try await Task.sleep(for: .seconds(0.25))
        center.navigate(to: .assistant)
        try await Task.sleep(for: .seconds(0.25))
        center.navigate(to: .dashboard)
        try await Task.sleep(for: .seconds(1.2))
        #expect(center.view.subviews.allSatisfy { !($0 is Passage.Room) }, "nothing of clemii AI stays over the page")
        #expect(center.view.subviews.allSatisfy { !$0.isHidden })
    }
}
