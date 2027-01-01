import ApplicationServices
import Foundation

/// One small question about everything in a window that can be set: which of it did the person give something for?
///
/// A model that plans step by step sets the first field and forgets the rest. Matching the whole request to all fields
/// at once is easy for it, in a browser as in any app. The answer is a list of ordinary steps: each is looked up by
/// name, judged by `CoworkerCaution` and checked like any other. Values the person never said are dropped.
enum CoworkerForm {
    static let instructions = "A user says what they want done in a window. Take the request apart: one entry for EACH thing in it that a field, switch or menu of the window can hold, in the order it was said, to the very end. said: the words of the user for this one thing. number: the ONE control it belongs to. value: for a field the shortest value, only 3 for three guests and only 80 for under 80 euros; for a date YYYY-MM-DD and for a time HH:MM; for a switch on or off; for a menu the wanted choice, such as price, lowest first for cheapest first. A thing belongs to one control only. Nothing for controls the user said nothing about. Never make up a value."
    /// No lengths in here: they make the grammar huge, and preparing it once took 38 seconds. The code cuts instead.
    static let schema = #"{"type":"object","properties":{"values":{"type":"array","items":{"type":"object","properties":{"said":{"type":"string"},"number":{"type":"integer"},"value":{"type":"string"}},"required":["said","number","value"],"additionalProperties":false}}},"required":["values"],"additionalProperties":false}"#
    private static let fields = CoworkerFillable.fields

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
        struct Answer: Decodable { struct Value: Decodable { var said: String?; let number: Int; var value: String }; let values: [Value] }
        guard let answer = try? JSONDecoder().decode(Answer.self, from: Data(raw.utf8)) else { return [] }
        let controls = controls(on: request.observation)
        var seen = Set<Int>(), used = Set<String>()
        // The same words said once cannot belong to two controls. Where a small model breaks off, the words that were said stand in.
        let values = answer.values.prefix(12).map { entry in
            var entry = entry
            if entry.value.rangeOfCharacter(from: CharacterSet(charactersIn: "{}[]")) != nil { entry.value = entry.said ?? "" }
            return entry
        }.filter { entry in
            guard entry.value.count <= 200 else { return false }
            let words = CoworkerInstantCommand.folded(entry.said ?? "")
            return words.isEmpty || used.insert(words).inserted
        }
        return controls.compactMap { control in
            guard let value = values.first(where: { $0.number == control.id }).map({ clean($0.value, for: control) }), !value.isEmpty, seen.insert(control.id).inserted else { return nil }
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
    private static let numbers = ["1": ["one", "a", "ein", "eine", "einen", "einer"], "2": ["two", "zwei", "zweit"], "3": ["three", "drei", "dritt"], "4": ["four", "vier", "viert"], "5": ["five", "funf", "fünf"], "6": ["six", "sechs"], "7": ["seven", "sieben"], "8": ["eight", "acht"], "9": ["nine", "neun"], "10": ["ten", "zehn"]]
    /// "under 100 euros" is 100 where a price goes, and "zwei" is 2.
    private static func clean(_ value: String, for control: CoworkerObservation.Element) -> String {
        let value = value.trimmingCharacters(in: CharacterSet(charactersIn: "\"\u{201C}\u{201D}'").union(.whitespacesAndNewlines))
        let digits = value.matches(of: /\d+(?:[.,]\d+)?/)
        guard fields.contains(control.role), control.label.range(of: #"\b(?:price|number|max\w*|min\w*|amount|guests|people|preis|anzahl|betrag|gäste|personen)\b"#, options: [.regularExpression, .caseInsensitive]) != nil else { return value }
        if digits.count == 1 { return String(digits[0].output) }
        let spoken = words(value).compactMap { word in numbers.first { $0.key != "1" && $0.value.contains(word) }?.key }
        return digits.isEmpty && spoken.count == 1 ? spoken[0] : value
    }
    /// Every word and number of a value has to come from the person. A date may be worked out from "tomorrow".
    static func isSaid(_ value: String, in request: String) -> Bool {
        if value.range(of: #"^\d{4}-\d{2}-\d{2}$|^\d{1,2}\.\d{1,2}\.\d{4}$|^\d{1,2}/\d{1,2}/\d{4}$"#, options: .regularExpression) != nil { return true }
        let said = Set(words(request))
        // "after 8" is 08:00 and "4 pm" is 16:00.
        if let time = CoworkerDateField.numbers(value, role: CoworkerDateField.time), value.count == 5 {
            return time[1] == 0 && !said.isDisjoint(with: ["\(time[0])", String(format: "%02d", time[0]), "\(time[0] - 12)"]) || request.contains(value) || request.contains(value.drop { $0 == "0" })
        }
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

extension CoworkerForm {
    static let choosing = "Which option of a menu does the user mean? The languages may differ. Return its number, or 0 when none of them is meant."
    static let choosingSchema = #"{"type":"object","properties":{"number":{"type":"integer"}},"required":["number"],"additionalProperties":false}"#

    /// What a word means for a box that is only on or off. Nil when it is neither.
    static func ticks(_ content: String) -> Bool? {
        let word = CoworkerInstantCommand.folded(content)
        if ["true", "yes", "on", "checked", "chosen", "selected", "1", "ja", "an", "ausgewahlt"].contains(word) { return true }
        if ["false", "no", "off", "unchecked", "notchosen", "0", "nein", "aus"].contains(word) { return false }
        return nil
    }
    /// The one field whose name stands in the request. Nil when none or several do: that is never guessed.
    static func named(in request: String, on page: CoworkerObservation) -> Int? {
        let words = CoworkerInstantCommand.folded(request)
        let fields = page.elements.filter { element in
            let name = CoworkerInstantCommand.folded(element.label).filter { $0.isLetter || $0.isNumber }
            return ["AXTextField", "AXTextArea", "AXComboBox"].contains(element.role) && name.count >= 4 && words.filter { $0.isLetter || $0.isNumber }.contains(name)
        }
        return fields.count == 1 ? fields[0].id : nil
    }
    /// What was chosen is the value of the box now, or stands at the end of its name: "Ticket type. One way".
    static func stands(_ chosen: String, in shown: [String]) -> Bool {
        let wanted = CoworkerInstantCommand.folded(chosen)
        return !wanted.isEmpty && (CoworkerInstantCommand.folded(shown.first ?? "") == wanted || shown.dropFirst().contains { CoworkerInstantCommand.folded($0).hasSuffix(wanted) })
    }
    /// First by the words, then by the meaning: "günstigste zuerst" is "Price: low to high".
    @MainActor static func choose(_ wanted: String, among options: [String]) async -> Int? {
        if let index = option(wanted, among: options) { return index }
        guard options.count > 1, options.count <= 60 else { return nil }
        struct Answer: Decodable { let number: Int }
        let list = options.enumerated().map { "\($0.offset + 1) \($0.element.prefix(80))" }.joined(separator: "\n")
        guard let raw = try? await LLMRuntime.shared.askSmall(choosing, "\(list)\n\nThe user wants: \(wanted)", schema: choosingSchema, provider: CoworkerModelSettings.provider),
              let answer = try? JSONDecoder().decode(Answer.self, from: Data(raw.utf8)), options.indices.contains(answer.number - 1), !options[answer.number - 1].isEmpty else { return nil }
        return answer.number - 1
    }
}

extension LLMRuntime {
    /// Empty when nothing fits, and also when it could not be asked: the model's own plan stands then.
    func fillForm(for request: CoworkerRequest, provider: LLMProvider) async throws -> [CoworkerReply.Next] {
        do {
            return try await askSmall(CoworkerForm.instructions, CoworkerForm.question(request), schema: CoworkerForm.schema, provider: provider, for: request).map { CoworkerForm.steps(in: $0, for: request) } ?? []
        } catch {
            try Task.checkCancellation()
            return []
        }
    }
}
