import AppKit
import ClemiiMeetings
import Combine
import NaturalLanguage
import OSLog

/// Everything about meetings in one place: notices calls, asks, records, has the text written and
/// says what is going on. Pages, pill and menu only show it.
@MainActor
final class Meetings {
    static let shared = Meetings(store: MeetingStore(root: AIModelStorage.root.deletingLastPathComponent().appending(path: "Meetings", directoryHint: .isDirectory)))

    enum Writing: Equatable { case downloading(Double), writing }
    /// How much of the models has arrived, while they are downloaded, and what had to come.
    private var download: MeetingModels?, coming = MeetingModels(words: 0, voices: 0)

    let store: MeetingStore
    /// Something a page shows has changed: the list, the recording or the writing.
    let changed = PassthroughSubject<Void, Never>()
    var onShow: (String) -> Void = { _ in }
    var onMessage: (String) -> Void = { _ in }
    var onMicrophoneMissing: () -> Void = {}

    private var session: MeetingSession?, starting = false
    /// The program whose call is asked about or recorded.
    private var call: CallApp?, asking = false, callIsOver = false
    private var clock: Task<Void, Never>?

    private let scribe = MeetingScribe()
    private var writing: String?
    private var queue: [String] = [], work: Task<Void, Never>?
    /// Meetings in the Trash: a page still open must not bring them back.
    private var gone: Set<String> = [], deleting: Set<String> = []
    private(set) var summaries: [String: MeetingPageController.Summary] = [:]
    /// The page that is open: what is written for its meeting goes through it.
    weak var openPage: MeetingViewController?
    /// What is searched for in the list, and the passage a chosen result leads to. The page that is
    /// open shows it, or the one that is still being opened.
    var sought: (words: [String], passage: (meeting: String, block: String)?) = ([], nil) { didSet { openPage?.find() } }
    /// How many versions are on their way to the disk, and those that did not get there.
    private var unsaved = 0, failed: [String: MeetingDocument] = [:]
    /// Files being read right now.
    private var adding = 0
    var isAdding: Bool { adding > 0 }
    private var saving: Task<Void, Never>?, summing: Task<Void, Never>?, idle: [() -> Void] = []

    private lazy var pill = MeetingPill { [weak self] in self?.answered($0) }
    private lazy var watcher = CallWatcher(began: { [weak self] in self?.began($0) }, over: { [weak self] in self?.over($0) })

    init(store: MeetingStore) { self.store = store }

    /// For the start of the app: completes what was cut off, and looks out for calls.
    func start() {
        if asksForCalls { watcher.start() }
        let system = NSWorkspace.shared.notificationCenter
        sleeping = [
            system.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.fallsAsleep() } },
            system.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.wokeUp() } },
        ]
        Task {
            _ = await MeetingSession.recover(in: store)
            for id in await store.pending() where id != session?.id { write(id) }
            changed.send()
        }
    }

    private var sleeping: [any NSObjectProtocol] = [], pausedBySleep = false

    /// Whoever closes the Mac does not expect it to listen when it is opened again, perhaps hours later.
    func fallsAsleep() {
        guard let session else { return }
        Task {
            guard await !session.recorder.status.isPaused else { return }
            pausedBySleep = true
            await session.recorder.pause()
            await look()
        }
    }

    func wokeUp() {
        guard pausedBySleep, isRecording else { return }
        pausedBySleep = false
        onMessage("Recording paused while your Mac slept")
    }

    // MARK: Asking

    private static let ask = "meetings.askForCalls", never = "meetings.neverAsk"
    var asksForCalls: Bool {
        get { UserDefaults.standard.object(forKey: Self.ask) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: Self.ask)
            if newValue { watcher.start() } else { watcher.stop(); if asking { withdraw() } }
        }
    }
    /// Programs that are never asked about, by the name people know.
    var neverAsked: [String] {
        get { UserDefaults.standard.stringArray(forKey: Self.never) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: Self.never) }
    }

    private func began(_ app: CallApp) {
        if isRecording {
            // Started by hand before the call, or the same call goes on.
            if call == nil || call == app { call = app; callIsOver = false }
            return
        }
        guard !starting, !asking, !neverAsked.contains(app.name) else { return }
        (call, asking) = (app, true)
        pill.state = .question(app: app.name)
    }

    private func over(_ app: CallApp) {
        guard app == call else { return }
        if asking { withdraw() } else if isRecording { callIsOver = true }
    }

    private func withdraw() {
        (call, asking) = (nil, false)
        pill.state = nil
    }

    private func answered(_ answer: MeetingPill.Answer) {
        switch answer {
        case .record: let app = call; withdraw(); record(app)
        case .notNow: withdraw()
        case .never: if let call { neverAsked = Array(Set(neverAsked + [call.name])).sorted() }; withdraw()
        case .pause, .resume:
            guard let session else { return }
            Task {
                if answer == .pause { await session.recorder.pause() } else { await session.recorder.resume() }
                await look()
            }
        case .mark:
            guard let session else { return }
            Task {
                do { try await session.mark(); pill.confirmMark() } catch { onMessage("The mark could not be saved") }
            }
        case .stop: stop()
        case .show: hideSaved(); if let saved { onShow(saved) }
        }
    }

    // MARK: Recording

    var isRecording: Bool { session != nil }
    private(set) var seconds = 0

    func toggle() { isRecording ? stop() : record() }

    /// Records, by hand or for the call that was asked about.
    func record(_ app: CallApp? = nil) {
        guard !isRecording, !starting else { return }
        if asking { withdraw() }
        starting = true
        Task {
            defer { starting = false; changed.send() }
            guard await PermissionsChecker.requestMicrophone() else { return onMicrophoneMissing() }
            let app = app ?? watcher.running.first
            do {
                session = try await MeetingSession.start(title: app.map { "\($0.name) meeting" } ?? "Meeting", in: store)
            } catch {
                AppDelegate.log.error("Meeting did not start: \(error.localizedDescription, privacy: .public)")
                return onMessage("The recording could not start")
            }
            (call, callIsOver, seconds) = (app, false, 0)
            pill.state = .recording(seconds: 0)
            clock = Task { [weak self] in
                while !Task.isCancelled {
                    await self?.look()
                    // The sound is only looked at while somebody looks at it.
                    try? await Task.sleep(for: .milliseconds(self?.pill.isOpen == true ? 100 : 500))
                }
            }
            // The first time the models come from the internet: use the time of the meeting.
            // They are not kept in memory for it.
            getReady()
        }
    }

    /// What a first look at Meetings says about the models.
    enum Setup: Equatable { case missing(megabytes: MeetingModels, failed: Bool), downloading(megabytes: MeetingModels, here: MeetingModels), ready }
    private var didFail = false
    /// Stand in for the models in tests and previews.
    var pretended: Setup?, rehearsal: (() -> Void)?

    func setup() async -> Setup {
        if let pretended { return pretended }
        if let download { return .downloading(megabytes: coming, here: download) }
        let megabytes = await scribe.missing()
        return megabytes.total == 0 ? .ready : .missing(megabytes: megabytes, failed: didFail)
    }

    /// Downloads the models if they are not there; they are not kept in memory for it.
    func getReady() {
        if let rehearsal { return rehearsal() }
        guard pretended == nil, work == nil else { return }
        didFail = false
        work = Task {
            if await !scribe.isDownloaded() {
                do { try await prepare() } catch {
                    didFail = true
                    AppDelegate.log.error("Models not downloaded: \(error.localizedDescription, privacy: .public)")
                }
                await scribe.unload()
                // Without the voices everything still works, but then it is not all there.
                if await !scribe.isDownloaded() { didFail = true }
            }
            work = nil
            changed.send()
            next()
        }
    }

    private func look() async {
        guard let session else { return }
        let status = await session.recorder.status
        guard self.session === session else { return }
        if status.isFull {
            onMessage("The disk is full. The meeting is saved up to here.")
            return stop()
        }
        seconds = Int(status.seconds)
        pill.state = Self.state(status, inCall: call != nil, callIsOver: callIsOver)
        if pill.isOpen { pill.hear(await session.recorder.levels, count: await session.recorder.levelCount, isCall: call != nil) }
    }

    /// Missing sound is said while something can still be done about it.
    static func state(_ status: MeetingRecorder.Status, inCall: Bool, callIsOver: Bool) -> MeetingPill.State {
        let seconds = Int(status.seconds)
        if status.isPaused { return .paused(seconds: seconds) }
        if callIsOver { return .ended(seconds: seconds) }
        // Somebody waiting alone in a call hears nothing for a while.
        let silent = seconds >= 10 && !status.microphoneHeard || seconds >= 30 && inCall && !status.callHeard
        return status.isInterrupted || silent ? .noSound(seconds: seconds) : .recording(seconds: seconds)
    }

    func stop() { Task { await finish(show: true) } }

    private func finish(show: Bool) async {
        guard let session else { return }
        self.session = nil
        clock?.cancel()
        pill.state = nil
        let status = await session.recorder.status, wasCall = call != nil
        (call, callIsOver, pausedBySleep) = (nil, false, false)
        // Without the permission macOS gives silence, not an error. Outside a known call it may be right.
        var note = status.callHeard ? nil : wasCall ? "The call was silent." : "Only your microphone was heard."
        do { _ = try await session.stop() } catch {
            note = "It may be incomplete."
            AppDelegate.log.error("Meeting not completed: \(error.localizedDescription, privacy: .public)")
        }
        changed.send()
        guard show else { return }
        write(session.id)
        // Nothing comes to the front by itself: a call may still be going on.
        if NSApp.isActive { onShow(session.id); if let note { onMessage(note) } } else { showSaved(session.id, note) }
        rest()
    }

    /// The meeting the pill offers to open for a few seconds.
    private var saved: String?, leaving: Task<Void, Never>?

    private func showSaved(_ id: String, _ note: String?) {
        saved = id
        pill.state = .saved(note: note)
        leaving?.cancel()
        leaving = Task { [weak self] in
            try? await Task.sleep(for: .seconds(note == nil ? 6 : 12))
            if !Task.isCancelled { self?.hideSaved() }
        }
    }

    private func hideSaved() {
        leaving?.cancel()
        // By now it may ask about the next call.
        if case .saved = pill.state { pill.state = nil }
    }

    // MARK: Writing

    /// Puts a meeting in line to be written.
    func write(_ id: String) {
        guard writing != id, !queue.contains(id) else { return }
        queue.append(id)
        next()
        changed.send()
    }

    /// The state of one meeting that is not written yet, or nothing if nobody works on it.
    func state(of id: String) -> Writing? {
        guard writing == id || queue.contains(id) else { return nil }
        guard let download, coming.total > 0 else { return .writing }
        return .downloading((download.words * coming.words + download.voices * coming.voices) / coming.total)
    }

    private func prepare() async throws {
        defer { download = nil; changed.send() }
        coming = await scribe.missing()
        try await scribe.prepare { [weak self] in self?.download = $0; self?.changed.send() }
    }

    private func next() {
        guard work == nil else { return }
        guard !queue.isEmpty else {
            // Large models go when the last meeting is done.
            if !isRecording { work = Task { await scribe.unload(); work = nil; if !queue.isEmpty { next() } } }
            return rest()
        }
        let id = queue.removeFirst()
        writing = id
        work = Task {
            let awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleSystemSleepDisabled], reason: "Writing down a meeting")
            defer { ProcessInfo.processInfo.endActivity(awake) }
            do {
                // Before the try is counted: no network is not the recording's fault.
                try await prepare()
                if let (document, folder) = try await store.beginWriting(id) {
                    try await store.finishWriting(try await scribe.write(document, in: folder))
                    if MeetingNotes.isOn { summarise(id) }
                }
            } catch {
                AppDelegate.log.error("Meeting not written: \(error.localizedDescription, privacy: .public)")
            }
            (writing, work) = (nil, nil)
            changed.send()
            next()
        }
    }

    // MARK: Summing up

    /// Writes the notes beside the transcript. The text is there before, and stays if this fails.
    func summarise(_ id: String, focus: String? = nil) {
        guard summaries[id] != .working else { return }
        summaries[id] = .working
        changed.send()
        let before = summing
        summing = Task {
            // One after the other: two at once would push each other aside.
            await before?.value
            // One large model at a time: the text of all meetings comes first.
            while work != nil { await work?.value; await Task.yield() }
            var state: MeetingPageController.Summary = .none
            do {
                guard let document = try await current(id), MeetingSummary.isWorthwhile(document) else { summaries[id] = nil; return changed.send() }
                // Apple Intelligence may have been turned on, or finished its download, since the start.
                LLMRuntime.shared.refreshAppleAvailability()
                let engines = MeetingNotes.engines
                guard !engines.isEmpty else { throw MeetingNotes.Undecided() }
                let awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleSystemSleepDisabled], reason: "Summing up a meeting")
                defer { ProcessInfo.processInfo.endActivity(awake) }
                let (notes, title) = try await write(document, focus: focus, with: engines)
                await deliver(notes, title: title, to: id)
            } catch is CancellationError where gone.contains(id) {
                // Deleted meanwhile: nothing to say.
            } catch let error as MeetingNotes.Undecided {
                state = .undecided(error.localizedDescription)
            } catch let error as ChatGPTError {
                state = .failed(ChatGPTAccount.message(for: error))
            } catch {
                AppDelegate.log.error("Meeting not summed up: \(error.localizedDescription, privacy: .public)")
                state = .failed("The summary did not work out.")
            }
            summaries[id] = state == .none ? nil : state
            changed.send()
        }
    }
    private static let stepsIn = "ChatGPT could not answer. Your notes are written on this Mac."

    /// The first one writes; if that does not work out, the next one does.
    private func write(_ document: MeetingDocument, focus: String?, with engines: [MeetingNotes.Engine]) async throws -> (notes: [MeetingDocument.Note], title: String) {
        for (index, engine) in engines.enumerated() {
            let runtime = LLMRuntime.shared
            var borrowed: LLMRuntime.QwenModel?
            if case .qwen(let model) = engine, runtime.qwenState(for: model) != .warm { borrowed = model }
            defer {
                // Gigabytes nobody else asked for.
                if let borrowed, waiting == 0, LLMRuntime.QwenModel(provider: Settings.shared.llmProvider) != borrowed { runtime.unloadQwen() }
            }
            do {
                return try await MeetingSummary.write(document, focus: focus, length: MeetingNotes.length, room: engine.room) { [weak self] in
                    guard let self else { throw CancellationError() }
                    return try await askQuietly($0, $1, $2, engine) { [weak self] in try self?.mayGoOn(document.id, engine) }
                }
            } catch is Switched where index + 1 < engines.count {
                continue
            } catch where index + 1 < engines.count && !(error is CancellationError) {
                AppDelegate.log.error("Summary goes on with the next engine: \(error.localizedDescription, privacy: .public)")
                onMessage(Self.stepsIn)
            }
        }
        throw MeetingNotes.Undecided()
    }

    /// Somebody chose a model on this Mac while ChatGPT was reading.
    private struct Switched: Error {}
    /// Asked before every part: nothing more is sent once the choice is taken back or the meeting is deleted.
    private func mayGoOn(_ id: String, _ engine: MeetingNotes.Engine) throws {
        if gone.contains(id) { throw CancellationError() }
        if engine == .chatGPT, MeetingNotes.chosen != .chatGPT { throw Switched() }
    }

    private struct Busy: LocalizedError { var errorDescription: String? { "A recording is being written down. Try again when it is done." } }
    /// The model was loaded only for an answer, and is let go when no other wish follows.
    private var isBorrowed = false, giveBack: Task<Void, Never>?

    /// How many people wait for an answer right now, with the page open.
    private var waiting = 0
    private func waited() async throws { while waiting > 0 { try await Task.sleep(for: .milliseconds(200)) } }

    /// For a summary: what somebody waits for goes first.
    func askQuietly(_ instructions: String, _ text: String, _ schema: String, _ engine: MeetingNotes.Engine, may: @MainActor @Sendable () throws -> Void = {}) async throws -> String {
        var instructions = instructions
        // Apple's model slips into the language of its instructions.
        if engine == .apple, let language = NLLanguageRecognizer.dominantLanguage(for: text), let name = Locale(identifier: "en").localizedString(forLanguageCode: language.rawValue) {
            instructions += "\nThe meeting was held in \(name): every title, sentence and task you write is in \(name)."
        }
        return try await Self.ask(instructions, text, schema, engine) { try await waited(); try await may() }
    }

    /// An answer somebody waits for: a passage of the notes that should be different.
    func ask(_ instructions: String, _ text: String, _ schema: String, freedom: Double = 0) async throws -> String {
        LLMRuntime.shared.refreshAppleAvailability()
        let engines = MeetingNotes.engines
        guard let first = engines.first else { throw MeetingNotes.Undecided() }
        waiting += 1
        defer { waiting -= 1 }
        do { return try await ask(instructions, text, schema, first, freedom) } catch let error as ChatGPTError {
            guard engines.count > 1, !Task.isCancelled else { throw Unanswered(errorDescription: ChatGPTAccount.message(for: error)) }
            onMessage(Self.stepsIn)
            // The question was made for a large model; one on this Mac may have to say that it is too long.
            return try await ask(instructions, text, schema, engines[1], freedom)
        }
    }
    private struct Unanswered: LocalizedError { var errorDescription: String? }

    private func ask(_ instructions: String, _ text: String, _ schema: String, _ engine: MeetingNotes.Engine, _ freedom: Double) async throws -> String {
        guard case .qwen(let model) = engine else { return try await Self.ask(instructions, text, schema, engine, freedom: freedom) {} }
        let runtime = LLMRuntime.shared
        // A recording being written has a large model of its own; two at once are too much for a small Mac.
        guard writing == nil else { throw Busy() }
        if runtime.qwenState(for: model) != .warm { isBorrowed = true }
        giveBack?.cancel()
        defer {
            // A second wish often follows the first, so the model stays a little longer.
            if isBorrowed { giveBack = Task { [weak self] in
                try? await Task.sleep(for: .seconds(60))
                guard let self, !Task.isCancelled, waiting == 0, !summaries.values.contains(.working) else { return }
                isBorrowed = false
                if LLMRuntime.QwenModel(provider: Settings.shared.llmProvider) != model { runtime.unloadQwen() }
            } }
        }
        return try await Self.ask(instructions, text, schema, engine, freedom: freedom) {}
    }

    /// Dictation goes first: it ends a running answer, which is then asked for again.
    private static func ask(_ instructions: String, _ text: String, _ schema: String, _ engine: MeetingNotes.Engine, freedom: Double = 0, before: @Sendable () async throws -> Void) async throws -> String {
        for _ in 0..<40 {
            try await before()
            do {
                switch engine {
                case .qwen(let model): return try await LLMRuntime.shared.fillInForm(instructions: instructions, text: text, schema: schema, model: model, freedom: freedom)
                case .apple: return try await LLMRuntime.shared.fillInFormApple(instructions: instructions, text: text, schema: schema, freedom: freedom)
                case .chatGPT: return try await MeetingNotes.askChatGPT(instructions, text, schema)
                }
            } catch is CancellationError {
                try Task.checkCancellation()
                try await Task.sleep(for: .seconds(4))
            }
        }
        throw CancellationError()
    }

    /// The meeting as it is now, with what was typed a moment ago.
    private func current(_ id: String) async throws -> MeetingDocument? {
        if let page = openPage, page.id == id { page.flushUnlessTrying() }
        return try await open(id)?.document
    }

    private func deliver(_ notes: [MeetingDocument.Note], title: String, to id: String) async {
        guard !gone.contains(id) else { return }
        if let page = openPage, page.id == id { return page.add(notes, title: title) }
        guard var document = try? await open(id)?.document else { return }
        // Opened while it was read: then through the page after all.
        if let page = openPage, page.id == id { return page.add(notes, title: title) }
        document.notes = MeetingSummary.renew(document.notes, with: notes)
        if Self.isUnnamed(document.title), !title.isEmpty { document.title = title }
        save(document)
        await saving?.value
    }

    /// Still called what clemii called it, such as "Zoom meeting".
    static func isUnnamed(_ title: String) -> Bool { title == "Meeting" || title.hasSuffix(" meeting") && CallApp.names.contains(String(title.dropLast(" meeting".count))) }

    // MARK: From somewhere else

    /// Takes in transcripts and recordings and opens the last one. Each gets its summary like a recording made here.
    func add(_ files: [URL]) {
        adding += 1
        Task {
            defer { adding -= 1; rest() }
            var failed: (name: String, why: String)?, last: String?
            for file in files {
                do {
                    if SoundImport.reads(file) {
                        last = try await SoundImport.add(file, to: store).id
                        write(last!)
                        continue
                    }
                    let document = try await Task.detached { try TranscriptImport.read(file) }.value
                    take(document)
                    last = document.id
                } catch { failed = (file.lastPathComponent, error.localizedDescription) }
            }
            if let last { onShow(last) }
            guard let failed else { return }
            let alert = NSAlert()
            (alert.messageText, alert.informativeText) = ("“\(failed.name)” was not added", failed.why)
            if let window = NSApp.keyWindow { alert.beginSheetModal(for: window) { _ in } } else { onMessage(failed.why) }
        }
    }

    func addExample() {
        let example = TranscriptImport.example
        take(example)
        onShow(example.id)
    }

    private func take(_ document: MeetingDocument) {
        save(document)
        if MeetingNotes.isOn, document.notes?.isEmpty != false { summarise(document.id) }
    }

    func chooseFiles(for window: NSWindow?) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = TranscriptImport.types + SoundImport.types
        panel.allowsMultipleSelection = true
        panel.prompt = "Add"
        panel.message = "A recording, or a transcript from Teams, Zoom or Meet"
        let done: (NSApplication.ModalResponse) -> Void = { [weak self] in if $0 == .OK { self?.add(panel.urls) } }
        if let window { panel.beginSheetModal(for: window, completionHandler: done) } else { panel.begin(completionHandler: done) }
    }

    // MARK: Pages

    /// One after the other, so an older version never replaces a newer one.
    func save(_ document: MeetingDocument) {
        guard !gone.contains(document.id) else { return }
        let before = saving
        unsaved += 1
        saving = Task {
            await before?.value
            do {
                try await store.save(document)
                failed[document.id] = nil
            } catch {
                // Kept, and tried again with the next change or at the end.
                if !gone.contains(document.id) { failed[document.id] = document }
                onMessage("The meeting could not be saved")
            }
            unsaved -= 1
            changed.send()
        }
    }

    func open(_ id: String) async throws -> (document: MeetingDocument, entry: MeetingStore.Entry)? {
        await saving?.value
        guard let entry = await store.list().first(where: { $0.id == id }) else { return nil }
        if let kept = failed[id] { return (kept, entry) }
        return (try await store.open(id), entry)
    }

    func find(_ wanted: String) async -> [String: MeetingSearch.Found] { await store.find(wanted) }

    func delete(_ id: String) {
        guard session?.id != id else { return }
        queue.removeAll { $0 == id }
        gone.insert(id)
        deleting.insert(id)
        failed[id] = nil
        Task {
            defer { deleting.remove(id) }
            await saving?.value
            do { try await store.delete(id) } catch { gone.remove(id); onMessage("The meeting could not be deleted") }
            changed.send()
        }
    }

    /// The one being recorded is not in the list: there is nothing to read yet.
    func list() async -> [MeetingStore.Entry] {
        await saving?.value
        let all = await store.list()
        // Put back from the Trash in Finder: there again.
        gone.subtract(all.map(\.id).filter { !deleting.contains($0) })
        return all.filter { $0.id != session?.id && !gone.contains($0.id) }
    }

    // MARK: The end of the app

    /// An update must not end a recording or a text being written.
    var isIdle: Bool { !isRecording && !starting && !isAdding && writing == nil && queue.isEmpty }
    func whenIdle(_ action: @escaping () -> Void) { if isIdle { action() } else { idle.append(action) } }
    private func rest() {
        guard isIdle else { return }
        let waiting = idle
        idle = []
        for action in waiting { action() }
    }

    var hasUnsaved: Bool { isRecording || unsaved > 0 || !failed.isEmpty || writing != nil }
    /// Completes the recording and what was typed. Its text is written at the next start.
    func close() async {
        await finish(show: false)
        await saving?.value
        for document in failed.values { save(document) }
        await saving?.value
        // Quitting is no failed try.
        if let writing { await store.pauseWriting(writing) }
    }
}
