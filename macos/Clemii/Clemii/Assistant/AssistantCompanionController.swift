import AppKit
import Combine
import SwiftUI

@MainActor
final class AssistantCompanionController: NSObject, ObservableObject {
    enum Phase { case ready, listening, transcribing, thinking, speaking, review, acting, stopped }
    @Published private(set) var phase: Phase = .ready
    @Published private(set) var status = "Hold \(ClemiiShortcuts.chord(.assistant).displayName) and tell me what you need." {
        didSet { if status != oldValue { stageStartedAt = Date() } }
    }
    @Published private(set) var stageStartedAt = Date()
    @Published private(set) var response = ""
    @Published private(set) var spokenText = ""
    /// Your words as they were understood.
    @Published private(set) var heard = ""
    @Published private(set) var outcome: OrbitOutcome?
    @Published private(set) var finding: Finding?
    var sources: [OrbitResearch.Source] { progress?.facts?.sources ?? [] }
    private var research: (() -> Void)?, isSkipped = false
    var forecast: any OrbitForecast = OpenMeteo.shared
    var memories = OrbitMemories.shared
    @Published private(set) var sourceName = "Your Mac"
    @Published private(set) var voiceStatus = "Kokoro · English · On this Mac"
    /// A short note about the last answer, such as ChatGPT falling back to this Mac.
    @Published private(set) var notice: String?
    @Published private(set) var level: Float = 0
    @Published private(set) var pending: CoworkerReply?
    /// Something that cannot be taken back waits for a yes. Silence means no.
    struct Question { let reply: CoworkerReply, context: CoworkerContext, choice: String?, around: String?, quick: Quick?, asked = ContinuousClock.now }
    @Published private(set) var question: Question?
    private var questionTimer: Task<Void, Never>?
    private var recoveries = 0, refills = 0, detours = 0
    /// Steps the last answer already named, and whether more is left after them.
    private var planned: (steps: [CoworkerReply.Next], more: Bool) = ([], false)
    /// A list of suggestions is open. The rest of the plan waits until one is chosen.
    private var isPlanHeld = false
    /// Looked at again only because the request named more steps. The same control once more would be a mistake then.
    private var halfway: String?
    /// What already got a yes in this run.
    private var chosen: String?, agreed = Set<String>()
    @Published var expanded = false
    @Published private(set) var waitingForInput = false
    @Published var voiceEnabled: Bool
    var onSettings: (() -> Void)?
    var onMicrophone: (() -> Void)?
    var onCancelRecording: (() -> Void)?
    private(set) var recordingTurnID: UUID?
    private(set) var history: [CoworkerTurn] = []
    private var context: CoworkerContext?
    private var pendingContext: CoworkerContext?
    private var sourceApplication: NSRunningApplication?
    private let generator: any CoworkerGenerating
    private let voice: any CoworkerSpeaking
    private let contextCapture: (NSRunningApplication?) async -> CoworkerContext
    private let usesLocalModels: Bool
    private var task: Task<Void, Never>?
    private var deadline: Task<Void, Never>?
    private var hideTask: Task<Void, Never>?
    private var operationID = UUID()
    private var conversationID = UUID()

    private var lastInteraction = Date.distantPast
    private var panel: CompanionPanel?
    private var pointer: NSPanel?
    private let flight = OrbitFlight(), spot = OrbitSpot()
    private let mode: () -> OrbitMode
    private let openApp: (CoworkerInstantCommand.App) async throws -> Bool
    private let moveAct: (OrbitMove, NSRunningApplication?) async throws -> Bool
    private let menu: (String, NSRunningApplication) async -> OrbitMenu.Command?
    private let chooseMenu: (OrbitMenu.Command, NSRunningApplication) async throws -> Bool
    private var mutationInFlight = false
    private var lastEdit: (any CoworkerRevisionDestination)?
    private var globalMonitor: Any?
    private var localMonitor: Any?
    private var lastRequest = ""
    private var progress: CoworkerProgress?
    private var subscriptions = Set<AnyCancellable>()
    #if DEBUG
    private var diagnosticTrace: CoworkerTrace?
    #endif

    init(generator: (any CoworkerGenerating)? = nil,
         voice: (any CoworkerSpeaking)? = nil,
         capture: ((NSRunningApplication?) async -> CoworkerContext)? = nil,
         voiceEnabled: Bool? = nil,
         openApp: ((CoworkerInstantCommand.App) async throws -> Bool)? = nil,
         moveAct: ((OrbitMove, NSRunningApplication?) async throws -> Bool)? = nil,
         mode: @escaping () -> OrbitMode = { .current },
         menu: @escaping (String, NSRunningApplication) async -> OrbitMenu.Command? = { await OrbitMenu.command(for: $0, in: $1) },
         chooseMenu: @escaping (OrbitMenu.Command, NSRunningApplication) async throws -> Bool = { try await OrbitMenu.choose($0, in: $1) }) {
        (self.menu, self.chooseMenu) = (menu, chooseMenu)
        self.mode = mode
        self.moveAct = moveAct ?? { try await $0.perform(in: $1) }
        self.openApp = openApp ?? CoworkerInstantCommand.open
        self.generator = generator ?? CoworkerLocalGenerator()
        self.voice = voice ?? CoworkerVoice.shared
        self.contextCapture = capture ?? CoworkerContext.capture
        self.usesLocalModels = generator == nil
        self.voiceEnabled = voiceEnabled ?? CoworkerVoiceChoice.speaks
        super.init()
        // Turned on or off in clemii AI, it counts for the conversation that is going on.
        if voiceEnabled == nil {
            CoworkerVoiceChoice.changes.sink { [weak self] in
                guard let self, self.voiceEnabled != CoworkerVoiceChoice.speaks else { return }
                self.toggleVoice()
            }.store(in: &subscriptions)
        }
        self.voice.onStatus = { [weak self] text in self?.voiceStatus = text }
        self.voice.onUtterance = { [weak self] text in
            guard let self else { return }
            self.spokenText = text ?? ""
            #if DEBUG
            self.diagnosticTrace?.event(text == nil ? "voice.utterance_ended" : "voice.utterance_started",
                                       text.map { ["text": $0] } ?? [:])
            #endif
            if text != nil, self.phase == .speaking { self.status = "Speaking" }
        }
        objectWillChange.sink { [weak self] in
            DispatchQueue.main.async { self?.resize() }
        }.store(in: &subscriptions)
    }

    var canRecordRequest: Bool { !mutationInFlight }
    var isWorking: Bool { [.listening, .transcribing, .thinking, .speaking, .acting].contains(phase) }
    /// Where it is, how far, and how long already: facts, never a guess.
    func progressCaption(at now: Date) -> String {
        guard isWorking else { return phase == .ready && outcome == nil && heard.isEmpty ? "Hold \(ClemiiShortcuts.chord(.assistant).displayName) and talk" : "" }
        guard [.thinking, .acting, .transcribing].contains(phase) else { return phase == .listening ? sourceName : "" }
        var parts: [String] = []
        if let progress, !progress.checkpoints.isEmpty { parts.append("Step \(progress.checkpoints.count + 1)") }
        let seconds = max(0, Int(now.timeIntervalSince(stageStartedAt)))
        if seconds >= 2 { parts.append("\(seconds)s") }
        return parts.joined(separator: " \u{00B7} ")
    }
    func look(at now: Date) -> OrbitLook {
        var look = OrbitLook(phase: phase, status: status, level: Double(level), heard: heard, detail: progressCaption(at: now), outcome: outcome)
        if let finding, phase == .thinking { (look.ring, look.title, look.heard, look.detail) = (.finding, finding.title, "", finding.detail) }
        return look
    }
    var needsAccessibility: Bool { !AXIsProcessTrusted() }

    func open(from application: NSRunningApplication?) {
        guard !mutationInFlight else { stop(endingConversation: false); return }
        interrupt()
        if Date().timeIntervalSince(lastInteraction) > 900 { clearConversation() }
        sourceApplication = application
        sourceName = application?.localizedName ?? "Your Mac"
        lastInteraction = Date()
        phase = .ready
        (heard, outcome) = ("", nil)
        status = "Ready when you are"
        show()
        CoworkerInstantCommand.prepare()
        if usesLocalModels { LLMRuntime.shared.preload(provider: CoworkerModelSettings.provider) }
        if voiceEnabled { Task { [voice] in try? await voice.prepare() } }
    }

    func beginListening(from application: NSRunningApplication?) -> UUID? {
        guard canRecordRequest else { return nil }
        #if DEBUG
        diagnosticTrace?.finish("interrupted_by_new_turn")
        #endif
        open(from: application)
        let id = UUID()
        #if DEBUG
        diagnosticTrace = CoworkerDiagnostics.shared.begin(id: id, application: application)
        #endif
        recordingTurnID = id
        (early, lastHeard) = (nil, "")
        expanded = false
        waitingForInput = false
        panel?.orderOut(nil)
        if panel?.isKeyWindow == true { sourceApplication?.activate() }
        phase = .listening
        status = "Listening"
        response = ""
        level = 0
        // Start microphone capture before reading another process's AX tree.
        // The source application is bound above; the surface never takes its focus.
        context = nil
        Task { @MainActor [weak self] in
            guard let self, self.recordingTurnID == id else { return }
            let read = await self.contextCapture(application)
            guard self.recordingTurnID == id else { return }
            self.context = read
            if self.usesLocalModels, let observation = self.context?.observation {
                LLMRuntime.shared.readAhead(for: observation, provider: CoworkerModelSettings.provider)
            }
            #if DEBUG
            self.recordDiagnosticContext(self.context)
            #endif
        }
        return id
    }

    func captureState(_ state: String, turnID: UUID) {
        guard recordingTurnID == turnID else { return }
        #if DEBUG
        diagnosticTrace?.event("audio.state", ["state": state])
        #endif
        if state == "transcribing" { phase = .transcribing; status = "Understanding"; level = 0 }
        else if state != "listening" {
            recordingTurnID = nil
            phase = .ready
            outcome = .failed
            status = "A moment, please"
            response = state
            waitingForInput = true
            expanded = true
            #if DEBUG
            diagnosticTrace?.finish("audio_failed")
            #endif
        }
    }

    func updateLevel(_ value: Float) { if phase == .listening { level = value } }

    func receiveTranscript(_ text: String, sessionID: UUID) {
        guard recordingTurnID == sessionID else { return }
        #if DEBUG
        diagnosticTrace?.artifact(.transcript, text: text)
        diagnosticTrace?.event("transcription.completed", ["characters": String(text.count)])
        #endif
        recordingTurnID = nil
        let text = CoworkerInstantCommand.withoutName(text)
        if settleEarly(text, sessionID: sessionID) { return }
        submit(text)
    }

    func submit(_ text: String, continuing: Bool = false, feedback: String? = nil) {
        guard !mutationInFlight else { return }
        let request = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !request.isEmpty, request.utf8.count <= 4_000 else { status = "Try a shorter request."; phase = .ready; return }
        if !continuing, question != nil {
            if CoworkerCaution.isYes(request) { return answer(true) }
            if CoworkerCaution.isNo(request) { return answer(false) }
            question = nil
        }
        interrupt(goesOn: continuing)
        if !continuing || feedback != nil { planned = ([], false); isPlanHeld = false }
        if !continuing { progress = CoworkerProgress(goal: request, conversation: history); heard = request; recoveries = 0; refills = 0; detours = 0; chosen = nil; agreed = [] }
        outcome = nil
        lastRequest = request
        lastInteraction = Date()
        pending = nil
        expanded = false
        waitingForInput = false
        phase = .thinking
        status = "Thinking"
        response = ""
        notice = nil
        CoworkerModelSettings.fallbackNotice = nil
        if let context { return think(about: request, on: context, continuing: continuing, feedback: feedback) }
        let operation = operationID
        task = Task { [weak self] in
            guard let self else { return }
            let read = await contextCapture(sourceApplication)
            guard operationID == operation, !Task.isCancelled else { return }
            context = read
            think(about: request, on: read, continuing: continuing, feedback: feedback)
        }
    }

    /// What is being found out, as the pill shows it. Nil most of the time.
    struct Finding: Equatable { let title: String, detail: String }

    /// At most this long. Then it goes on with what there is.
    private static let patience = Duration.seconds(20)

    private func findOut(for request: String, on page: CoworkerObservation, operation: UUID) async throws -> OrbitResearch.Facts? {
        let now = Date(), need = OrbitResearch.need(for: request, now: now, calendar: .current)
        // Something left open always needs to know where many options are shown at once, also on a page that fits.
        let wantsBriefing = need?.isAll == false || need == nil && OrbitBriefing.isWanted(for: request, on: page, now: now, calendar: .current)
        guard need != nil || wantsBriefing else { return nil }
        deadline?.cancel()
        var facts = OrbitResearch.Facts()
        // Under a second nothing extra is shown.
        let began = ContinuousClock.now
        var shown = Finding(title: "", detail: "")
        func show(_ title: String, _ detail: String) { shown = .init(title: title, detail: detail); if began.duration(to: .now) > .seconds(1) { finding = shown } }
        let sign = Task { [weak self] in
            try await Task.sleep(for: .seconds(1))
            guard let self, self.operationID == operation, !shown.title.isEmpty else { return }
            self.finding = shown
        }
        defer { sign.cancel(); if operationID == operation { (finding, research) = (nil, nil) } }
        isSkipped = false

        if let need {
            show(need.warmth == nil ? "Finding the places around" : need.title, need.detail)
            let forecast = forecast
            if let found = try await patiently({ try await OrbitResearch.find(need, with: forecast, calendar: .current) }) { facts = found }
            else if need.warmth != nil {
                // Skipped, or nobody could say. It goes on, and says what it did not know.
                var local = need; local.warmth = nil
                facts = try await OrbitResearch.find(local, with: forecast, calendar: .current)
                facts.assumed = ["I didn\u{2019}t check the weather."]
                if need.isAll { facts.answer = "I couldn\u{2019}t get the forecast just now." }
            }
            guard operationID == operation else { return nil }
        }
        if wantsBriefing, !isSkipped {
            show("Finding out how to do this best", facts.known.isEmpty ? "Where to look, and what to set" : "Now where to search")
            let question = OrbitBriefing.question(request, window: page, known: facts.known, now: now, calendar: .current), generator = generator
            if let briefing = try await patiently({ try await generator.brief(question, for: request) }), operationID == operation {
                facts.known += briefing.known
                if !briefing.here, !briefing.place.isEmpty { facts.sources.append(.init(name: "\(briefing.place), a good place for this", detail: CoworkerModelSettings.provider == .chatGPT ? "Suggested by ChatGPT" : "Suggested by the model on this Mac")) }
            }
        }
        guard operationID == operation else { return nil }
        #if DEBUG
        diagnosticTrace?.event("research", ["known": facts.known.joined(separator: " | "), "skipped": String(isSkipped)])
        #endif
        progress?.facts = facts
        status = "Thinking"
        armDecisionDeadline(operation, seconds: 120)
        return facts
    }
    /// Nil when it was skipped, failed or took too long. Stopping everything still stops everything.
    private func patiently<T: Sendable>(_ work: @escaping @MainActor () async throws -> T?) async throws -> T? {
        let task = Task { try await work() }
        research = { task.cancel() }
        let clock = Task { try await Task.sleep(for: Self.patience); task.cancel() }
        defer { clock.cancel() }
        let found = await withTaskCancellationHandler { try? await task.value } onCancel: { task.cancel() }
        try Task.checkCancellation()
        return found ?? nil
    }
    /// Go on with what is known.
    func skipFinding() { isSkipped = true; research?() }

    /// Only a way that was gone to the end, without a detour and without a question.
    private func remember() {
        guard !mode().isYours(.press), detours == 0, recoveries == 0, let progress, !progress.hasReplanned, progress.facts == nil, progress.recalled == nil, let way = progress.way,
              let memory = OrbitMemory.learn(progress.goal, way.steps, in: way.place) else { return }
        memories.keep(memory)
    }

    private func say(_ answer: String, to request: String, operation: UUID) async throws {
        deadline?.cancel()
        response = answer
        history = Array((history + [.init(request: request, response: answer, artifact: "", outcome: "Looked up.")]).suffix(4))
        (phase, outcome, expanded) = (.ready, .worked, !voiceEnabled)
        if voiceEnabled {
            phase = .speaking
            status = "Preparing voice"
            do { try await voice.speak(answer) } catch is CancellationError { return } catch { voiceStatus = error.localizedDescription; expanded = true }
            guard operationID == operation else { return }
            phase = .ready
        }
        status = "Anything else?"
        scheduleHide()
        #if DEBUG
        diagnosticTrace?.finish("answered")
        #endif
    }

    private func think(about request: String, on observation: CoworkerContext, continuing: Bool, feedback: String?) {
        var input = CoworkerRequest(text: request, observation: observation.observation,
                                   history: progress?.conversation ?? history, now: Date(), timeZone: .current)
        input.checkpoints = progress?.checkpoints ?? []
        input.validationFeedback = feedback
        input.known = progress?.facts?.known ?? []
        #if DEBUG
        input.diagnosticTrace = diagnosticTrace
        diagnosticTrace?.beginStep(input.checkpoints.count)
        recordDiagnosticContext(observation)
        let trace = diagnosticTrace
        trace?.event("request.accepted", ["history_turns": String(history.count)])
        #endif
        let operation = operationID
        input.onStage = { [weak self] stage in
            guard let self, self.operationID == operation, self.phase == .thinking else { return }
            self.status = stage.label
            if stage == .choosingAction { self.armDecisionDeadline(operation, seconds: 60) }
        }
        armDecisionDeadline(operation, seconds: 120)
        task = Task { [weak self] in
            guard let self else { return }
            do {
                try progress?.checkBudget()
                var input = input
                if !continuing, let quick = await quick(for: request) {
                    guard operationID == operation else { return }
                    if let label = quick.asks {
                        let page = observation.observation, german = CoworkerCaution.isGerman(request)
                        return await ask(about: .init(message: "", action: .press, content: "", target: 0, start: "", minutes: 0),
                                         CoworkerCaution.question(menu: label, app: page.application, german: german), choice: nil, in: observation, operation: operation, quick: quick)
                    }
                    return try await perform(quick, for: request, operation: operation)
                }
                let typed = continuing || !input.observation.editable ? nil : OrbitMove.typing(request).map { CoworkerReply(message: "", action: .write, content: $0, target: 0, start: "", minutes: 0) }
                if !continuing {
                    planned.steps = CoworkerCaution.clicks(in: request); halfway = nil
                    // The same kind of request worked here before: the same way again, each step looked up and checked.
                    if planned.steps.isEmpty, typed == nil, !mode().isYours(.press), let place = OrbitMemory.place(of: input.observation), let way = memories.recall(request, in: place) {
                        planned = (way.steps, CoworkerCaution.wantsAnswer(request))
                        progress?.recalled = way.id
                    }
                }
                // A shortcut knows the page better than what the model foresaw from the page before.
                let now = continuing && !isPlanHeld && !planned.steps.isEmpty ? OrbitSkills.next(for: progress?.goal ?? request, on: input.observation, now: input.now, calendar: .current) : nil
                if now != nil { planned = ([], false) }
                let foreseen = !isPlanHeld ? await nextPlanned() : nil
                if let page = foreseen?.page { input = input.on(page.observation) }
                var observation = foreseen?.page ?? observation
                #if DEBUG
                input.diagnosticTrace = trace
                #endif
                let trip = foreseen == nil ? OrbitSkills.next(for: progress?.goal ?? request, on: input.observation, now: input.now, calendar: .current) : nil
                let candidate = trip ?? (continuing || foreseen != nil ? foreseen?.reply : typed ?? CoworkerDirectCommand.reply(to: request) ?? CoworkerInstantCommand.pressing(request)
                    .flatMap { CoworkerInstantCommand.control(named: $0, on: input.observation) }
                    .map { .init(message: "", action: .press, content: "", target: $0.id, start: "", minutes: 0) })
                    ?? (continuing ? nil : CoworkerItem.named(in: request, on: input.observation).map { .init(message: "", action: .press, content: "", target: $0.id, start: "", minutes: 0) })
                let direct = candidate.flatMap { reply in
                    input.observation.availableActions.map { $0.contains(reply.action) ? reply : nil } ?? reply
                }
                if direct == nil, input.observation.privacy == .app { throw CoworkerCautionError.yours(CoworkerCaution.privateApp(input.observation.application, german: CoworkerCaution.isGerman(request))) }
                // It all stands here already: read it and calculate, instead of setting filters first.
                // That nothing here fits is no answer yet: nobody has searched.
                if direct == nil, !continuing, CoworkerReader.canCompare(request, on: input.observation, now: input.now, calendar: .current), let best = try await generator.compare(for: input), !CoworkerReader.isNothing(best) {
                    guard operationID == operation else { return }
                    return try await say(best, to: request, operation: operation)
                }
                // Something that decides where to look is missing. It is found out once, before the first step.
                if direct == nil, !continuing, let facts = try await findOut(for: request, on: input.observation, operation: operation) {
                    guard operationID == operation else { return }
                    input.known = facts.known
                    if let answer = facts.answer { return try await say(answer, to: request, operation: operation) }
                }
                let need: CoworkerScreenObserver.Need = direct != nil || !generator.supportsImages ? .none
                    : CoworkerScreenObserver.need(request: request, observation: input.observation, isLocal: CoworkerModelSettings.provider != .chatGPT, isStuck: feedback != nil)
                // Where it only helps, nobody is asked for a permission and nothing fails without it.
                if need == .required || (need == .helps && PermissionsChecker.isScreenRecordingGranted) {
                    #if DEBUG
                    trace?.event("screen.capture_started")
                    #endif
                    status = "Looking at this window"
                    do { input.screenshot = try await CoworkerScreenObserver.capture(observation) } catch { if need == .required { throw error } }
                    #if DEBUG
                    if let picture = input.screenshot { trace?.artifact(.screenshot, picture) }
                    trace?.event("screen.capture_completed", ["bytes": String(input.screenshot?.count ?? 0)])
                    #endif
                    try Task.checkCancellation()
                    guard operationID == operation else { return }
                    status = "Thinking"
                }
                var reply: CoworkerReply
                #if DEBUG
                trace?.encoded(.replay, CoworkerReplaySnapshot(input, provider: CoworkerModelSettings.provider))
                trace?.event("routing", ["route": direct == nil ? "model" : "native_command", "screenshot_used": String(input.screenshot != nil)])
                #endif
                if let direct { reply = direct }
                else {
                    reply = try await generator.validatedResponse(to: input)
                    if let halfway, reply.action == .press, input.observation.elements.first(where: { $0.id == reply.target })?.label == halfway { throw CoworkerProgressError.noProgress }
                    let picks = reply.action == .press && input.observation.elements.first { $0.id == reply.target }?.role == "AXOption"
                    if !(isPlanHeld && picks) { planned = [.fill, .press].contains(reply.action) ? (reply.then, reply.more) : ([], false) }
                    // Everything that was said is set, not only what came to mind first.
                    if CoworkerForm.isWorthAsking(after: reply, to: input) {
                        let steps = try await generator.form(for: input)
                        try Task.checkCancellation()
                        guard operationID == operation else { return }
                        if let first = steps.first, let set = first.reply(on: input.observation, more: true) {
                            let plan = CoworkerForm.plan(Array(steps.dropFirst()), with: reply, on: input.observation, for: progress?.goal ?? request)
                            planned = plan
                            reply = .init(message: reply.message, action: set.action, content: set.content, target: set.target, start: "", minutes: 0, more: plan.more || !plan.steps.isEmpty)
                        }
                    }
                    isPlanHeld = false
                }
                try Task.checkCancellation()
                guard operationID == operation else { return }
                // What lies further down is shown first. Then everything after this, also a question, is about what the person sees.
                if [.press, .fill, .submitSearch, .searchPage].contains(reply.action), observation.observation.elements.first(where: { $0.id == reply.target })?.offscreen == true,
                   await observation.desktop?.show(reply) == true {
                    let shown = await contextCapture(observation.application)
                    try Task.checkCancellation()
                    guard operationID == operation else { return }
                    guard let target = CoworkerCaution.place(of: reply.target, in: observation.observation, on: shown.observation) else {
                        context = shown
                        return submit(progress?.goal ?? request, continuing: true, feedback: "The page changed while it was scrolled. Look at it again.")
                    }
                    reply = reply.aimed(at: target)
                    (observation, context) = (shown, shown)
                    input = input.on(shown.observation)
                }
                // In Show Me a text is shown, not typed.
                if mode().isYours(reply.action), [.write, .revise].contains(reply.action) { reply = .init(message: reply.content, action: .answer, content: "", target: 0, start: "", minutes: 0) }
                if mode().isYours(reply.action) { try progress?.checkBudget() }
                else if ![.answer, .diagram].contains(reply.action) {
                    try progress?.admit(reply, observation: input.observation)
                }
                #if DEBUG
                trace?.encoded(.reply, reply)
                trace?.event("reply.accepted", ["action": reply.action.rawValue, "target": String(reply.target)])
                #endif
                deadline?.cancel()
                response = reply.message
                notice = CoworkerModelSettings.fallbackNotice
                CoworkerModelSettings.fallbackNotice = nil
                let unverifiedCompletion = trip == nil && continuing && reply.action == .answer && !reply.message.trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix("?")
                    && !CoworkerCaution.isRead(reply.message, from: input.observation)
                if unverifiedCompletion, let receipt = progress?.receipt, !receipt.isEmpty {
                    // A model's terminal prose cannot certify that the remaining goal was
                    // completed. Report only native receipts, then return control by voice.
                    response = receipt + (receipt.hasSuffix("Have a look.") ? "" : " Have a look.")
                } else if direct == nil {
                    // Only now: the note names numbers that are not on the page.
                    let reply = continuing && reply.action == .answer ? reply.saying(CoworkerCaution.withoutClaims(reply.message)) : reply
                    response = reply.honest(about: .init(text: progress?.goal ?? request, observation: input.observation, history: [], now: input.now, timeZone: input.timeZone)).message
                }
                if direct == nil, reply.action == .answer, !response.hasSuffix("?"), let assumed = progress?.facts?.assumed, !assumed.isEmpty { response += " " + assumed.joined(separator: " ") }
                pending = reply.action == .answer ? nil : reply
                pendingContext = observation
                status = "Listening to you"
                phase = pending == nil ? .ready : .review
                if continuing, let previous = history.popLast() {
                    history.append(.init(request: previous.request, response: response,
                        artifact: reply.content.isEmpty ? previous.artifact : String(reply.content.prefix(3_000)), outcome: previous.outcome))
                } else {
                    history.append(.init(request: request, response: response,
                        artifact: String(reply.content.prefix(3_000)), outcome: "Proposed only; no action performed."))
                }
                history = Array(history.suffix(4))
                if mode().isYours(reply.action) { return try await pointOut(reply, in: observation, operation: operation) }
                if ![.answer, .diagram].contains(reply.action) {
                    let page = observation.observation, goal = progress?.goal ?? request
                    let isChoice = page.elements.first { $0.id == reply.target }.map { CoworkerCaution.isChoice($0, on: page) } == true
                    switch CoworkerCaution.judge(reply, on: page, goal: goal, around: isChoice ? observation.desktop?.surroundings(of: reply) : nil, agreed: agreed) {
                    case .go: applyPending()
                    case .ask(let label):
                        await ask(about: reply, CoworkerCaution.question(label: label, chosen: chosen?.isEmpty == true ? nil : chosen, on: page, german: CoworkerCaution.isGerman(goal)), choice: nil, in: observation, operation: operation)
                    case .choose(let what):
                        await ask(about: reply, CoworkerCaution.question(choice: what, on: page, german: CoworkerCaution.isGerman(goal)), choice: what, in: observation, operation: operation)
                    case .visit(let host):
                        await ask(about: reply, CoworkerCaution.question(visit: host, german: CoworkerCaution.isGerman(goal)), choice: nil, in: observation, operation: operation)
                    case .never(let why): pending = nil; throw CoworkerCautionError.yours(why)
                    }
                    return
                }
                if continuing, reply.action == .answer, !unverifiedCompletion, !response.hasSuffix("?") { remember() }
                goHome()
                waitingForInput = unverifiedCompletion || reply.message.trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix("?")
                expanded = reply.action == .diagram || !voiceEnabled
                if voiceEnabled {
                    phase = .speaking
                    status = "Preparing voice"
                    #if DEBUG
                    trace?.event("voice.started")
                    #endif
                    do { try await voice.speak(response) }
                    catch is CancellationError { return }
                    catch {
                        voiceStatus = error.localizedDescription; expanded = true
                        #if DEBUG
                        trace?.failure("voice.failed", error)
                        #endif
                    }
                    guard operationID == operation else { return }
                    phase = pending == nil ? .ready : .review
                }
                status = waitingForInput ? "Your turn" : "Anything else?"
                scheduleHide()
                #if DEBUG
                trace?.finish(waitingForInput ? "awaiting_voice_answer" : "answered")
                #endif
            } catch {
                #if DEBUG
                trace?.failure("generation.failed", error)
                trace?.finish(Task.isCancelled ? "cancelled" : "failed")
                #endif
                guard operationID == operation, !Task.isCancelled else { return }
                // The same step again leads nowhere. Once, another way is looked for on what is there now.
                if case CoworkerProgressError.noProgress = error, progress?.hasReplanned == false {
                    progress?.replan()
                    planned = ([], false) // `halfway` stays: what was pressed is not pressed again.
                    status = "Trying another way"
                    context = await contextCapture(observation.application)
                    guard operationID == operation, !Task.isCancelled else { return }
                    return submit(progress?.goal ?? request, continuing: true, feedback: CoworkerProgress.stuck)
                }
                deadline?.cancel()
                goHome()
                phase = .ready
                outcome = .failed
                status = "Let's adjust that"
                response = error.localizedDescription
                waitingForInput = true
                expanded = true
                if voiceEnabled {
                    phase = .speaking
                    do { try await voice.speak(response) } catch { }
                    guard operationID == operation else { return }
                    phase = Task.isCancelled ? .stopped : .ready
                }
            }
        }
    }

    /// The next step that was already named, on the page as it is now. A step whose control is not there within
    /// a second and a half, or not there exactly once, ends the plan: then the model looks for itself.
    private func nextPlanned() async -> (reply: CoworkerReply, page: CoworkerContext)? {
        guard let step = planned.steps.first, var page = context else { return nil }
        planned.steps.removeFirst()
        for attempt in 0..<4 {
            if attempt > 0 {
                do { try await Task.sleep(for: .milliseconds(400)) } catch { return nil }
                page = await contextCapture(page.application)
            }
            if let reply = step.reply(on: page.observation, more: planned.more || !planned.steps.isEmpty) {
                context = page
                return (reply, page)
            }
        }
        planned = ([], false)
        context = page
        // It looks different here now.
        if let id = progress?.recalled { memories.forget(id); progress?.recalled = nil }
        return nil
    }

    // MARK: Asking first

    private func ask(about reply: CoworkerReply, _ words: String, choice: String?, in context: CoworkerContext, operation: UUID, quick: Quick? = nil) async {
        pending = nil
        question = Question(reply: reply, context: context, choice: choice, around: choice == nil ? nil : context.desktop?.surroundings(of: reply), quick: quick)
        response = words
        (status, outcome, phase, waitingForInput, expanded) = ("Shall I?", nil, .ready, true, true)
        if let frame = context.desktop?.frame(for: reply) { point(at: frame) }
        #if DEBUG
        diagnosticTrace?.event("question.asked", ["choice": String(choice != nil)])
        #endif
        questionTimer?.cancel()
        questionTimer = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(60)) } catch { return }
            if self?.question != nil, self?.phase != .listening, self?.phase != .transcribing { self?.answer(false) }
        }
        if voiceEnabled {
            phase = .speaking
            do { try await voice.speak(response) } catch is CancellationError { return } catch { voiceStatus = error.localizedDescription }
            guard operationID == operation else { return }
            phase = .ready
        }
    }

    func answer(_ yes: Bool) {
        guard let asked = question, !mutationInFlight else { return }
        question = nil; questionTimer?.cancel()
        interrupt()
        (waitingForInput, expanded) = (false, false)
        #if DEBUG
        diagnosticTrace?.event("question.answered", ["yes": String(yes)])
        #endif
        guard yes else {
            (phase, outcome, status, response) = (.ready, nil, "Left as it is", CoworkerCaution.isGerman(progress?.goal ?? lastRequest) ? "Okay, dann nicht." : "Okay, I left it.")
            progress = nil
            show(); scheduleHide()
            return
        }
        progress?.waited(asked.asked.duration(to: .now))
        if let quick = asked.quick {
            let operation = operationID, request = lastRequest
            (phase, status) = (.acting, quick.label)
            task = Task { [weak self] in
                do { try await self?.perform(quick, for: request, operation: operation) }
                catch {
                    guard let self, operationID == operation, !Task.isCancelled else { return }
                    (phase, outcome, status, response) = (.ready, .failed, "Let's adjust that", error.localizedDescription)
                    expanded = true
                }
            }
            return
        }
        // The yes was for what stood there. The same page, the same prices, the same control, or it is asked again.
        phase = .thinking; status = "Checking the page"
        let operation = operationID
        task = Task { [weak self] in
            guard let self else { return }
            let fresh = await contextCapture(asked.context.application)
            guard operationID == operation, !Task.isCancelled else { return }
            goAhead(with: asked, on: fresh)
        }
    }

    private func goAhead(with asked: Question, on fresh: CoworkerContext) {
        var reply = asked.reply
        if reply.target == 0 {
            // The yes was for this one address, not for something on the page.
            (context, pending, pendingContext) = (fresh, reply, fresh)
            show()
            return applyPending() // Opening a website is the way there, never the end.
        }
        guard let target = CoworkerCaution.same(reply.target, in: asked.context.observation, on: fresh.observation) else {
            context = fresh
            return submit(progress?.goal ?? lastRequest, continuing: true, feedback: "The page changed before the user could say yes. Look at it again.")
        }
        reply = CoworkerReply(message: reply.message, action: reply.action, content: reply.content, target: target, start: reply.start, minutes: reply.minutes, subject: reply.subject, more: reply.more)
        // Alike in name is not enough: the card around it must still say the same.
        if asked.around != fresh.desktop?.surroundings(of: reply), asked.around != nil {
            context = fresh
            return submit(progress?.goal ?? lastRequest, continuing: true, feedback: "The page changed before the user could say yes. Look at it again.")
        }
        if let choice = asked.choice { chosen = [chosen, CoworkerCaution.prices(in: choice).isEmpty ? nil : choice].compactMap { $0 }.joined(separator: "; "); agreed.formUnion(CoworkerCaution.prices(in: choice)) }
        else { fresh.desktop?.confirm(reply) }
        (context, pending, pendingContext) = (fresh, reply, fresh)
        show()
        applyPending(saidYes: asked.choice == nil)
    }

    // MARK: Without a model

    /// What is decided by the words alone and can be undone by saying the opposite.
    struct Quick { let label: String, asks: String?, run: () async throws -> (response: String, worked: Bool) }
    private var lastScroll: (amount: Double, at: Date)?

    /// `early`: the key is still held. Then only what can be undone by saying the opposite, never a menu command.
    private func quick(for request: String, early: Bool = false) async -> Quick? {
        if var move = OrbitMove.named(request) {
            if case .again(let part) = move {
                // "More" means something only right after a scroll.
                guard let lastScroll, Date().timeIntervalSince(lastScroll.at) < 20 else { return nil }
                move = .scroll(lastScroll.amount * part)
            }
            let act = moveAct, application = sourceApplication
            return Quick(label: move.label, asks: nil) { [weak self] in
                let worked: Bool
                // The end of a page is an answer and no failure.
                do { worked = try await act(move, application) } catch let OrbitMove.Failure.atTheEdge(text) { return (text, true) }
                if case .scroll(let amount) = move { self?.lastScroll = (amount, Date()) }
                return ("", worked)
            }
        }
        guard let app = await CoworkerInstantCommand.app(for: request) else { return early ? nil : await menuCommand(for: request) }
        let act = openApp
        return Quick(label: "Opening \(app.name)", asks: nil) {
            let isOpen = try await act(app)
            return (isOpen ? "\(app.name) is open." : "I asked your Mac to open \(app.name). Have a look.", isOpen)
        }
    }

    private func menuCommand(for request: String) async -> Quick? {
        guard mode() == .withMe, let application = sourceApplication, let command = await menu(request, application) else { return nil }
        let choose = chooseMenu, name = "\u{201C}\(command.title)\u{201D}"
        return Quick(label: "Choosing \(name)", asks: command.asks ? command.title : nil) {
            let worked = try await choose(command, application)
            return (worked ? "" : "I chose \(name) in the menu. Have a look.", worked)
        }
    }

    /// Quick and quiet: what is done is seen, so nothing has to be said about it.
    private func perform(_ quick: Quick, for request: String, operation: UUID) async throws {
        #if DEBUG
        diagnosticTrace?.event("routing", ["route": "instant", "what": quick.label])
        #endif
        deadline?.cancel()
        phase = .acting
        status = quick.label
        let result = try await quick.run()
        try Task.checkCancellation()
        guard operationID == operation else { return }
        finish(result, for: request)
    }
    private func finish(_ result: (response: String, worked: Bool), for request: String) {
        response = result.response
        history = Array((history + [.init(request: request, response: response, artifact: "", outcome: result.worked ? "Done." : "Sent, not checked.")]).suffix(4))
        (phase, outcome) = (.ready, result.worked ? .worked : .unchecked)
        status = result.worked ? (result.response.isEmpty || result.response.count > 40 ? "Done" : result.response) : "Have a look"
        scheduleHide()
        #if DEBUG
        diagnosticTrace?.finish("instant")
        #endif
    }

    // MARK: While you still speak

    /// What was heard and done before the key was let go.
    private var early: (words: String, turn: UUID, work: Task<(response: String, worked: Bool), Error>)?
    private var lastHeard = ""

    /// Heard twice the same is a pause. A command that can be undone then needs no waiting for the key.
    func receivePartial(_ text: String, sessionID: UUID) {
        guard recordingTurnID == sessionID, phase == .listening, early == nil, question == nil else { return }
        let text = CoworkerInstantCommand.withoutName(text)
        defer { lastHeard = text }
        guard !text.isEmpty, text == lastHeard, OrbitMove.named(text) != nil || CoworkerInstantCommand.opening(text) != nil else { return }
        Task { [weak self] in
            guard let self, let quick = await quick(for: text, early: true), recordingTurnID == sessionID, phase == .listening, early == nil else { return }
            #if DEBUG
            diagnosticTrace?.event("early.started", ["what": quick.label])
            #endif
            heard = text
            early = (text, sessionID, Task { try await quick.run() })
        }
    }

    /// True if the whole request was already done. What was said after it is left for the usual way.
    private func settleEarly(_ text: String, sessionID: UUID) -> Bool {
        guard let done = early, done.turn == sessionID else { return false }
        early = nil
        let first = CoworkerInstantCommand.folded(done.words), all = CoworkerInstantCommand.folded(text)
        if all == first {
            interrupt()
            heard = text; lastRequest = text; pending = nil
            phase = .acting
            let operation = operationID
            task = Task { [weak self] in
                let result: Result<(response: String, worked: Bool), Error>
                do { result = .success(try await done.work.value) } catch { result = .failure(error) }
                guard let self, operationID == operation, !Task.isCancelled else { return }
                switch result {
                case .success(let value): finish(value, for: text)
                case .failure(let error):
                    (phase, outcome, status, response, expanded, waitingForInput) = (.ready, .failed, "That didn\u{2019}t work", error.localizedDescription, true, true)
                }
            }
            return true
        }
        // The rest belongs to what is in front now.
        let rest = Self.rest(of: text, after: done.words)
        Task { [weak self] in
            _ = try? await done.work.value
            guard let self, phase == .transcribing || phase == .listening else { return }
            if let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier != ProcessInfo.processInfo.processIdentifier { sourceApplication = front }
            context = nil
            submit(rest)
        }
        return true
    }
    /// "Open YouTube, and search for cats" after "Open YouTube" is "search for cats".
    static func rest(of text: String, after done: String) -> String {
        let count = done.split(whereSeparator: \.isWhitespace).count, words = text.split(whereSeparator: \.isWhitespace).map(String.init)
        guard words.count > count, CoworkerInstantCommand.folded(words.prefix(count).joined()) == CoworkerInstantCommand.folded(done) else { return text }
        var rest = Array(words.dropFirst(count))
        while let first = rest.first, ["and", "then", "und", "dann"].contains(CoworkerInstantCommand.folded(first)) { rest.removeFirst() }
        return rest.isEmpty ? text : rest.joined(separator: " ")
    }

    /// Cold tokenizer/grammar preparation is distinct from deciding an action. Once
    /// inference starts, use the tighter decision deadline. The whole run is still bounded.
    private func armDecisionDeadline(_ operation: UUID, seconds: Int) {
        deadline?.cancel()
        deadline = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
            guard let self, self.operationID == operation, self.phase == .thinking else { return }
            self.interrupt()
            self.phase = .ready
            self.outcome = .failed
            self.status = "Let's try that again"
            self.response = "That took too long. Hold \(ClemiiShortcuts.chord(.assistant).displayName) to try a shorter request."
            self.expanded = true
            self.waitingForInput = true
            #if DEBUG
            self.diagnosticTrace?.event("generation.timeout", ["limit_seconds": String(seconds)])
            self.diagnosticTrace?.finish("timed_out")
            #endif
        }
    }

    private func isThereMore(after proposal: CoworkerReply, on page: CoworkerObservation, saidYes: Bool, isCertain: Bool) -> Bool {
        let role = page.elements.first { $0.id == proposal.target }?.role ?? "", goal = progress?.goal ?? lastRequest
        // Named clicks are over with the last one.
        let clicks = CoworkerCaution.clicks(in: goal).count
        if clicks > 0 { return (progress?.checkpoints.count ?? 0) + 1 < clicks }
        let isSwitch = [kAXRadioButtonRole, kAXCheckBoxRole].contains(role)
        let isMiddle = proposal.action == .fill || (proposal.action == .press && !saidYes && (role == "AXOption" || ((!isCertain || isSwitch) && progress?.checkpoints.isEmpty == false)))
        // Who asked for something wants to hear it, not that a page is open.
        let isOwed = CoworkerCaution.wantsAnswer(goal) && !saidYes && [.press, .navigate, .openPage, .search, .submitSearch, .searchPage].contains(proposal.action)
        // Small models forget the second half of "A and then B".
        let isHalf = (progress?.checkpoints.count ?? 0) + 1 < CoworkerCaution.steps(in: goal).count
        halfway = isHalf && !proposal.more ? page.elements.first { $0.id == proposal.target }?.label : nil
        return proposal.more || isHalf || !planned.steps.isEmpty || isOwed || (isMiddle && !CoworkerCaution.isOnlyTyping(goal))
    }

    /// Show Me: the light falls on what is next, and the person does it. Their own click is the yes.
    private func pointOut(_ reply: CoworkerReply, in shown: CoworkerContext, operation: UUID) async throws {
        guard let desktop = shown.desktop else { throw CoworkerError.missingContext }
        let page = shown.observation, label = page.elements.first { $0.id == reply.target }?.label ?? ""
        pending = nil
        (status, response, phase, waitingForInput, expanded) = (OrbitMode.words(for: reply, label: label, german: CoworkerCaution.isGerman(progress?.goal ?? lastRequest)), "", .ready, true, false)
        hideTask?.cancel()
        #if DEBUG
        diagnosticTrace?.event("shown", ["action": reply.action.rawValue, "words": status])
        #endif
        let speaking = voiceEnabled ? Task { [voice, status] in _ = try? await voice.speak(status) } : nil
        defer { speaking?.cancel() }
        isPointing = true
        defer { isPointing = false }
        let began = ContinuousClock.now
        let result = try await desktop.follow(reply) { [weak self] frame in
            guard let self, operationID == operation else { return }
            if let frame = frame.flatMap(onScreen) { spot.light(frame, dims: true) } else { spot.hide() }
        }
        try Task.checkCancellation()
        guard operationID == operation else { return }
        spot.hide()
        progress?.waited(began.duration(to: .now))
        waitingForInput = false
        if result == .elsewhere, detours < 3 {
            // Something else was done. It is no step of the task: look where the person is now.
            detours += 1
            if !CoworkerCaution.clicks(in: progress?.goal ?? "").isEmpty { planned.steps.insert(.init(action: .press, label: label, content: ""), at: 0) }
            (phase, status) = (.thinking, "Checking the next step")
            context = await contextCapture(shown.application)
            guard operationID == operation else { return }
            return submit(progress?.goal ?? lastRequest, continuing: true)
        }
        guard result == .done else {
            (status, planned) = ("Whenever you\u{2019}re ready", ([], false))
            return scheduleHide()
        }
        let goesOn = isThereMore(after: reply, on: page, saidYes: false, isCertain: true)
        progress?.record(reply.action, result: "I pointed at \u{201C}\(label)\u{201D}. The user did it.")
        guard goesOn else {
            (status, outcome) = ("Done", .worked)
            return scheduleHide()
        }
        (phase, status) = (.thinking, "Checking the next step")
        context = await contextCapture(shown.application)
        guard operationID == operation else { return }
        submit(progress?.goal ?? lastRequest, continuing: true)
    }

    func applyPending(saidYes: Bool = false) {
        guard let proposal = pending, let bound = pendingContext, !mutationInFlight else { return }
        // Whatever led here: in Show Me nothing is ever clicked or typed for you.
        guard !mode().isYours(proposal.action) else { pending = nil; return }
        interrupt(goesOn: true)
        waitingForInput = false
        expanded = false
        phase = .acting
        let name = bound.observation.elements.first { $0.id == proposal.target }?.label ?? ""
        status = proposal.action == .press && !name.isEmpty ? "Pressing \u{201C}\(name.prefix(40))\u{201D}" : actionLabel(proposal)
        response = ""
        pending = nil // An already-dispatched operation can never be clicked twice.
        if let frame = bound.textTarget?.targetFrame, [.write, .revise].contains(proposal.action) { point(at: frame) }
        else if let frame = bound.desktop?.frame(for: proposal), [.press, .clickHere, .fill, .submitSearch, .searchPage].contains(proposal.action) { point(at: frame) }
        else { goHome() }
        let operation = operationID
        #if DEBUG
        let trace = diagnosticTrace
        trace?.event("action.queued", ["action": proposal.action.rawValue, "editable": String(bound.textTarget != nil)])
        #endif
        let conversation = conversationID
        task = Task { [weak self] in
            guard let self else { return }
            do {
                // A visible pre-action cue gives Escape a chance to cancel before mutation.
                try await Task.sleep(for: .milliseconds(350))
                guard operationID == operation else { return }
                try progress?.checkBudget()
                #if DEBUG
                trace?.event("action.started", ["action": proposal.action.rawValue])
                #endif
                let outcome: String
                var verified = true, isCertain = true
                var nextApplication = bound.application
                switch proposal.action {
                case .write, .revise:
                    guard var target = bound.textTarget else { throw bound.textTargetFailure }
                    if !(target is any CoworkerDocumentDestination),
                       proposal.action == .revise || lastEdit?.sharesEditor(with: target) == true {
                        guard let lastEdit else { throw CoworkerError.changedContext }
                        target = try lastEdit.revisionTarget(current: target)
                    }
                    let draft = Self.draft(proposal.content)
                    mutationInFlight = true
                    let result: AssistantInsertionResult
                    if let document = target as? any CoworkerDocumentDestination {
                        result = try await document.update(.init(body: draft, fields: proposal.subject.isEmpty ? [:] : [.title: proposal.subject]))
                    } else {
                        result = try await target.insert(draft)
                    }
                    #if DEBUG
                    trace?.event("insertion.result", ["result": String(describing: result)])
                    #endif
                    mutationInFlight = false
                    // Escape may have ended this conversation while native paste
                    // verification was finishing. Its receipt must not revive the binding.
                    if conversationID == conversation {
                        lastEdit = result == .verified ? target as? any CoworkerRevisionDestination : nil
                    }
                    outcome = result == .verified ? "Your draft is updated. I've checked the text." : "The paste was sent, but I couldn't verify it. Please check the field before retrying."
                    verified = result == .verified
                    if result == .unverified { waitingForInput = true; expanded = true }
                case .newTab, .press, .clickHere, .navigate, .fill, .submitSearch, .openPage, .searchPage:
                    guard let desktop = bound.desktop else { throw CoworkerError.missingContext }
                    mutationInFlight = true
                    let result = try await desktop.perform(proposal, request: lastRequest, onVerification: { [weak self] in
                        guard let self, self.operationID == operation, !Task.isCancelled else { return }
                        self.status = CoworkerStage.checkingResult.label
                    })
                    outcome = result.message
                    #if DEBUG
                    trace?.event("browser.verification", result.diagnostics)
                    #endif
                    (verified, isCertain) = (result.canContinue, result.verification == .verified)
                    if let pid = result.applicationPID { nextApplication = NSRunningApplication(processIdentifier: pid) }
                    mutationInFlight = false
                case .search:
                    if let desktop = bound.desktop, desktop.availableActions.contains(.navigate) {
                        mutationInFlight = true
                        let result = try await desktop.perform(proposal, request: lastRequest, onVerification: { [weak self] in
                            self?.status = CoworkerStage.checkingResult.label
                        })
                        mutationInFlight = false
                        outcome = result.message
                        #if DEBUG
                        trace?.event("browser.verification", result.diagnostics)
                        #endif
                        (verified, isCertain) = (result.canContinue, result.verification == .verified)
                        break
                    }
                    var components = URLComponents(string: "https://www.google.com/search")!
                    components.queryItems = [.init(name: "q", value: proposal.content)]
                    guard let url = components.url, NSWorkspace.shared.open(url) else { throw CoworkerError.invalidLink }
                    outcome = "Opened the search in your browser. Ask me to read the results once the page is ready."
                    verified = false
                case .openLink:
                    let url = try CoworkerLinkPolicy.resolve(proposal, request: lastRequest, observation: bound.observation)
                    if let frame = bound.targetFrames[proposal.target] { point(at: frame) }
                    guard NSWorkspace.shared.open(url) else { throw CoworkerError.invalidLink }
                    outcome = "Opened the link in your browser."
                    verified = false
                case .meeting:
                    try CoworkerCalendarDraft.open(proposal)
                    outcome = "Opened a calendar draft for review. No invitation has been sent."
                case .email:
                    mutationInFlight = true
                    let result = try await CoworkerEmail.open(subject: proposal.subject, body: proposal.content)
                    mutationInFlight = false
                    if conversationID == conversation { lastEdit = result.draft }
                    outcome = result.isOpen ? "Your draft is open. Add who gets it, then send it yourself." : "I opened a draft in \(result.application?.localizedName ?? "your mail app"), but can't read it there. Have a look."
                    verified = result.isOpen
                case .diagram, .answer:
                    outcome = ""
                }
                guard operationID == operation else { return }
                // A filled field, a chosen suggestion or a step in the middle is rarely the whole request, whatever the
                // model says. One more look decides. What the person just said yes to is the end of it.
                if proposal.action == .fill, !isCertain { isPlanHeld = true }
                let goesOn = verified && isThereMore(after: proposal, on: bound.observation, saidYes: saidYes, isCertain: isCertain)
                if !verified || (!isCertain && !goesOn) { waitingForInput = true }
                if goesOn { spot.hide() } else { goHome() }
                self.outcome = verified && isCertain ? .worked : .unchecked
                let completionStatus = waitingForInput ? "Have a look" : ([.write, .revise].contains(proposal.action) ? "Draft updated" : "Done")
                status = Task.isCancelled ? "Stopped" : completionStatus
                response = outcome
                #if DEBUG
                trace?.event("action.completed", ["outcome": outcome, "verified": String(verified), "more": String(goesOn)])
                #endif
                phase = Task.isCancelled ? .stopped : .ready
                if conversationID == conversation {
                    progress?.record(proposal.action, result: outcome, verified: verified)
                    progress?.took(proposal, on: bound.observation, askedFirst: saidYes, isVerified: isCertain)
                    if !goesOn, verified { remember() }
                    if let previous = history.popLast() {
                        let results = progress?.checkpoints.map(\.result).joined(separator: "\n") ?? outcome
                        history.append(.init(request: previous.request, response: previous.response, artifact: previous.artifact, outcome: results))
                    }
                }
                if goesOn, !Task.isCancelled {
                    // The same goal continues against a new binding. Never reuse native handles
                    // from the preceding screen, and never replay an uncertain mutation.
                    try progress?.checkBudget()
                    refills = 0
                    (phase, status) = (.thinking, "Checking the next step")
                    context = await contextCapture(nextApplication)
                    guard operationID == operation else { return }
                    sourceApplication = nextApplication
                    sourceName = nextApplication?.localizedName ?? bound.observation.application
                    #if DEBUG
                    trace?.event("checkpoint.verified", ["step": String(progress?.checkpoints.count ?? 0), "action": proposal.action.rawValue])
                    #endif
                    submit(progress?.goal ?? lastRequest, continuing: true)
                    return
                }
                if voiceEnabled, !Task.isCancelled {
                    phase = .speaking
                    do { try await voice.speak(outcome) }
                    catch is CancellationError { }
                    catch {
                        voiceStatus = error.localizedDescription; expanded = true
                        #if DEBUG
                        trace?.failure("voice.failed", error)
                        #endif
                    }
                    guard operationID == operation else { return }
                    phase = Task.isCancelled ? .stopped : .ready
                    status = Task.isCancelled ? "Stopped" : completionStatus
                }
                scheduleHide()
                #if DEBUG
                trace?.finish(Task.isCancelled ? "stopped_after_dispatch" : "action_completed")
                #endif
            } catch {
                #if DEBUG
                trace?.failure("action.failed", error)
                trace?.event("destination.at_failure", CoworkerDiagnostics.binding(bound.application))
                trace?.finish(error is CancellationError ? "cancelled" : "failed")
                #endif
                guard operationID == operation else { return }
                // The page was still being built. Filling a field sets all of it, so once more does no harm.
                if case CoworkerError.changedContext = error, proposal.action == .fill, !Task.isCancelled, refills < 2,
                   let field = bound.observation.elements.first(where: { $0.id == proposal.target }), !field.label.isEmpty {
                    refills += 1
                    mutationInFlight = false
                    progress?.takeBack()
                    planned = ([.init(action: .fill, label: field.label, content: proposal.content)] + planned.steps, planned.more || proposal.more)
                    (phase, status) = (.thinking, "Checking the page")
                    do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
                    context = await contextCapture(bound.application)
                    guard operationID == operation else { return }
                    return submit(progress?.goal ?? lastRequest, continuing: true)
                }
                // Nothing was sent yet: look again, say why, and let another way be found.
                if error is DesktopError, !Task.isCancelled, recoveries < 2, let progress, CoworkerDirectCommand.reply(to: progress.goal) == nil {
                    recoveries += 1
                    mutationInFlight = false
                    context = await contextCapture(bound.application)
                    guard operationID == operation else { return }
                    return submit(progress.goal, continuing: true, feedback: "The step \(proposal.action.rawValue) was not carried out. \(error.localizedDescription) Choose another way on the current page, or ask one question.")
                }
                let mayHaveEdited = mutationInFlight
                let cancelled = error is CancellationError || Task.isCancelled
                mutationInFlight = false
                goHome()
                self.outcome = cancelled ? nil : .failed
                phase = cancelled ? .stopped : .ready
                status = cancelled ? "Stopped" : "Let's check the destination"
                response = cancelled
                    ? (mayHaveEdited ? "Stopped. An edit may already have completed; please check the draft." : "No new action was performed.")
                    : error.localizedDescription
                waitingForInput = !cancelled
                expanded = waitingForInput
                if voiceEnabled, !cancelled {
                    phase = .speaking
                    do { try await voice.speak(response) }
                    catch { /* The visible error remains available if speech fails. */ }
                    guard operationID == operation else { return }
                    phase = Task.isCancelled ? .stopped : .ready
                    status = Task.isCancelled ? "Stopped" : "Let's check the destination"
                }
                scheduleHide()
            }
        }
    }

    static func draft(_ text: String) -> AssistantProposal {
        .init(decision: .draft, message: "", blocks: text.components(separatedBy: "\n\n")
            .filter { !$0.isEmpty }.map { .init(kind: .paragraph, text: $0) })
    }

    func actionLabel(_ reply: CoworkerReply) -> String {
        switch reply.action {
        case .write: return "Writing your draft"
        case .revise: return "Refining your draft"
        case .newTab: return "Opening a new tab"
        case .openPage: return "Opening the page in a new tab"
        case .press: return "Pressing the control"
        case .clickHere: return "Clicking where you pointed"
        case .navigate: return "Opening the page"
        case .fill: return "Filling the field"
        case .submitSearch: return "Searching this page"
        case .searchPage: return "Searching this page"
        case .search: return "Opening search"
        case .openLink: return "Opening the link"
        case .meeting: return "Preparing a calendar draft"
        case .email: return "Writing your email"
        case .diagram: return "Diagram"
        case .answer: return ""
        }
    }

    func toggleVoice() {
        voiceEnabled.toggle()
        if CoworkerVoiceChoice.speaks != voiceEnabled { CoworkerVoiceChoice.speaks = voiceEnabled }
        if !voiceEnabled {
            if phase == .speaking {
                interrupt()
                phase = .ready
                status = waitingForInput ? "Your turn" : "Anything else?"
            } else { voice.stop() }
            expanded = !response.isEmpty
        }
        else if !response.isEmpty {
            task = Task { [weak self] in
                guard let self else { return }
                do { try await voice.speak(response) } catch { voiceStatus = error.localizedDescription }
            }
        }
    }

    func selectModel(_ provider: LLMProvider) {
        guard !isWorking else { return }
        CoworkerModelSettings.provider = provider
        objectWillChange.send()
        LLMRuntime.shared.preload(provider: provider)
    }

    func stop(endingConversation: Bool = true) {
        #if DEBUG
        diagnosticTrace?.event("user.stop", ["mutation_in_flight": String(mutationInFlight), "phase": String(describing: phase)])
        if !mutationInFlight { diagnosticTrace?.finish("stopped") }
        #endif
        if endingConversation { clearConversation() }
        if phase == .stopped && !mutationInFlight { hideSurfaces(); return }
        onCancelRecording?()
        recordingTurnID = nil
        expanded = false
        waitingForInput = false
        pending = nil; question = nil; questionTimer?.cancel()
        panel?.orderOut(nil)
        if mutationInFlight { task?.cancel(); voice.stop(); status = "Checking the last edit"; return }
        interrupt()
        phase = .stopped
        status = "Stopped"
        scheduleHide()
    }

    func dismiss() {
        stop()
        hideSurfaces()
    }

    private func hideSurfaces() {
        hideTask?.cancel(); hideTask = nil
        panel?.orderOut(nil)
        pointer?.orderOut(nil)
        goHome()
        // Fading the cursor does not end a conversation. Keep Escape available
        // until the user explicitly ends it, even while the surface is hidden.
        if history.isEmpty { removeMonitors() }
    }

    func newConversation() {
        stop()
        guard !mutationInFlight else { return }
        phase = .ready; status = "Ready when you are"; (heard, outcome) = ("", nil)
        show()
    }

    private func clearConversation() {
        conversationID = UUID()
        history = []
        lastEdit = nil
        pending = nil; question = nil; questionTimer?.cancel()
        pendingContext = nil
        context = nil
        progress = nil
        lastRequest = ""
        lastInteraction = .distantPast
        response = ""
        spokenText = ""
        waitingForInput = false
        expanded = false
    }

    private func interrupt(goesOn: Bool = false) {
        if finding != nil { finding = nil }
        task?.cancel(); deadline?.cancel(); hideTask?.cancel()
        task = nil; deadline = nil; hideTask = nil
        voice.stop()
        // On its way through a task the pointer goes from step to step, not back and forth.
        if goesOn { spot.hide() } else { goHome() }
        operationID = UUID()
    }
    /// It waits for the person's own click.
    private(set) var isPointing = false
    private func goHome() { flight.goHome(); spot.hide() }

    private func scheduleHide() {
        hideTask?.cancel()
        guard !expanded else { return }
        let delay: Duration = phase == .stopped ? .seconds(1.8) : (waitingForInput ? .seconds(8) : .seconds(3))
        hideTask = Task { [weak self] in
            do { try await Task.sleep(for: delay) } catch { return }
            guard let self, [.ready, .stopped].contains(self.phase) else { return }
            await NSAnimationContext.runAnimationGroup { context in
                context.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.16
                self.pointer?.animator().alphaValue = 0
                self.panel?.animator().alphaValue = 0
            }
            guard !Task.isCancelled else { return }
            self.hideSurfaces()
        }
    }

    /// It appears where you are and stays there: only clemii's own pointer travels.
    private func show() {
        if panel == nil {
            let panel = CompanionPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            panel.setUpAsOrbit()
            panel.setAccessibilityIdentifier("clemii.companion.window")
            panel.contentView = CompanionHostingView(rootView: AnyView(CompanionCard(controller: self)))
            panel.onEscape = { [weak self] in self?.stop() }
            self.panel = panel
        }
        if pointer == nil {
            let pointer = CompanionPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            pointer.setUpAsOrbit()
            pointer.isMovableByWindowBackground = true
            pointer.setAccessibilityIdentifier("clemii.companion.cursor.window")
            pointer.contentView = CompanionHostingView(rootView: AnyView(CompanionPill(controller: self)))
            NotificationCenter.default.publisher(for: NSWindow.didMoveNotification, object: pointer).sink { [weak self] _ in self?.resize() }.store(in: &subscriptions)
            self.pointer = pointer
        }
        // A conversation that is still on the screen goes on where it is.
        if pointer?.isVisible != true { place(at: NSEvent.mouseLocation) }
        pointer?.alphaValue = 1
        panel?.alphaValue = 1
        pointer?.orderFrontRegardless()
        resize()
        installMonitors()
    }

    private static let pillSize = NSSize(width: 430, height: 72)
    private func place(at mouse: NSPoint) {
        guard let visible = (NSScreen.screens.first { $0.frame.contains(mouse) } ?? NSScreen.main)?.visibleFrame.insetBy(dx: 10, dy: 10) else { return }
        let size = Self.pillSize
        pointer?.setFrame(NSRect(x: min(max(mouse.x + 10, visible.minX), visible.maxX - size.width),
                                 y: min(max(mouse.y - size.height - 6, visible.minY), visible.maxY - size.height), width: size.width, height: size.height), display: true)
    }

    private func resize() {
        guard let panel, let content = panel.contentView, let pill = pointer?.frame else { return }
        guard expanded || !spokenText.isEmpty, pointer?.isVisible == true, let visible = (pointer?.screen ?? NSScreen.main)?.visibleFrame.insetBy(dx: 12, dy: 12) else { panel.orderOut(nil); return }
        let size = NSSize(width: 360, height: min(max(content.fittingSize.height, 60), visible.height - 80))
        var y = pill.minY - size.height + 8
        if y < visible.minY { y = pill.maxY - 8 }
        panel.setFrame(NSRect(x: min(max(pill.minX, visible.minX), visible.maxX - size.width), y: min(max(y, visible.minY), visible.maxY - size.height), width: size.width, height: size.height), display: true)
        panel.orderFrontRegardless()
    }

    /// clemii's pointer flies from the ring to what it is about to touch. Yours stays yours.
    private func point(at frame: CGRect) {
        guard let target = onScreen(frame), let pill = pointer?.frame else { return }
        spot.light(target, dims: false)
        flight.fly(from: NSPoint(x: pill.minX + 36, y: pill.midY), to: target)
    }
    /// Accessibility counts from the top, windows count from the bottom.
    private func onScreen(_ frame: CGRect) -> NSRect? {
        NSScreen.screens.first.map { NSRect(x: frame.minX, y: $0.frame.maxY - frame.maxY, width: frame.width, height: frame.height) }
    }

    private func installMonitors() {
        guard globalMonitor == nil else { return }
        globalMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .rightMouseDown]) { [weak self] event in
            guard event.cgEvent?.getIntegerValueField(.eventSourceUserData) != MailAssistantDestination.pasteEventMarker else { return }
            MainActor.assumeIsolated {
                if event.type == .keyDown && event.keyCode == ClemiiShortcuts.chord(.closePanel).keyCode { self?.stop() }
                else if self?.phase == .acting || (self?.phase == .thinking && self?.progress?.checkpoints.isEmpty == false) {
                    self?.stop(endingConversation: false)
                }
            }
        }
        localMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            if event.keyCode == ClemiiShortcuts.chord(.closePanel).keyCode { self?.stop(); return nil }
            return event
        }
    }

    private func removeMonitors() {
        if let globalMonitor { NSEvent.removeMonitor(globalMonitor); self.globalMonitor = nil }
        if let localMonitor { NSEvent.removeMonitor(localMonitor); self.localMonitor = nil }
    }

    #if DEBUG
    private func recordDiagnosticContext(_ captured: CoworkerContext?) {
        guard let trace = diagnosticTrace, let captured else { return }
        trace.encoded(.context, captured.observation)
        var fields = CoworkerDiagnostics.binding(captured.application)
        fields["editable"] = String(captured.textTarget != nil)
        fields["text_access"] = captured.textTarget is CoworkerMailDraftTarget ? "mail_document" : (captured.textTarget as? CoworkerTextTarget)?.textAccessKind ?? "unavailable"
        if captured.textTarget == nil { fields["binding_failure"] = String(describing: captured.textTargetFailure) }
        fields["controls"] = String(captured.observation.elements.count)
        fields["visible_characters"] = String(captured.observation.visibleText.count)
        trace.event("context.captured", fields)
        (captured.textTarget as? CoworkerTextTarget)?.diagnosticTrace = trace
        (captured.textTarget as? CoworkerMailDraftTarget)?.diagnosticTrace = trace
    }
    #endif
}

// A concrete host avoids a Swift 6.3 optimizer crash in the synthesized deinit
// of a generic NSHostingView subclass, while preserving inactive-app clicks.
private final class CompanionHostingView: NSHostingView<AnyView> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private final class CompanionPanel: NSPanel {
    var onEscape: (() -> Void)?
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { onEscape?() }
}

/// AppKit first-click behavior is explicit: Escape must work while Safari/Notes
/// keeps keyboard focus, including when SwiftUI's host application is inactive.
private struct CompanionEscapeButton: NSViewRepresentable {
    let action: () -> Void
    func makeCoordinator() -> Coordinator { Coordinator(action) }
    func makeNSView(context: Context) -> FirstClickButton {
        let button = FirstClickButton(title: "esc", target: context.coordinator, action: #selector(Coordinator.press))
        button.isBordered = false
        button.font = .monospacedSystemFont(ofSize: 10, weight: .medium)
        button.contentTintColor = .secondaryLabelColor
        button.focusRingType = .none
        button.refusesFirstResponder = true
        button.sendAction(on: .leftMouseDown)
        button.setAccessibilityIdentifier("clemii.companion.stop")
        button.setAccessibilityLabel("Stop clemii")
        return button
    }
    func updateNSView(_ view: FirstClickButton, context: Context) { context.coordinator.action = action }
    final class Coordinator: NSObject {
        var action: () -> Void
        init(_ action: @escaping () -> Void) { self.action = action }
        @objc func press() { action() }
    }
    final class FirstClickButton: NSButton {
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override var acceptsFirstResponder: Bool { false }
    }
}

private struct CompanionPill: View {
    @ObservedObject var controller: AssistantCompanionController
    var body: some View {
        // Only the seconds need a clock.
        TimelineView(.periodic(from: .now, by: 1)) { time in
            OrbitPill(look: controller.look(at: time.date), talk: { controller.onMicrophone?() }, sources: controller.sources, skip: controller.finding == nil ? nil : { controller.skipFinding() }) {
                CompanionEscapeButton { controller.stop() }.frame(width: 30, height: 22).background(.primary.opacity(0.07), in: .rect(cornerRadius: 6, style: .continuous))
                    .help("Stop clemii; press again to dismiss")
            }
        }
        .padding(10).frame(width: 430, height: 72, alignment: .leading)
        .contextMenu {
            if !controller.response.isEmpty { Button("Read last reply") { controller.expanded.toggle() } }
            Button(controller.voiceEnabled ? "Mute spoken replies" : "Enable spoken replies") { controller.toggleVoice() }
            Button("New conversation") { controller.newConversation() }
            Divider()
            Button("Orbit Settings\u{2026}") { controller.onSettings?() }
            Button("Dismiss clemii") { controller.dismiss() }
        }
    }
}

private struct CompanionCard: View {
    @ObservedObject var controller: AssistantCompanionController
    private var steps: [String] {
        guard controller.expanded, let pending = controller.pending, pending.action == .diagram else { return [] }
        return pending.content.split(separator: "\n").prefix(6).map(String.init)
    }
    var body: some View {
        OrbitCard(speech: controller.spokenText, answer: controller.waitingForInput || controller.expanded ? controller.response : "", steps: steps, notice: controller.notice,
                  hint: "Hold \(ClemiiShortcuts.chord(.assistant).displayName) to answer. Press Esc to stop.",
                  answers: controller.question == nil ? nil : { controller.answer($0) })
    }
}

enum CoworkerCalendarDraft {
    static func contents(_ reply: CoworkerReply, id: UUID = UUID(), now: Date = Date()) throws -> String {
        guard let start = ISO8601DateFormatter().date(from: reply.start), reply.minutes > 0, reply.minutes <= 480 else {
            throw CoworkerError.invalidResponse
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX"); formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        let title = reply.content.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: ";", with: "\\;").replacingOccurrences(of: ",", with: "\\,")
        return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Clemii//Calendar Draft//EN", "BEGIN:VEVENT",
                "UID:\(id.uuidString)@hush.local", "DTSTAMP:\(formatter.string(from: now))",
                "DTSTART:\(formatter.string(from: start))", "DTEND:\(formatter.string(from: start.addingTimeInterval(Double(reply.minutes * 60))))",
                "SUMMARY:\(title)", "DESCRIPTION:Prepared by clemii. Review before adding. No invitations sent.",
                "END:VEVENT", "END:VCALENDAR", ""].joined(separator: "\r\n")
    }

    @MainActor static func open(_ reply: CoworkerReply) throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("hush-calendar-drafts", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent("Meeting-\(UUID().uuidString).ics")
        try contents(reply).write(to: file, atomically: true, encoding: .utf8)
        guard NSWorkspace.shared.open(file) else { try? FileManager.default.removeItem(at: file); throw CoworkerError.invalidResponse }
        // Calendar needs time to consume the file; only this temporary draft is removed.
        Task { try? await Task.sleep(for: .seconds(300)); try? FileManager.default.removeItem(at: file) }
    }
}
