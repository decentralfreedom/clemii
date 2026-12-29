import AppKit
@testable import ClemiiMeetings
import Testing
@testable import Clemii

@Suite(.serialized) @MainActor struct SpeedTests {
    /// How long the main thread is held at once, the longest gap between two beats.
    final class Beat {
        private var last = CACurrentMediaTime(), timer: Timer?
        private(set) var longest = 0.0, held = 0.0
        init() {
            let t = Timer(timeInterval: 0.002, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.beat() } }
            RunLoop.main.add(t, forMode: .common); timer = t
        }
        private func beat() { let now = CACurrentMediaTime(), gap = now - last; longest = max(longest, gap); if gap > 0.008 { held += gap }; last = now }
        func reset() { longest = 0; held = 0; last = CACurrentMediaTime() }
        func stop() { timer?.invalidate() }
    }

    private static func turn(_ i: Int) -> MeetingDocument.Block {
        let from = Double(i * 10)
        let words = (0..<18).map { n -> MeetingDocument.Word in
            let start: Double = from + Double(n) / 3
            return MeetingDocument.Word(text: "wort\(n)", start: start, end: start + 0.2)
        }
        return .turn(MeetingDocument.Turn(id: "\(i)", person: i % 2 == 0 ? "a" : "b", words: words))
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]?.isEmpty == false)) func pictures() async throws {
        for look in [NSAppearance.Name.aqua, .darkAqua] {
            for (name, to, preview) in [("dashboard", ClemiiDestination.dashboard, true), ("vocabulary", .vocabulary, true), ("no-words", .vocabulary, false), ("transcription", .transcription, true), ("ai", .ai, true)] {
                let center = ClemiiControlCenterViewController(coordinator: nil, previewMode: preview, meetings: Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))))
                let window = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1100, height: 820), styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
                window.isReleasedWhenClosed = false
                window.appearance = NSAppearance(named: look)
                window.contentViewController = center
                window.setContentSize(NSSize(width: 1100, height: 820))
                window.orderBack(nil)
                defer { window.close() }
                center.navigate(to: to)
                try await Task.sleep(for: .milliseconds(700))
                let image = try #require(center.view.bitmapImageRepForCachingDisplay(in: center.view.bounds))
                center.view.cacheDisplay(in: center.view.bounds, to: image)
                try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!).appending(path: "app-\(name)-\(look == .aqua ? "light" : "dark").png"))
            }
        }
    }

    /// Waits for what should happen and not for the clock: a busy Mac needs longer than a quiet one.
    private func until(_ condition: () -> Bool) async {
        for _ in 0..<400 where !condition() { try? await Task.sleep(for: .milliseconds(25)) }
    }

    /// Nothing here may depend on the Mac it runs on: GitHub's have nobody who can sum up.
    @Test func meetingsAreSetUpOnce() async throws {
        let meetings = Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
        let folder = ProcessInfo.processInfo.environment["CLEMII_PICTURES"]
        for look in [NSAppearance.Name.aqua, .darkAqua] {
            let size = MeetingModels(words: 600, voices: 190)
            var writer = MeetingSetupModel.Writer.missing, asked = 0, finished = 0
            meetings.pretended = .missing(megabytes: size, failed: false)
            let model = MeetingSetupModel(meetings: meetings, writer: { writer }, fetchWriter: { asked += 1; writer = .coming(0) }) { finished += 1 }
            let window = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 860, height: 680), styleMask: [.titled], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.appearance = NSAppearance(named: look)
            window.contentViewController = MeetingSetupViewController(model: model)
            window.setContentSize(NSSize(width: 860, height: 680))
            window.orderBack(nil)
            defer { window.close() }
            func picture(_ name: String) async throws {
                guard let folder, !folder.isEmpty, let view = window.contentView else { return }
                try await Task.sleep(for: .seconds(2))
                let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
                view.cacheDisplay(in: view.bounds, to: image)
                try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: folder).appending(path: "setup-\(name)-\(look == .aqua ? "light" : "dark").png"))
            }
            func see(_ models: Meetings.Setup, _ next: MeetingSetupModel.Writer) { (meetings.pretended, writer) = (models, next); meetings.changed.send() }

            await until { model.step == .welcome }
            #expect(model.step == .welcome && model.total == 3_850)
            try await picture("1")
            model.press()
            await until { model.step == .working }
            #expect(model.step == .working && asked == 1 && model.current == .words)
            see(.downloading(megabytes: size, here: MeetingModels(words: 0.5, voices: 0)), .coming(0.1))
            await until { model.amount(.words) == 0.5 }
            #expect(model.amount(.words) == 0.5 && model.current == .words && abs(model.fraction - 606 / 3_850) < 0.001)
            try await picture("2")
            // An older report never takes anything back.
            see(.downloading(megabytes: size, here: MeetingModels(words: 1, voices: 0.6)), .coming(0.05))
            await until { model.current == .voices }
            #expect(model.current == .voices && model.amount(.summary) == 0.1)
            try await picture("3")
            see(.ready, .coming(0.8))
            await until { model.current == .summary }
            #expect(model.current == .summary && model.step == .working)
            try await picture("4")
            // The network is gone: only what is missing is asked for again.
            see(.ready, .missing)
            await until { model.step == .failed }
            #expect(model.step == .failed)
            try await picture("5")
            model.press()
            await until { model.step == .working }
            #expect(model.step == .working && asked == 2 && model.amount(.words) == 1 && model.amount(.summary) == 0)
            see(.ready, .here)
            await until { model.step == .done }
            #expect(model.step == .done && model.fraction == 1 && finished == 0)
            try await picture("6")
            model.press()
            #expect(finished == 1)
        }
    }

    @Test func aDownloadSaysHowLongItTakes() {
        var speed = DownloadSpeed()
        #expect(speed.timeLeft(total: 1_000, arrived: 0, at: 0) == nil)
        #expect(speed.timeLeft(total: 1_000, arrived: 10, at: 2) == nil)
        #expect(speed.timeLeft(total: 1_000, arrived: 50, at: 5) == "about 2 minutes left")
        #expect(speed.timeLeft(total: 1_000, arrived: 700, at: 15) == "less than a minute left")
        // Nothing arrives any more: rather no promise than a wrong one.
        #expect(speed.timeLeft(total: 1_000, arrived: 700, at: 40) == nil)
    }

    @Test func theSetupLeavesMeetingsAlone() async throws {
        let meetings = Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
        meetings.pretended = .missing(megabytes: MeetingModels(words: 0, voices: 190), failed: false)
        let controller = MeetingsViewController(meetings: meetings) { _ in }
        let window = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 860, height: 760), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = controller
        window.orderBack(nil)
        defer { window.close() }
        await until { !controller.children.isEmpty }
        #expect(controller.children.first is MeetingSetupViewController)
        let left = MeetingSetupModel(meetings: meetings, writer: { .here }, fetchWriter: {}) {}
        await until { left.step == .welcome }
        #expect(left.total == 190 && left.current == .voices)
    }

    @Test func summariesBelongToTheMeeting() async throws {
        let store = MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)), meetings = Meetings(store: store)
        let before = MeetingNotes.defaults, folder = ProcessInfo.processInfo.environment["CLEMII_PICTURES"]
        MeetingNotes.defaults = UserDefaults(suiteName: "clemii.tests.line.\(UUID().uuidString)")!
        defer { MeetingNotes.defaults = before }
        var document = TranscriptImport.example
        document.id = "m"
        for (name, notes) in [("page-empty", []), ("page", [MeetingDocument.Note(id: "ai-1", kind: .summary, text: "Das Café öffnet am Samstag.")])] {
            document.notes = notes
            _ = try await store.save(document)
            let controller = MeetingViewController(id: "m", meetings: meetings)
            let window = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1100, height: 820), styleMask: [.titled], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.contentViewController = controller
            window.setContentSize(NSSize(width: 1100, height: 820))
            window.orderBack(nil)
            defer { window.close() }
            func all(_ view: NSView) -> [NSView] { [view] + view.subviews.flatMap(all) }
            for _ in 0..<40 where controller.children.isEmpty { try await Task.sleep(for: .milliseconds(50)) }
            let page = try #require(controller.children.first as? MeetingPageController)
            window.layoutIfNeeded()
            let menu = page.summaryMenu()
            #expect(menu.items.map(\.title) == [notes.isEmpty ? "Summarise" : "Summarise Again…", "Summary Settings…"])
            // Who writes is nowhere on the page.
            #expect(!all(controller.view).contains { ($0 as? NSTextField)?.stringValue.contains("Qwen") == true || ($0 as? NSButton)?.title.contains("Qwen") == true })
            func picture(_ view: NSView, _ name: String) throws {
                guard let folder, !folder.isEmpty else { return }
                window.layoutIfNeeded()
                let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
                view.cacheDisplay(in: view.bounds, to: image)
                try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: folder).appending(path: "\(name).png"))
            }
            try picture(controller.view, name)
            let share = try #require(all(controller.view).first { $0.accessibilityIdentifier() == "clemii.meeting.share" }), corner = try #require(all(controller.view).first { $0.accessibilityIdentifier() == "clemii.meeting.showsTranscript" })
            // One on each side, however wide the window is.
            #expect(share.convert(share.bounds, to: nil).midX < 550 && corner.convert(corner.bounds, to: nil).midX > 1000)
            guard !notes.isEmpty else { continue }
            menu.performActionForItem(at: 1)
            let sheet = try #require(controller.presentedViewControllers?.first as? MeetingNotesSheetController)
            try await Task.sleep(for: .milliseconds(500))
            try picture(sheet.view, "line-sheet")
            controller.dismiss(sheet)
        }
    }

    /// The mouse needs a real app around it and somebody's desktop, which GitHub's Macs do not have.
    /// What the click does is tested there too, by `keys()` in the package.
    @Test(.enabled(if: NSUserName() != "runner")) func aClickOnKeyWordsPlays() throws {
        let document = MeetingDocument(title: "T", created: "2026-12-28T10:00:00Z", seconds: 60, blocks: [], notes: [.init(kind: .todo(done: false), text: "Firma bis Mittwoch zusagen", start: 38)])
        let page = MeetingPageController(document, sound: []) { _ in }
        let window = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1100, height: 820), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = page
        window.setContentSize(NSSize(width: 1100, height: 820))
        window.contentView?.layoutSubtreeIfNeeded()
        defer { window.close() }
        let view = try #require(page.page), text = view.string as NSString, layout = try #require(view.layoutManager), container = try #require(view.textContainer)
        var played: [Double] = []
        view.onPlay = { played.append($0) }
        func event(_ type: NSEvent.EventType, _ at: NSPoint) throws -> NSEvent {
            try #require(NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
        }
        for (words, expected) in [("Firma", []), ("Mittwoch", [38.0]), ("zusagen", [38.0])] {
            let rect = layout.boundingRect(forGlyphRange: layout.glyphRange(forCharacterRange: text.range(of: words), actualCharacterRange: nil), in: container)
            let at = view.convert(NSPoint(x: rect.midX + view.textContainerOrigin.x, y: rect.maxY - 8 + view.textContainerOrigin.y), to: nil)
            NSApp.postEvent(try event(.leftMouseUp, at), atStart: true)
            view.mouseDown(with: try event(.leftMouseDown, at))
            #expect(played == expected, "\(words)")
        }
    }

    @Test func pagesOpenAtOnce() async throws {
        let store = MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)), meetings = Meetings(store: store)
        var ids: [String] = []
        for n in 0..<12 {
            var d = TranscriptImport.example
            d.id = "m\(n)"; d.title = "Meeting \(n)"
            if n == 0 { d.blocks = (0..<700).map { Self.turn($0) } }
            d.notes = [.init(kind: .summary, text: "Eine Zusammenfassung mit etwas Text darin.")] + (0..<12).map { .init(kind: .todo(done: false), text: "Den Anbieter \($0) anrufen", start: Double($0)) }
            _ = try await store.save(d); ids.append(d.id)
        }
        let center = ClemiiControlCenterViewController(coordinator: nil, previewMode: true, meetings: meetings)
        let window = NSWindow(contentRect: NSRect(x: -6000, y: -6000, width: 1200, height: 820), styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = center
        window.setContentSize(NSSize(width: 1200, height: 820))
        window.orderBack(nil)
        defer { window.close() }
        try await Task.sleep(for: .seconds(1))
        let beat = Beat()
        func go(_ name: String, _ to: ClemiiDestination) async throws -> Double {
            beat.reset()
            let began = CACurrentMediaTime()
            center.navigate(to: to)
            let called = CACurrentMediaTime() - began
            window.layoutIfNeeded(); window.displayIfNeeded()
            let drawn = CACurrentMediaTime() - began
            try await Task.sleep(for: .milliseconds(650))
            print(String(format: "[meeting] %@: call %.0f ms, drawn %.0f ms, longest hold %.0f ms, held %.0f ms", name, called * 1000, drawn * 1000, beat.longest * 1000, beat.held * 1000))
            return beat.longest
        }
        // A frozen page takes seconds. GitHub's Macs are about three times slower than an M5.
        let patience = NSUserName() == "runner" ? 1.8 : 0.6
        for round in 1...2 {
            for (name, to) in [("dashboard", ClemiiDestination.dashboard), ("activity", .activity()), ("dashboard", .dashboard), ("history", .history()), ("dashboard", .dashboard), ("general", .general), ("vocabulary", .vocabulary), ("dashboard", .dashboard), ("meetings", .meetings), ("long", .meeting(id: ids[0])), ("short", .meeting(id: ids[3])), ("short2", .meeting(id: ids[4])), ("dashboard", .dashboard), ("general", .general), ("permissions", .permissions())] {
                #expect(try await go("\(round) \(name)", to) < patience, "\(name) holds everything up")
            }
        }
        // Scrolling the dashboard, a step for each frame.
        center.navigate(to: .dashboard)
        try await Task.sleep(for: .seconds(1))
        func scrolls(_ view: NSView) -> [NSScrollView] { (view as? NSScrollView).map { [$0] } ?? view.subviews.flatMap(scrolls) }
        if let scroll = scrolls(center.view).max(by: { $0.bounds.width < $1.bounds.width }) {
            beat.reset()
            for step in 0..<90 {
                scroll.contentView.scroll(to: NSPoint(x: 0, y: Double(step % 45) * 12))
                scroll.reflectScrolledClipView(scroll.contentView)
                window.displayIfNeeded()
                try await Task.sleep(for: .milliseconds(8))
            }
            print(String(format: "[meeting] scrolling: longest hold %.0f ms, held %.0f ms of 90 frames", beat.longest * 1000, beat.held * 1000))
        }
        beat.stop()
    }
}
