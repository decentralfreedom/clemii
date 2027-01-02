import Foundation

/// Observable work stages, never generated reasoning or an estimated completion time.
enum CoworkerStage: String, Sendable {
    case preparingModel = "Preparing local AI"
    case readingContext = "Reading this window"
    case preparingActions = "Preparing action controls"
    case choosingAction = "Choosing the next action"
    case validatingReply = "Checking the plan"
    case checkingResult = "Checking the result"

    /// What a person reads. How it works inside is not their concern.
    var label: String {
        switch self {
        case .preparingModel: "Getting ready"
        case .readingContext: "Reading this window"
        case .preparingActions, .choosingAction, .validatingReply: "Thinking"
        case .checkingResult: "Checking the result"
        }
    }
}

/// Shared by every inference adapter. This is task state, not a skill or workflow store.
struct CoworkerProgress: Sendable {
    struct Checkpoint: Codable, Sendable, Equatable {
        let action: CoworkerReply.Action
        let result: String
        var verified: Bool = true
        /// What the person is told instead, when it was the last step. The model reads the result.
        var seen: String?
        private enum CodingKeys: CodingKey { case action, result, verified }
    }

    let goal: String
    let conversation: [CoworkerTurn]
    private(set) var checkpoints: [Checkpoint] = []
    var facts: OrbitResearch.Facts?
    private var started = ContinuousClock.now
    private var proposals = Set<Data>()
    let limit: Int

    init(goal: String, conversation: [CoworkerTurn], limit: Int = 16) {
        self.goal = goal
        self.conversation = conversation
        self.limit = limit
    }

    mutating func admit(_ reply: CoworkerReply, observation: CoworkerObservation) throws {
        try checkBudget()
        // This invariant belongs to the shared runner, not to model prompting.
        // A future adapter must not resume or replay after an uncertain mutation.
        guard checkpoints.allSatisfy(\.verified) else { throw CoworkerProgressError.unverifiedResult }
        struct Proposal: Encodable {
            let action: CoworkerReply.Action
            let content: String
            let target: Int
            let subject: String
            let observation: CoworkerObservation
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(Proposal(action: reply.action, content: reply.content, target: reply.target,
            subject: reply.subject, observation: observation))
        guard proposals.insert(data).inserted else { throw CoworkerProgressError.noProgress }
        last = data
    }
    /// What was really done, in the words of each step. Never what a model says about it.
    /// Nobody wants to hear which buttons led there: what was set is named, and where it ended.
    var receipt: String {
        let recent = Array(checkpoints.suffix(6))
        return recent.enumerated().compactMap { $1.seen == nil ? $1.result : $0 == recent.count - 1 ? $1.seen : nil }.filter { !$0.isEmpty }.joined(separator: " ")
    }
    /// Stuck once: another way is looked for. Stuck again: then it stops.
    private(set) var hasReplanned = false
    mutating func replan() { hasReplanned = true }
    /// A control that could not be used here. It is not tried again on this page, whatever the model says.
    private var failed = Set<String>()
    private static func key(_ reply: CoworkerReply, on page: CoworkerObservation) -> String? {
        guard [.press, .fill].contains(reply.action), let element = page.elements.first(where: { $0.id == reply.target }), !element.label.isEmpty else { return nil }
        return [reply.action.rawValue, element.role, element.label, page.pageURL ?? page.window].joined(separator: "\n")
    }
    mutating func note(failed reply: CoworkerReply, on page: CoworkerObservation) { Self.key(reply, on: page).map { _ = failed.insert($0) } }
    func hasFailed(_ reply: CoworkerReply, on page: CoworkerObservation) -> Bool { Self.key(reply, on: page).map(failed.contains) == true }

    static let stuck = "You already took this step and the window did not change. It does not work here. Look at screen_context again and choose a DIFFERENT control or another way to the goal. If there is none, say in one sentence what is in the way."
    private var last: Data?
    /// The step was not carried out, so it may be proposed again.
    mutating func takeBack() { last.map { _ = proposals.remove($0) }; last = nil }

    mutating func record(_ action: CoworkerReply.Action, result: String, verified: Bool = true, seen: String? = nil) {
        checkpoints.append(.init(action: action, result: String(result.prefix(600)), verified: verified, seen: seen))
    }

    /// The way so far, all in one place. Nil once a step was of another kind, elsewhere, private or asked about.
    private(set) var way: (place: String, steps: [OrbitMemory.Taken])? = ("", [])
    var recalled: String?
    mutating func took(_ reply: CoworkerReply, on page: CoworkerObservation, askedFirst: Bool, isVerified: Bool) {
        guard let so = way, !askedFirst, checkpoints.last?.verified == true, let place = OrbitMemory.place(of: page), so.place.isEmpty || so.place == place,
              let element = page.elements.first(where: { $0.id == reply.target }), page.isSettings != true else { way = nil; return }
        way = (place, so.steps + [.init(action: reply.action, role: element.role, label: element.label, content: reply.content, isVerified: isVerified)])
    }

    /// Waiting for an answer is not working time.
    mutating func waited(_ time: Duration) { started += time }

    func checkBudget() throws {
        // Where something had to be found out first, many conditions have to be set too.
        guard checkpoints.count < (facts == nil ? limit : limit * 2), started.duration(to: .now) < .seconds(300) else {
            throw CoworkerProgressError.limit
        }
    }
}

enum CoworkerProgressError: LocalizedError {
    case noProgress, limit, unverifiedResult
    var errorDescription: String? {
        switch self {
        case .noProgress: "That step hasn't changed the result. I'll stop here rather than repeat it."
        case .limit: "I've reached the limit for this run. Tell me how you'd like to continue."
        case .unverifiedResult: "The previous action couldn't be verified, so I've stopped this run."
        }
    }
}

/// A native result. The model proposes actions; only the executor creates this value.
struct CoworkerActionResult: Sendable, Equatable {
    /// `changed`: the page answered, so the next look can go on from there. Whether it was the right answer is not known.
    enum Verification: String, Sendable { case verified, changed, unverified }
    let message: String
    let verification: Verification
    var applicationPID: Int32? = nil
    /// For the person, when it is the last step: what there is now. The message is for the next step.
    var seen: String? = nil
    /// Only something to choose from was opened by it.
    var isOpening = false
    #if DEBUG
    var diagnostics: [String: String] = [:]
    #endif
    var canContinue: Bool { verification != .unverified }
}

extension CoworkerGenerating {
    /// All model adapters cross the same shape and content checks before native execution.
    private func readAgain(_ reply: CoworkerReply, for input: CoworkerRequest) async throws -> String? {
        let isTrusted = CoworkerModelSettings.provider == .chatGPT && CoworkerModelSettings.fallbackNotice == nil
        guard isTrusted, !reply.isPromise, CoworkerCaution.isRead(reply.message, from: input.observation) else { return try await read(for: input) }
        return CoworkerReader.direction(input.text) == nil || input.isCompared ? nil : try await compare(for: input)
    }

    func validatedResponse(to request: CoworkerRequest) async throws -> CoworkerReply {
        var input = request
        for attempt in 0...1 {
            let generated: CoworkerReply
            do { generated = try await respond(to: input) } catch CoworkerError.invalidResponse where attempt == 0 && CoworkerReader.isQuestion(input.text) {
                let read = try await read(for: input)
                // In the middle of a task an answer that could not be used is no end. The page is looked at once more.
                if read == nil, !input.checkpoints.isEmpty {
                    input.validationFeedback = "The last reply did not have the right form. Choose ONE next step on the current page."
                    continue
                }
                guard let words = read else { return CoworkerReply(message: "I can\u{2019}t find that in this window.", action: .answer, content: "", target: 0, start: "", minutes: 0) }
                return .init(message: words, action: .answer, content: "", target: 0, start: "", minutes: 0)
            } catch CoworkerError.invalidResponse where attempt == 0 && CoworkerFinder.isWorthAsking(after: nil, to: input) {
                guard let control = try await find(for: input) else { throw CoworkerError.invalidResponse }
                return CoworkerFinder.press(control)
            }
            try Task.checkCancellation()
            input.onStage?(.validatingReply)
            let data = try JSONEncoder().encode(generated)
            let decoded = try CoworkerReply.decode(String(decoding: data, as: UTF8.self))
            if let available = input.observation.availableActions, !available.contains(decoded.action) {
                #if DEBUG
                input.diagnosticTrace?.event("reply.rejected", ["why": "not possible here: \(decoded.action.rawValue)"])
                #endif
                throw CoworkerError.invalidResponse
            }
            let normalized = input.observation.mailDraft == nil ? decoded : CoworkerMailDraftPolicy.normalize(decoded)
            let reply = CoworkerMeetingDates.resolve(normalized, for: input).onPage(input.observation)
            var feedback = CoworkerMailDraftPolicy.feedback(for: reply, observation: input.observation)
            if [.write, .revise].contains(reply.action), let maximum = input.maximumDraftCharacters,
               reply.content.count > maximum {
                feedback = "Return the full revised draft within \(maximum) characters, preserving the supplied facts."
            }
            if attempt == 0, CoworkerFinder.isWorthAsking(after: reply, to: input), let control = try await find(for: input) { return CoworkerFinder.press(control) }
            // Asked for by itself, "press Cheapest" may well find it chosen. Within a task it leads nowhere.
            if feedback == nil, attempt == 0, !input.checkpoints.isEmpty { feedback = reply.chosenAlready(on: input.observation) }
            // What the page says is read by itself, and the best of several is calculated.
            if attempt == 0, reply.action == .answer, CoworkerReader.isQuestion(input.text), reply.isPromise || !reply.message.contains("?"),
               // ChatGPT's answer that stands on the page is not read a second time. The best of several is still calculated.
               let words = try await readAgain(reply, for: input) {
                return .init(message: words, action: .answer, content: "", target: 0, start: "", minutes: 0)
            }
            if reply.isPromise {
                guard attempt == 0 else { return .init(message: "I couldn\u{2019}t work that out from this window.", action: .answer, content: "", target: 0, start: "", minutes: 0) }
                feedback = CoworkerReply.announced
            }
            if attempt == 0, input.checkpoints.isEmpty, reply.asksPermission { feedback = CoworkerReply.permitted }
            if feedback == nil, let mismatch = CoworkerFacts.feedback(for: reply, to: input) {
                guard attempt == 0 else {
                    return .init(message: CoworkerFacts.unsure, action: .answer, content: "", target: 0, start: "", minutes: 0)
                }
                feedback = mismatch
            }
            if let feedback {
                #if DEBUG
                input.diagnosticTrace?.event("reply.rejected", ["why": feedback])
                #endif
                guard attempt == 0 else { throw CoworkerError.invalidResponse }
                input.validationFeedback = feedback
            } else { return reply }
        }
        throw CoworkerError.invalidResponse
    }
}

extension CoworkerReply {
    /// No condition may disappear quietly. What could not be seen on the page is said.
    func saying(_ words: String) -> CoworkerReply {
        .init(message: words, action: action, content: content, target: target, start: start, minutes: minutes, subject: subject, more: more)
    }
    @MainActor func honest(about request: CoworkerRequest) -> CoworkerReply {
        guard action == .answer, !more else { return self }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = request.timeZone
        guard let open = OrbitConditions.read(request.text, now: request.now, calendar: calendar).unchecked(in: message, on: request.observation, calendar) else { return self }
        return .init(message: message + " " + open, action: action, content: content, target: target, start: start, minutes: minutes)
    }
}
