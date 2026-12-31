import AppKit
import SwiftUI

/// Something that cannot be taken back waits for a yes.
extension AssistantCompanionController {
    func ask(about reply: CoworkerReply, _ words: String, choice: String?, in context: CoworkerContext, operation: UUID, quick: Quick? = nil) async {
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

    func goAhead(with asked: Question, on fresh: CoworkerContext) {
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
}
