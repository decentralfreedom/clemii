import ApplicationServices
import Foundation

/// One window as clemii sees it: the same few kinds of controls in every app, never rules for one app.
/// `CoworkerPageReader` fills it, `brief` says it to the model, `only` finds the one control meant by a name.
nonisolated struct CoworkerObservation: Codable, Sendable, Equatable {
    struct Element: Codable, Sendable, Equatable {
        let id: Int
        let role: String
        let label: String
        let url: String?
        var value: String? = nil
        var subrole: String? = nil
        /// Further up or down on the page. It is brought into view before it is used.
        var offscreen: Bool? = nil

        private static let kinds = ["AXLink": "link", kAXButtonRole: "button", kAXTextFieldRole: "field", kAXComboBoxRole: "field", kAXTextAreaRole: "text", kAXCheckBoxRole: "switch",
                                    kAXRadioButtonRole: "choice", kAXPopUpButtonRole: "menu", kAXMenuButtonRole: "menu", kAXMenuItemRole: "item", "AXOption": "suggestion", CoworkerDateField.date: "date", CoworkerDateField.time: "time", CoworkerItem.role: "file"]
        /// Quotes are left out of names, so a page cannot end its own line and start another.
        var line: String {
            func flat(_ text: String) -> String { text.replacingOccurrences(of: "\"", with: "'").split(whereSeparator: \.isWhitespace).joined(separator: " ") }
            var line = "\(id) \(subrole == "AXSearchField" ? "search field" : Self.kinds[role] ?? role) \"\(flat(label))\""
            if let value, !value.isEmpty { line += [kAXTextFieldRole, kAXComboBoxRole, kAXPopUpButtonRole, CoworkerDateField.date, CoworkerDateField.time].contains(role) ? " = \"\(flat(value))\"" : " (\(value))" }
            // A link without a name still says where it goes.
            if label.isEmpty, let url { line += " " + url.prefix(80) }
            return offscreen == true ? line + " (further down)" : line
        }
    }
    let application: String
    let window: String
    let selectedText: String
    let visibleText: String
    let elements: [Element]
    let editable: Bool
    let limitation: String?
    var mailDraft: MailDraft? = nil
    var pageURL: String? = nil
    /// Native executor capabilities for this observation. Nil is legacy/fixture input.
    var availableActions: [CoworkerReply.Action]? = nil
    /// The window holds more than could be read in time. Then nobody can say that a name stands there once.
    var isPartial: Bool? = nil
    /// The same for the part of the page that is not in view.
    var isPartialBelow: Bool? = nil
    /// All words of the page in order, when more of it was read than what is in view.
    var pageText: String? = nil
    /// Something here was left out because it is private. Then no picture is taken either.
    var privacy: CoworkerPrivacy? = nil
    /// System Settings: a switch there changes the Mac.
    var isSettings: Bool? = nil

    /// The one control meant by a name. What is in view comes first: that is what the person sees.
    func only(_ found: [Element]) -> Element? {
        guard isPartial != true else { return nil }
        let inView = found.filter { $0.offscreen != true }
        if !inView.isEmpty { return inView.count == 1 ? inView[0] : nil }
        return found.count == 1 && isPartialBelow != true ? found[0] : nil
    }

    private static let small: Set = ["the", "and", "for", "from", "with", "this", "that", "der", "die", "das", "den", "und", "fur", "von", "mit", "ein", "eine"]
    static let mostControls = 300, mostForModel = 48, mostBelow = 12
    /// What the model gets to read. Every control costs it time, so a long page is cut to what the
    /// request names, what is in view, and a few fields and buttons further down. The numbers stay
    /// those of the whole page.
    func shortlist(for request: String) -> CoworkerObservation {
        func words(_ text: String) -> Set<String> {
            Set(text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count > 2 && !Self.small.contains($0) })
        }
        let wanted = words(request)
        let weighed = elements.map { element -> (element: Element, weight: Int) in
            let isField = [kAXTextFieldRole, kAXComboBoxRole, kAXTextAreaRole, "AXOption", CoworkerDateField.date, CoworkerDateField.time].contains(element.role), isBelow = element.offscreen == true
            let named = words(element.label).intersection(wanted).count
            // A link nobody asked for, somewhere down the page, only costs time.
            if isBelow, named == 0, !isField, element.role != kAXButtonRole || element.label.isEmpty { return (element, -1) }
            return (element, 3 * named + (isBelow ? 0 : 2) + (isField ? 1 : 0))
        }.filter { $0.weight >= 0 }
        // In view it goes from the top. Further down the end counts first: there stands what goes on, such as Continue.
        let below = weighed.filter { $0.element.offscreen == true }.sorted { ($0.weight, $0.element.id) > ($1.weight, $1.element.id) }.prefix(Self.mostBelow)
        let inView = weighed.filter { $0.element.offscreen != true }.sorted { ($0.weight, $1.element.id) > ($1.weight, $0.element.id) }.prefix(Self.mostForModel - below.count)
        let kept = (inView + below).map(\.element).sorted { $0.id < $1.id }
        return .init(application: application, window: window, selectedText: selectedText, visibleText: visibleText, elements: kept, editable: editable,
                     limitation: limitation, mailDraft: mailDraft, pageURL: pageURL, availableActions: availableActions)
    }
    /// The page as the model reads it: one short line for each control, such as `12 button "Search"`.
    /// Reading is most of what a decision costs, so nothing stands there that decides nothing.
    struct Brief: Encodable {
        let application: String, window: String, selectedText: String, visibleText: String, elements: [String], editable: Bool
        let limitation: String?, mailDraft: MailDraft?, pageURL: String?, availableActions: [CoworkerReply.Action]?
    }
    func brief(for request: String) -> Brief {
        // What stands on a button is read on the button, not a second time in the text.
        let elements = shortlist(for: request).elements, names = Set(elements.map(\.label))
        let text = visibleText.split(separator: "\n").filter { !names.contains(String($0)) }.joined(separator: "\n")
        return .init(application: application, window: window, selectedText: selectedText, visibleText: text, elements: elements.map(\.line),
              editable: editable, limitation: limitation, mailDraft: mailDraft, pageURL: pageURL, availableActions: availableActions)
    }
    struct MailDraft: Codable, Sendable, Equatable {
        let subject: String
        let body: String
    }
}
