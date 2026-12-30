import ApplicationServices
import Foundation

/// One small question instead of a whole plan: which control does what was said, or none?
///
/// Planning a task on a full page is a lot for a model on the Mac, and it then says "I can't" next to
/// the right button. Matching one sentence to one control is easy for it, even among every control of
/// the page. So this is asked where Orbit would otherwise give up. It only ever proposes a press:
/// `CoworkerCaution` judges it like any other.
enum CoworkerFinder {
    static let instructions = "You match what a user says to one control in a window. The control may be called something else or be in another language. Answer with the number of the one control that does what the user wants, or 0 when no control does it."
    static let schema = #"{"type":"object","properties":{"number":{"type":"integer"}},"required":["number"],"additionalProperties":false}"#

    private static let roles: Set = [kAXButtonRole, "AXLink", kAXRadioButtonRole, kAXCheckBoxRole, kAXPopUpButtonRole, kAXMenuButtonRole, kAXMenuItemRole]
    static func candidates(on page: CoworkerObservation) -> [CoworkerObservation.Element] {
        page.elements.filter { roles.contains($0.role) && !$0.label.isEmpty }
    }

    static func question(_ request: CoworkerRequest) -> String {
        candidates(on: request.observation).map(\.line).joined(separator: "\n") + "\n\nThe user says: " + request.text
    }

    /// Only a number that was offered counts.
    static func control(in raw: String, on page: CoworkerObservation) -> CoworkerObservation.Element? {
        struct Found: Decodable { let number: Int }
        guard let found = try? JSONDecoder().decode(Found.self, from: Data(raw.utf8)) else { return nil }
        return candidates(on: page).first { $0.id == found.number }
    }

    /// Worth asking when a first step was asked for and only words, or nothing usable, came back. A question gets its
    /// answer, and a reply to clemii's own question is not a command.
    static func isWorthAsking(after reply: CoworkerReply?, to request: CoworkerRequest) -> Bool {
        reply?.action ?? .answer == .answer && request.checkpoints.isEmpty && request.validationFeedback == nil
            && request.observation.availableActions?.contains(.press) != false
            && request.history.last?.response.contains("?") != true
            && !CoworkerCaution.wantsAnswer(request.text) && !candidates(on: request.observation).isEmpty
    }

    static func press(_ control: CoworkerObservation.Element) -> CoworkerReply {
        .init(message: "I will press \u{201C}\(control.label.prefix(80))\u{201D}.", action: .press, content: "", target: control.id, start: "", minutes: 0)
    }
}

extension LLMRuntime {
    /// Nil when nothing fits, and also when it could not be asked: the first answer stands then.
    func findControl(for request: CoworkerRequest, provider: LLMProvider) async throws -> CoworkerObservation.Element? {
        guard let model = QwenModel(provider: provider) else { return nil }
        do {
            return CoworkerFinder.control(in: try await fillInForm(instructions: CoworkerFinder.instructions, text: CoworkerFinder.question(request), schema: CoworkerFinder.schema, model: model), on: request.observation)
        } catch {
            try Task.checkCancellation()
            return nil
        }
    }
}
