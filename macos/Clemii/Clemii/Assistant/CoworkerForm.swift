import ApplicationServices
import Foundation

/// One small question about everything in a window that can be set: which of it did the person give something for?
///
/// A model that plans step by step sets the first field and forgets the rest. Matching the whole request to all fields
/// at once is easy for it, in a browser as in any app. The answer is a list of ordinary steps: each is looked up by
/// name, judged by `CoworkerCaution` and checked like any other. Values the person never said are dropped.
enum CoworkerForm {
    static let instructions = "A user says what they want done in a window. Take the request apart: one entry for EACH thing in it that a field, switch or menu of the window can hold, in the order it was said, to the very end. said: the words of the user for this one thing. number: the ONE control it belongs to. value: always in quotes. For a field the shortest value, such as \"3\" for \"three guests\"; for a switch \"on\" or \"off\"; for a menu the wanted choice, such as \"price, lowest first\" for \"cheapest first\". A thing belongs to one control only. Nothing for controls the user said nothing about. Never make up a value."
    static let schema = #"{"type":"object","properties":{"values":{"type":"array","maxItems":12,"items":{"type":"object","properties":{"said":{"type":"string","maxLength":120},"number":{"type":"integer"},"value":{"type":"string","maxLength":200}},"required":["said","number","value"],"additionalProperties":false}}},"required":["values"],"additionalProperties":false}"#
    private static let fields: Set = [kAXTextFieldRole, kAXComboBoxRole]

    static func controls(on page: CoworkerObservation) -> [CoworkerObservation.Element] {
        page.elements.filter { !$0.label.isEmpty && $0.value != CoworkerPrivacy.hidden && (fields.contains($0.role) || [kAXCheckBoxRole, kAXPopUpButtonRole].contains($0.role)) }
    }
    /// One control alone needs no list.
    static func isWorthAsking(after reply: CoworkerReply, to request: CoworkerRequest) -> Bool {
        guard request.checkpoints.isEmpty, [.fill, .press].contains(reply.action), request.observation.availableActions?.contains(.fill) != false else { return false }
        let controls = controls(on: request.observation)
        return controls.count > 1 && controls.count <= 40 && controls.contains { $0.id == reply.target }
    }
    static func question(_ request: CoworkerRequest) -> String {
        let day = request.now.formatted(Date.ISO8601FormatStyle(timeZone: request.timeZone).year().month().day())
        return controls(on: request.observation).map(\.line).joined(separator: "\n") + "\n\nToday is \(day). The user says: " + request.text
    }

    static func steps(in raw: String, for request: CoworkerRequest) -> [CoworkerReply.Next] {
        struct Answer: Decodable { struct Value: Decodable { var said: String?; let number: Int, value: String }; let values: [Value] }
        guard let answer = try? JSONDecoder().decode(Answer.self, from: Data(raw.utf8)) else { return [] }
        let controls = controls(on: request.observation)
        var seen = Set<Int>(), used = Set<String>()
        // The same words said once cannot belong to two controls. A broken value is none.
        let values = answer.values.filter { entry in
            guard entry.value.rangeOfCharacter(from: CharacterSet(charactersIn: "{}[]")) == nil else { return false }
            let words = CoworkerInstantCommand.folded(entry.said ?? "")
            return words.isEmpty || used.insert(words).inserted
        }
        return controls.compactMap { control in
            guard let value = values.first(where: { $0.number == control.id })?.value.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty, seen.insert(control.id).inserted else { return nil }
            switch control.role {
            case kAXCheckBoxRole:
                let isOn = control.value == CoworkerReply.chosen, wanted = CoworkerInstantCommand.folded(value)
                guard ["on", "off"].contains(wanted), isOn != (wanted == "on") else { return nil }
                return .init(action: .press, label: control.label, content: "")
            case kAXPopUpButtonRole:
                return control.value.map(CoworkerInstantCommand.folded) == CoworkerInstantCommand.folded(value) ? nil : .init(action: .fill, label: control.label, content: value)
            default:
                guard isSaid(value, in: request.text), control.value != value else { return nil }
                return .init(action: .fill, label: control.label, content: value)
            }
        }
    }

    private static func words(_ text: String) -> [String] {
        text.components(separatedBy: CharacterSet.alphanumerics.inverted).map(CoworkerInstantCommand.folded).filter { !$0.isEmpty }
    }
    /// Every word and number of a value has to come from the person. A date may be worked out from "tomorrow".
    static func isSaid(_ value: String, in request: String) -> Bool {
        if value.range(of: #"^\d{4}-\d{2}-\d{2}$|^\d{1,2}\.\d{1,2}\.\d{4}$|^\d{1,2}/\d{1,2}/\d{4}$"#, options: .regularExpression) != nil { return true }
        let numbers = ["1": ["one", "a", "ein", "eine", "einen", "einer"], "2": ["two", "zwei", "zweit"], "3": ["three", "drei", "dritt"], "4": ["four", "vier", "viert"], "5": ["five", "funf", "fünf"], "6": ["six", "sechs"], "7": ["seven", "sieben"], "8": ["eight", "acht"], "9": ["nine", "neun"], "10": ["ten", "zehn"]]
        let said = Set(words(request))
        return words(value).allSatisfy { word in said.contains(word) || numbers[word]?.contains(where: said.contains) == true || (word.count > 3 && said.contains { $0.hasPrefix(word) || word.hasPrefix($0) && $0.count > 3 }) }
    }

    /// The control buttons that were asked for as well come last: setting comes before searching.
    static func plan(_ steps: [CoworkerReply.Next], with reply: CoworkerReply, on page: CoworkerObservation, for request: String) -> (steps: [CoworkerReply.Next], more: Bool) {
        let named = Set(steps.map { CoworkerInstantCommand.folded($0.label) }), settable = Set(controls(on: page).map { CoworkerInstantCommand.folded($0.label) })
        let after = reply.then.filter { $0.action == .press && !named.contains(CoworkerInstantCommand.folded($0.label)) && !settable.contains(CoworkerInstantCommand.folded($0.label)) }
        return (steps + after, asksForMore(request))
    }
    /// Setting alone is not all of it.
    static func asksForMore(_ request: String) -> Bool {
        request.range(of: #"\b(?:apply|search|find|show|look|submit|send|click|press|tell|what|which|when|how|cheapest|best|anwenden|such\w*|finde?|zeig\w*|sende?|schick\w*|klick\w*|drück\w*|sag|was|welche\w*|wann|wie|günstigste\w*|beste\w*|gib)\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    // MARK: Menus

    /// The option that was meant, or nil: then all of them are named and the next look decides.
    static func option(_ wanted: String, among options: [String]) -> Int? {
        let said = words(wanted), offered = options.map(words), all = said.joined(separator: " ")
        if let exact = offered.firstIndex(of: said) { return exact }
        let inside = offered.indices.filter { !offered[$0].isEmpty && " \(all) ".contains(" \(offered[$0].joined(separator: " ")) ") }
        if let longest = inside.max(by: { offered[$0].count < offered[$1].count }), inside.filter({ offered[$0].count == offered[longest].count }).count == 1 { return longest }
        let shared = offered.map { Set($0).intersection(said).count }
        guard let most = shared.max(), most > 0, shared.filter({ $0 == most }).count == 1, let best = shared.firstIndex(of: most), most * 2 >= min(said.count, offered[best].count) else { return nil }
        return best
    }
}

extension LLMRuntime {
    /// Empty when nothing fits, and also when it could not be asked: the model's own plan stands then.
    func fillForm(for request: CoworkerRequest, provider: LLMProvider) async throws -> [CoworkerReply.Next] {
        do {
            return try await askSmall(CoworkerForm.instructions, CoworkerForm.question(request), schema: CoworkerForm.schema, provider: provider).map { CoworkerForm.steps(in: $0, for: request) } ?? []
        } catch {
            try Task.checkCancellation()
            return []
        }
    }
}
