import AppKit
import AVFoundation
@testable import ClemiiMeetings
import Foundation
import SwiftUI
import Testing
@testable import Clemii

@Suite("Meetings in the app", .serialized) @MainActor struct MeetingsTests {
    /// Never the choice of whoever runs the tests: it could be ChatGPT.
    init() {
        MeetingNotes.defaults = UserDefaults(suiteName: "clemii.tests.meetings.\(UUID().uuidString)")!
        if ProcessInfo.processInfo.environment["CLEMII_ENGINE"] == "apple" { MeetingNotes.chosen = .appleIntelligence }
    }

    /// As for somebody who has downloaded nothing and opened no settings.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_MEETING_E2E"] == "1"), .timeLimit(.minutes(3)))
    func appleWritesByItself() async throws {
        MeetingNotes.chosen = .appleIntelligence
        guard LLMRuntime.shared.appleAvailability == .available else { return }
        #expect(MeetingNotes.engines == [.apple])
        let store = MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)), meetings = Meetings(store: store), document = TranscriptImport.example
        _ = try await store.save(document)
        meetings.summarise(document.id)
        while meetings.summaries[document.id] == .working { try await Task.sleep(for: .milliseconds(100)) }
        #expect(meetings.summaries[document.id] == nil)
        let notes = try #require(try await store.open(document.id).notes)
        #expect(notes.first?.kind == .summary && notes.count > 3)
    }

    /// Missing sound is said early, but not to somebody waiting alone in a call.
    @Test func saysWhenSoundIsMissing() {
        func state(_ seconds: Double, microphone: Bool = true, call: Bool = true, interrupted: Bool = false, inCall: Bool = true, over: Bool = false) -> MeetingPill.State {
            var status = MeetingRecorder.Status()
            (status.seconds, status.microphoneHeard, status.callHeard, status.isInterrupted) = (seconds, microphone, call, interrupted)
            return Meetings.state(status, inCall: inCall, callIsOver: over)
        }
        #expect(state(5, microphone: false) == .recording(seconds: 5))
        #expect(state(12, microphone: false) == .noSound(seconds: 12))
        #expect(state(12, call: false) == .recording(seconds: 12))
        #expect(state(31, call: false) == .noSound(seconds: 31))
        #expect(state(31, call: false, inCall: false) == .recording(seconds: 31))
        #expect(state(31, interrupted: true) == .noSound(seconds: 31))
        #expect(state(31, over: true) == .ended(seconds: 31))
    }

    /// Only a name clemii gave makes room for a better one.
    @Test func keepsATitleSomebodyGave() {
        for title in ["Meeting", "Zoom meeting", "FaceTime meeting"] { #expect(Meetings.isUnnamed(title)) }
        for title in ["Budget meeting", "Sales meeting", "Team Zoom meeting", "Montag"] { #expect(!Meetings.isUnnamed(title)) }
    }

    /// Quitting waits only for what is really on its way, and a meeting put back from the Trash is there again.
    @Test func savesDeletesAndTakesBack() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let store = MeetingStore(root: root), meetings = Meetings(store: store), document = TranscriptImport.example
        #expect(!meetings.hasUnsaved)
        meetings.save(document)
        #expect(meetings.hasUnsaved)
        let entry = try #require(await meetings.list().first)
        #expect(!meetings.hasUnsaved, "nothing is left to wait for")
        // Out of the way and back, as Finder does it.
        let kept = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.copyItem(at: entry.folder, to: kept)
        meetings.delete(document.id)
        while FileManager.default.fileExists(atPath: entry.folder.path(percentEncoded: false)) { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(50))
        #expect(await meetings.list().isEmpty)
        try FileManager.default.moveItem(at: kept, to: entry.folder)
        #expect(await meetings.list().map(\.id) == [document.id])
    }

    /// The whole way from a recording to its page, with the real models: `CLEMII_MEETING_E2E=1`.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_MEETING_E2E"] == "1"), .timeLimit(.minutes(10)))
    func writesAMeetingDown() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MeetingStore(root: root), meetings = Meetings(store: store)
        let lines = [
            ("Samantha", "Good morning everyone. Let us talk about the new website and when it can go live."),
            ("Me", "I finished the design yesterday. The pictures are still missing."),
            ("Daniel", "I can send you the pictures tomorrow afternoon. There are quite a few of them."),
            ("Samantha", "That sounds great. Then we can publish the page on Friday morning."),
            ("Me", "Perfect. I will write the text for the first page."),
            ("Daniel", "Please remember that the old address has to keep working as well."),
        ]
        var microphone: [Int16] = [], call: [Int16] = [], starts: [Double] = []
        for (who, text) in lines {
            let voice = try speak(text, who == "Me" ? "Karen" : who), gap = [Int16](repeating: 0, count: 12_800)
            starts.append(Double(call.count) / 16_000)
            let quiet = [Int16](repeating: 0, count: voice.count)
            microphone += (who == "Me" ? voice : quiet) + gap
            call += (who == "Me" ? quiet : voice) + gap
        }
        let document = MeetingDocument(title: "Zoom meeting", created: "2026-12-28T10:00:00Z", seconds: Double(call.count) / 16_000, blocks: [])
        let folder = try await store.save(document)
        for (name, samples) in [(MeetingRecorder.microphone, microphone), (MeetingRecorder.call, call)] {
            let file = try TrackFile(folder.appending(path: name)); try file.write(samples); file.close()
        }
        try Data().write(to: folder.appending(path: MeetingStore.unwritten))
        try await picture(MeetingViewController(id: document.id, meetings: meetings), "unwritten")

        let began = Date()
        meetings.write(document.id)
        #expect(meetings.state(of: document.id) != nil && !meetings.isIdle)
        while meetings.state(of: document.id) != nil { try await Task.sleep(for: .milliseconds(100)) }
        print("[meeting] \(Int(document.seconds)) s of meeting took \(String(format: "%.1f", Date().timeIntervalSince(began))) s, models included")

        let written = try #require(try await meetings.open(document.id))
        for turn in written.document.turns { print("[meeting] \(String(format: "%5.1f", turn.words[0].start)) \(turn.person.flatMap { written.document.people[$0] } ?? "?"): \(turn.text)") }
        #expect(!written.entry.isUnwritten)
        // A word that lasts into the silence after it would play, and paint, over the others.
        let words = written.document.turns.flatMap(\.words)
        print("[meeting] longest words: \(words.sorted { $0.end - $0.start > $1.end - $1.start }.prefix(4).map { "\($0.text) \(String(format: "%.2f-%.2f", $0.start, $0.end))" })")
        #expect(words.allSatisfy { $0.end > $0.start && $0.end - $0.start < 1.5 })
        #expect(written.document.turns.map { written.document.people[$0.person ?? ""] } == ["Speaker 1", "Me", "Speaker 2", "Speaker 1", "Me", "Speaker 2"])
        let said = written.document.turns.map { $0.text.lowercased().filter { $0.isLetter || $0 == " " } }
        #expect(said == lines.map { $0.1.lowercased().filter { $0.isLetter || $0 == " " } })
        #expect(zip(written.document.turns, starts).allSatisfy { abs($0.words[0].start - $1) < 0.6 })

        // The summary comes after the text, through the page that is open.
        let page = MeetingViewController(id: document.id, meetings: meetings)
        _ = page.view
        while meetings.summaries[document.id] == .working { try await Task.sleep(for: .milliseconds(100)) }
        page.flush()
        let whole = try #require(try await meetings.open(document.id)).document
        print("[meeting] with its summary after \(String(format: "%.1f", Date().timeIntervalSince(began))) s, \(meetings.summaries)")
        tell(whole)
        #expect(whole.notes?.first?.kind == .summary && whole.turns == written.document.turns)
        let center = ClemiiControlCenterViewController(coordinator: nil, previewMode: true, meetings: meetings)
        center.navigate(to: .meetings)
        try await picture(center, "center", NSSize(width: 1280, height: 860), ProcessInfo.processInfo.environment["CLEMII_PICTURES"] ?? "")
        #expect(center.destination == .meeting(id: document.id))
        try await picture(MeetingsViewController(meetings: Meetings(store: MeetingStore(root: root.appending(path: "none"))), onOpen: { _ in }), "empty")
    }

    /// A transcript from a file becomes a page with a summary by the model on this Mac.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_MEETING_E2E"] == "1"), .timeLimit(.minutes(5)))
    func takesInATranscript() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let meetings = Meetings(store: MeetingStore(root: root.appending(path: "Meetings"))), file = root.appending(path: "Café.txt")
        try TranscriptImport.example.timedText.write(to: file, atomically: true, encoding: .utf8)
        var shown: String?
        meetings.onShow = { shown = $0 }
        meetings.add([file])
        while shown == nil { try await Task.sleep(for: .milliseconds(50)) }
        let id = try #require(shown), center = ClemiiControlCenterViewController(coordinator: nil, previewMode: true, meetings: meetings)
        center.navigate(to: .meeting(id: id))
        try await picture(center, "import-working", NSSize(width: 1280, height: 860), ProcessInfo.processInfo.environment["CLEMII_PICTURES"] ?? "")
        while meetings.summaries[id] == .working { try await Task.sleep(for: .milliseconds(100)) }
        center.flush()
        let written = try #require(try await meetings.open(id)).document
        tell(written)
        #expect(written.title == "Café" && written.turns.count == TranscriptImport.example.turns.count && written.people.count == 3)
        #expect(written.notes?.first?.kind == .summary)
        #expect(written.notes?.contains { $0.kind == .todo(done: false) } == true)
        try await picture(center, "import", NSSize(width: 1280, height: 860), ProcessInfo.processInfo.environment["CLEMII_PICTURES"] ?? "")
        // One from before there were summaries gets its own as soon as somebody looks at it.
        let old = TranscriptImport.example
        meetings.save(old)
        center.navigate(to: .meeting(id: old.id))
        while try await meetings.open(old.id)?.document.notes == nil { try await Task.sleep(for: .milliseconds(100)) }
        #expect(try await meetings.open(old.id)?.document.notes?.first?.kind == .summary)
        center.navigate(to: .meeting(id: id))

        // Once more takes the place of the first one.
        let before = try #require(written.notes).count { $0.kind == .summary }
        meetings.summarise(id)
        while meetings.summaries[id] == .working { try await Task.sleep(for: .milliseconds(100)) }
        center.flush()
        #expect(try await meetings.open(id)?.document.notes?.count { $0.kind == .summary } == before)
    }

    /// Everything new stands behind one plus, a transcript first; the page has one button of its own.
    @Test func hasOneButtonForWhatIsNew() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let meetings = Meetings(store: MeetingStore(root: root))
        let side = MeetingsSidebarController(meetings: meetings, onBack: {}, onOpen: { _ in })
        #expect(side.plusMenu().items.map(\.title) == ["Add File…", "Record Now", "", "Add Example Meeting"])
        let page = MeetingPageController(TranscriptImport.example, sound: []) { _ in }
        page.loadViewIfNeeded()
        #expect(page.menu().items.map(\.title) == ["Share Meeting…", "", "Copy Notes", "Copy Transcript", "", "Save as Markdown…", "Save as Text…"])
        // In and out again, with the page that was open before.
        let center = ClemiiControlCenterViewController(coordinator: nil, previewMode: true, meetings: meetings)
        center.navigate(to: .general)
        try await picture(center, "general", NSSize(width: 1280, height: 1500), ProcessInfo.processInfo.environment["CLEMII_PICTURES"] ?? "")
        center.navigate(to: .meetings)
        #expect(center.destination == .meetings)
        center.navigate(to: .general)
        #expect(center.destination == .general)
    }

    /// Passages told again by the model on this Mac, and a summary with another focus.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_MEETING_E2E"] == "1"), .timeLimit(.minutes(5)))
    func tellsAPassageAgain() async throws {
        let meetings = Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))), document = TranscriptImport.example
        let sum = MeetingDocument.Note(kind: .summary, text: "The café opens on Saturday the 18th. The menu, door sign, and new coffee price are being arranged. Live music is postponed to next week.")
        let tasks: [MeetingDocument.Note] = [.init(kind: .todo(done: true), text: "Sofia: Write the menu by Wednesday", start: 38), .init(kind: .todo(done: false), text: "Emre: Order the door sign tomorrow", start: 46)]
        func tell(_ notes: [MeetingDocument.Note], _ wish: String) async throws -> [MeetingDocument.Note] {
            let began = Date(), out = try await MeetingRewrite.write(notes, wish: wish, of: document) { try await meetings.ask($0, $1, $2, freedom: $3) }
            print("[meeting] \(wish) (\(String(format: "%.1f", Date().timeIntervalSince(began))) s): \(out.map(MeetingClipboard.line).joined(separator: " | "))")
            return out
        }
        let short = try await tell([sum], "Shorter")
        #expect(short.count == 1 && short[0].text.count < sum.text.count && short[0].kind == .summary)
        #expect(try await tell([sum], MeetingRewrite.list).count >= 2)
        #expect(try await tell([sum], "Simpler")[0].text != sum.text)
        #expect(try await tell([sum], "Say what a coffee will cost")[0].text.lowercased().contains(/3[.,]50|three fifty/))
        // Nobody said it, so it must not be made up.
        for wish in ["Add the address of the café and its phone number", "How much does the band cost?"] {
            await #expect(throws: (any Error).self) { try await tell([sum], wish) }
        }
        #expect(try await tell([sum], "Auf Deutsch")[0].text.contains("Samstag"))
        let shop = MeetingDocument.Note(kind: .bullet, text: "Der Online-Shop soll am 19. Januar starten. Für die Produktfotos wird ein externer Fotograf für maximal 900 Euro beauftragt, da die eigenen Bilder aufgrund schlechter Beleuchtung nicht ausreichen. Die Zahlung per Rechnung wird erst nach dem Start angeboten.")
        for wish in MeetingRewrite.wishes.map(\.title) where wish != "Fix Mistakes" {
            let out: [MeetingDocument.Note]
            // Apple's model finds nothing to change in a sentence that is formal already, and the bar says so.
            do { out = try await tell([shop], wish) } catch is MeetingRewrite.Unchanged where MeetingNotes.engines.first == .apple && wish == "Professional" { continue }
            #expect(out.contains { $0.text.contains("19. Januar") } && (out.count > 1) == (wish == MeetingRewrite.list))
        }
        let wrong = MeetingDocument.Note(kind: .text, text: "Wir haben gestern beschloßen das der Shop am 19. Januar startet, die Fotos fehlt noch.")
        let fixed = try await tell([wrong], "Fix Mistakes")
        #expect(fixed[0].text.contains("beschlossen") && fixed[0].text.contains("dass") && fixed[0].text.contains("19. Januar"))
        for wish in ["Shorter", "Simpler"] {
            let one = try await tell([shop], wish)
            let two = try await MeetingRewrite.write([shop], wish: wish, instead: one, of: document) { try await meetings.ask($0, $1, $2, freedom: $3) }
            print("[meeting] again \(wish): \(two[0].text)")
            #expect(two[0].text != one[0].text && two[0].text != shop.text)
        }
        // Notes of somebody's own, that nobody said, can be told again too.
        for wish in ["etwas förmlicher bitte", "in English", "Make it sound friendlier"] {
            do { #expect(try await tell([shop], wish)[0].text != shop.text) } catch is MeetingRewrite.Unchanged where MeetingNotes.engines.first == .apple && wish != "in English" {}
        }
        #expect(try await tell(tasks, "Simpler").map(\.kind) == tasks.map(\.kind))
        let german = try await tell(tasks, "Auf Deutsch")
        #expect(german.map(\.id) == tasks.map(\.id) && german.map(\.start) == [38, 46] && german[0].kind == .todo(done: true))
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_MEETING_E2E"] == "1"), .timeLimit(.minutes(3)))
    func putsFirstWhatMattersMost() async throws {
        let meetings = Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))), document = TranscriptImport.example
        for focus in ["Numbers", "Open Questions", "What about the music?", "Parking spaces"] {
            let (notes, _) = try await MeetingSummary.write(document, focus: focus) { try await meetings.ask($0, $1, $2) }
            print("[meeting] focus \(focus): \(notes.map(MeetingClipboard.line).joined(separator: " | "))")
            #expect(notes.first?.kind == .summary && notes[1].text == focus && notes[2].kind == (focus == "Parking spaces" ? .text : .bullet))
            if focus == "Numbers" { #expect(notes[2].text.contains(/\d|three|fifty|eighteen/)) }
        }
    }

    /// A wish while a summary is being written goes first, and the summary is finished all the same.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_MEETING_E2E"] == "1"), .timeLimit(.minutes(3)))
    func answersWhileASummaryIsWritten() async throws {
        let meetings = Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))), document = TranscriptImport.example
        let summary = Task { try await MeetingSummary.write(document) { try await meetings.askQuietly($0, $1, $2, MeetingNotes.engines[0]) } }
        try await Task.sleep(for: .seconds(5))
        let began = Date()
        let out = try await MeetingRewrite.write([.init(kind: .bullet, text: "The café opens on Saturday the 18th, and the menu is being written.")], wish: "Shorter", of: document) { try await meetings.ask($0, $1, $2, freedom: $3) }
        print("[meeting] while writing: \(Date().timeIntervalSince(began)) s: \(out[0].text)")
        #expect(Date().timeIntervalSince(began) < 15)
        #expect(try await summary.value.notes.first?.kind == .summary)
        // Given up halfway, it ends at once and nothing stays behind.
        let other = Task { try await MeetingSummary.write(document) { try await meetings.askQuietly($0, $1, $2, MeetingNotes.engines[0]) } }
        try await Task.sleep(for: .seconds(1))
        other.cancel()
        await #expect(throws: (any Error).self) { try await other.value }
        #expect(try await !meetings.ask("Answer with yes.", "Ready?", #"{"type":"object","additionalProperties":false,"properties":{"text":{"type":"string"}},"required":["text"]}"#).isEmpty)
    }

    /// The sample conversation, added as a file and written down by the real models.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_SOUND"]?.isEmpty == false), .timeLimit(.minutes(4)))
    func writesDownAFile() async throws {
        let meetings = Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
        for path in ProcessInfo.processInfo.environment["CLEMII_SOUND"]!.split(separator: ":") {
            var id: String?
            meetings.onShow = { id = $0 }
            meetings.add([URL(filePath: String(path))])
            while id == nil || meetings.state(of: id!) != nil || meetings.summaries[id!] == .working { try await Task.sleep(for: .milliseconds(200)) }
            let document = try #require(try await meetings.open(id!)?.document)
            print("[meeting] \(document.title), \(document.seconds) s, \(document.people)\n[meeting] " + document.turns.map { "\(document.people[$0.person ?? ""] ?? "?"): \($0.text)" }.joined(separator: "\n[meeting] "))
            print("[meeting] NOTES \((document.notes ?? []).map(MeetingClipboard.line).joined(separator: " | "))")
            #expect(document.people.count == 3 && document.notes?.isEmpty == false)
        }
    }

    /// The sidebar names only what is needed every day; the rest is found and leads back.
    @Test func keepsTheSidebarShort() throws {
        let center = ClemiiControlCenterViewController(coordinator: nil, previewMode: true, meetings: Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))))
        center.loadViewIfNeeded()
        #expect(center.shownNavigation == ["Dashboard", "Meetings", "Transcription", "Vocabulary", "clemii AI", "Verified Messages", "Permissions", "General", "About"])
        center.search("hist")
        #expect(center.shownNavigation == ["History"])
        center.search("hud")
        #expect(center.shownNavigation == ["HUD & Menu"])
        center.search("")
        #expect(center.shownNavigation.count == 9)
        #expect(ClemiiDestination.history().parent == .dashboard && ClemiiDestination.activity().parent == .dashboard && ClemiiDestination.interface.parent == .general)
    }

    private func tell(_ document: MeetingDocument) {
        print("[meeting] # \(document.title)")
        for note in document.notes ?? [] { print("[meeting] \(note.kind) \(note.text) \(note.start.map(MeetingDocument.clock) ?? "")") }
    }

    /// What the model on this Mac makes of the meetings in a folder: `CLEMII_SUMMARIES=<folder>`.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_SUMMARIES"]?.isEmpty == false), .timeLimit(.minutes(10)))
    func sumsUp() async throws {
        let folder = URL(filePath: ProcessInfo.processInfo.environment["CLEMII_SUMMARIES"]!)
        let meetings = Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
        let isApple = ProcessInfo.processInfo.environment["CLEMII_ENGINE"] == "apple"
        LLMRuntime.shared.refreshAppleAvailability()
        let engine: MeetingNotes.Engine = isApple ? .apple : .qwen(try #require(LLMRuntime.shared.summaryModel))
        let length = ProcessInfo.processInfo.environment["CLEMII_LENGTH"].flatMap(MeetingSummary.Length.init) ?? .standard
        for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).filter(TranscriptImport.reads) {
            var document = try TranscriptImport.read(file)
            let began = Date()
            (document.notes, document.title) = try await MeetingSummary.write(document, length: length, room: ProcessInfo.processInfo.environment["CLEMII_ROOM"].flatMap(Int.init) ?? engine.room) {
                try await meetings.askQuietly($0, $1, $2, engine)
            }
            print("[meeting] \(file.lastPathComponent), \(engine), room \(engine.room), \(String(format: "%.1f", Date().timeIntervalSince(began))) s")
            tell(document)
            #expect(document.notes?.first?.kind == .summary)
        }
    }

    private func speak(_ text: String, _ voice: String) throws -> [Int16] {
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).wav")
        defer { try? FileManager.default.removeItem(at: file) }
        let say = Process()
        say.executableURL = URL(filePath: "/usr/bin/say")
        say.arguments = ["-v", voice, "-o", file.path, "--data-format=LEI16@16000", text]
        try say.run()
        say.waitUntilExit()
        let sound = try AVAudioFile(forReading: file, commonFormat: .pcmFormatInt16, interleaved: true)
        let buffer = try #require(AVAudioPCMBuffer(pcmFormat: sound.processingFormat, frameCapacity: AVAudioFrameCount(sound.length)))
        try sound.read(into: buffer)
        return Array(UnsafeBufferPointer(start: buffer.int16ChannelData![0], count: Int(buffer.frameLength)))
    }

    /// Draws a page into `CLEMII_PICTURES`, light and dark, without showing a window.
    private func picture(_ controller: NSViewController, _ name: String) async throws {
        guard let folder = ProcessInfo.processInfo.environment["CLEMII_PICTURES"], !folder.isEmpty else { return }
        try await picture(controller, name, NSSize(width: 808, height: 668), folder)
    }

    /// The upright pill over a coloured ground, as over a call.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]?.isEmpty == false)) func drawsThePill() async throws {
        let states: [MeetingPill.State] = [.recording(seconds: 754), .recording(seconds: 4_210), .noSound(seconds: 31), .ended(seconds: 1_830), .paused(seconds: 95), .saved(note: nil), .saved(note: "The call was silent."), .question(app: "Zoom")]
        let view = HStack(alignment: .top, spacing: 24) { ForEach(states.indices, id: \.self) { PillView(state: states[$0]) { _ in } }; PillView(state: .recording(seconds: 754), isOpen: true) { _ in } }
            .padding(24).background(Color(red: 0.45, green: 0.55, blue: 0.6))
        let host = NSHostingController(rootView: view)
        try await picture(host, "pill", host.view.fittingSize, ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!)
    }

    private func picture(_ controller: NSViewController, _ name: String, _ size: NSSize, _ folder: String) async throws {
        guard !folder.isEmpty else { return }
        for look in [NSAppearance.Name.aqua, .darkAqua] {
            let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.appearance = NSAppearance(named: look)
            window.contentViewController = controller
            window.setContentSize(size)
            try await Task.sleep(for: .milliseconds(900))
            let view = window.contentView!
            view.layoutSubtreeIfNeeded()
            let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            window.appearance!.performAsCurrentDrawingAppearance {
                NSGraphicsContext.saveGraphicsState()
                NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)
                NSColor.windowBackgroundColor.setFill()
                view.bounds.fill()
                NSGraphicsContext.restoreGraphicsState()
            }
            view.cacheDisplay(in: view.bounds, to: image)
            try image.representation(using: .png, properties: [:])!.write(to: URL(filePath: folder).appending(path: "\(name)-\(look == .aqua ? "light" : "dark").png"))
            window.contentViewController = nil
        }
    }
}
