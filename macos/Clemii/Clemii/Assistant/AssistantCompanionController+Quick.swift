import AppKit
import SwiftUI

/// Commands that need no model, also while the person still speaks.
extension AssistantCompanionController {
    // MARK: Without a model

    /// What is decided by the words alone and can be undone by saying the opposite.
    struct Quick { let label: String, asks: String?, run: () async throws -> (response: String, worked: Bool) }

    /// `early`: the key is still held. Then only what can be undone by saying the opposite, never a menu command.
    func quick(for request: String, early: Bool = false) async -> Quick? {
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

    func menuCommand(for request: String) async -> Quick? {
        guard mode() == .withMe, let application = sourceApplication, let command = await menu(request, application) else { return nil }
        let choose = chooseMenu, name = "\u{201C}\(command.title)\u{201D}"
        return Quick(label: "Choosing \(name)", asks: command.asks ? command.title : nil) {
            let worked = try await choose(command, application)
            return (worked ? "" : "I chose \(name) in the menu. Have a look.", worked)
        }
    }

    /// Quick and quiet: what is done is seen, so nothing has to be said about it.
    func perform(_ quick: Quick, for request: String, operation: UUID) async throws {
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
    func finish(_ result: (response: String, worked: Bool), for request: String) {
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
    func settleEarly(_ text: String, sessionID: UUID) -> Bool {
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
}
