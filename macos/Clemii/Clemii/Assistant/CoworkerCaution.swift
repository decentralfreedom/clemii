import ApplicationServices
import Foundation
import NaturalLanguage

/// What a step may do on its own, what needs a yes first, and what stays with the person.
/// Decided here from what stands on the page, never by the model.
nonisolated enum CoworkerCaution: Equatable {
    case go, ask(label: String), never(String)
    /// Several things with a price: which one is the person's choice.
    case choose(String)
    /// A website that nobody named.
    case visit(String)
    /// A web search with something from this window that the person did not say.
    case tell(String)

    /// `around` is the text of the card a control stands in, `agreed` the prices that already got a yes.
    static func judge(_ reply: CoworkerReply, on page: CoworkerObservation, goal: String = "", around: String? = nil, agreed: Set<String> = []) -> Self {
        let element = page.elements.first { $0.id == reply.target }
        switch reply.action {
        case .fill, .searchPage:
            if page.isSettings == true, let element, [kAXPopUpButtonRole, kAXSliderRole].contains(element.role) { return .ask(label: element.label) }
            guard let element, isPrivateField(element.label) else { return .go }
            return .never("\u{201C}\(element.label)\u{201D} is yours to fill in. Tell me when you\u{2019}re done.")
        case .press, .navigate, .openLink, .openPage:
            // An address the model wrote itself could carry away what stands on the page.
            if element == nil, reply.action != .press, let host = stranger(reply.content, on: page, goal: goal) { return .visit(host) }
            guard let element, !element.label.isEmpty else { return .go }
            // Opening it could run something.
            if element.role == CoworkerItem.role { return [CoworkerItem.Kind.folder, .file].contains { $0.rawValue == element.value } ? .go : .ask(label: element.label) }
            let isNamed = " \(plain(goal)) ".contains(" \(plain(element.label)) ")
            if page.isSettings == true, element.role == kAXCheckBoxRole, !isNamed { return .ask(label: element.label) }
            // The words that need a yes are known in English and German. Elsewhere every button does.
            if element.role == kAXButtonRole, !isNamed, isForeign(page) { return .ask(label: element.label) }
            // Paying comes first: "Buy now 49 €" has a price too, and is no choice.
            if asks(element.label) || (goesOn(element.label) && isPayment(page)) { return .ask(label: element.label) }
            if isChoice(element, on: page) {
                let details = prices(in: element.label).isEmpty ? around ?? "" : element.label, cost = prices(in: details)
                if cost.isEmpty, !prices(on: page).isEmpty, plain(element.label).range(of: "^(?:auswählen|wählen|select|choose|nehmen)\\b", options: .regularExpression) != nil { return .choose(element.label) }
                if !cost.isEmpty, !cost.allSatisfy(agreed.contains), !times(in: details).contains(where: goal.contains) { return .choose(short(details)) }
            }
            return .go
        case .search: return carriesAway(reply.content, from: page, goal: goal) ? .tell(reply.content) : .go
        // These send nothing: they show, look for something, or put words where the person sees them first.
        case .answer, .diagram, .newTab, .submitSearch, .write, .revise, .meeting, .email: return .go
        // Only the person's own words "click here" get that far, see `CoworkerDesktopControl`.
        case .clickHere: return .go
        }
    }

    /// Outside a browser stands what is on this Mac: names of files, messages, notes.
    private static func carriesAway(_ query: String, from page: CoworkerObservation, goal: String) -> Bool {
        guard page.pageURL == nil else { return false }
        let said = Set(plain(goal).split(separator: " "))
        let here = Set(plain(([page.window, page.visibleText, page.selectedText] + page.elements.map(\.label)).joined(separator: " ")).split(separator: " "))
        return plain(query).split(separator: " ").contains { $0.count > 2 && !said.contains($0) && here.contains($0) }
    }

    /// The website of an address, unless it is open already, well known, or named by the person.
    static func stranger(_ address: String, on page: CoworkerObservation, goal: String) -> String? {
        func host(_ text: String?) -> String? { text.flatMap(URL.init(string:))?.host?.lowercased().replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression) }
        guard let site = host(address) else { return nil }
        if site == host(page.pageURL) || CoworkerInstantCommand.knownHosts.contains(site) { return nil }
        // "skyscanner" allows skyscanner.de, never skyscanner.evil.io.
        var parts = site.split(separator: ".").map(String.init).dropLast()
        if parts.count > 1, let last = parts.last, ["co", "com", "org", "net", "gov", "ac"].contains(last) { parts.removeLast() }
        guard let name = parts.last, name.count > 1 else { return site }
        let words = plain(goal).split(separator: " ").map(String.init)
        let isNamed = words.indices.contains { start in (1...3).contains { words[start...].prefix($0).joined() == name.replacingOccurrences(of: "-", with: "") } }
        return isNamed ? nil : site
    }

    private static func isForeign(_ page: CoworkerObservation) -> Bool {
        let recognizer = NLLanguageRecognizer()
        recognizer.processString(String(page.visibleText.prefix(2_000)))
        guard page.visibleText.count > 200, let likely = recognizer.languageHypotheses(withMaximum: 1).first else { return false }
        return likely.value > 0.8 && ![.english, .german].contains(likely.key)
    }

    /// One of several alike: a price in its name, or the same name more than once.
    static func isChoice(_ element: CoworkerObservation.Element, on page: CoworkerObservation) -> Bool {
        !isSorting(element) && !prices(in: element.label).isEmpty || page.elements.filter { $0.role == element.role && $0.label == element.label }.count > 1
    }
    private static func times(in text: String) -> [String] { text.matches(of: /\b\d{1,2}:\d{2}\b/).map { String($0.output) } }
    /// "Weiter, Auswahl: München Hbf nach Bremen Hbf, …" says more without its first words.
    private static func short(_ details: String) -> String {
        let text = details.replacingOccurrences(of: "^(?:weiter|continue|select|auswählen|next)[, ]+(?:auswahl: ?|selection: ?)?", with: "", options: [.regularExpression, .caseInsensitive])
        return String(text.replacingOccurrences(of: "\u{00A0}", with: " ").prefix(140)).trimmingCharacters(in: CharacterSet(charactersIn: " .,"))
    }

    /// Sending, paying, booking, deleting and publishing, in English and German. Whole phrases count:
    /// "Reise buchen" leads to a search, "Jetzt buchen" may cost money.
    static func asks(_ label: String) -> Bool {
        let text = plain(label)
        func has(_ pattern: String) -> Bool { text.range(of: pattern, options: .regularExpression) != nil }
        let verbs = "send|delete|erase|remove|publish|pay|buy|purchase|donate|unsubscribe|subscribe|uninstall|transfer|checkout|senden|abschicken|absenden|löschen|entfernen|veröffentlichen|bezahlen|zahlen|kaufen|bestellen|überweisen|spenden|kündigen|abonnieren|abmelden|deinstallieren|posten"
        if has("zahlungspflichtig|kostenpflichtig|\\b(?:place|complete|confirm|submit) (?:an |the |your |my )?order|\\border now\\b|\\bcheck out\\b|\\blog ?out\\b|\\bsign ?out\\b|\\b(?:cancel|end|upgrade|change|start) (?:my |the |your )?(?:plan|subscription|membership|trial|order|booking)\\b") { return true }
        // It enters what the browser knows about the person.
        if has("\\bauto ?fill\\b|\\bautomatisch(?:es)? ausfüllen\\b") { return true }
        if has("^(?:book|book now|book it|buchen|post)$|\\b(?:jetzt|verbindlich|now) (?:\\w+ ){0,2}(?:buchen|reservieren)\\b|\\b(?:confirm|complete) (?:the |your |my )?(?:booking|reservation|purchase|payment)\\b|\\bbuchung (?:abschließen|bestätigen)\\b|\\breserve now\\b") { return true }
        // At the start it is what the control does; in a long text it is only mentioned.
        if has("^(?:jetzt |now |please |bitte )?(?:\(verbs))\\b") { return true }
        return text.split(separator: " ").count <= 5 && has("\\b(?:\(verbs)|papierkorb|trash)\\b")
    }

    /// On a page about paying, the plain button may be the one that pays.
    private static func goesOn(_ label: String) -> Bool {
        plain(label).range(of: "^(?:weiter|continue|next|confirm|bestätigen|ok|okay|submit|fertig|done|agree|accept|zustimmen|akzeptieren|abschließen|finish|proceed)\\b", options: .regularExpression) != nil
    }
    static func isPayment(_ page: CoworkerObservation) -> Bool {
        let address = page.pageURL.flatMap(URL.init(string:)).map { ($0.path + "#" + ($0.fragment ?? "")).lowercased() } ?? ""
        return address.range(of: "checkout|payment|zahlung|bezahl|/kasse|/cart/pay", options: .regularExpression) != nil
            || page.visibleText.lowercased().range(of: "zahlungsart|zahlungsmittel|zahlungspflichtig|kreditkartennummer|kartennummer|card number|payment method|\\bcvc\\b|\\bcvv\\b", options: .regularExpression) != nil
    }

    static func isPrivateField(_ label: String) -> Bool {
        plain(label).range(of: "karten ?nummer|card ?number|credit ?card|kreditkarte|\\bcvc\\b|\\bcvv\\b|prüfziffer|sicherheitscode|security code|\\biban\\b|kontonummer|account number|passwor[dt]|passcode|\\bpin\\b|\\btan\\b|einmalcode|one time code", options: .regularExpression) != nil
    }

    private static func plain(_ label: String) -> String {
        label.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }.joined(separator: " ")
    }

    // MARK: The answer

    /// Only the whole sentence counts. "Yes, but the later one" is a new request.
    static func isYes(_ answer: String) -> Bool {
        ["yes", "yes please", "yeah", "yep", "sure", "ok", "okay", "do it", "go ahead", "confirm", "yes do it", "yes go ahead", "book it", "yes book it", "buy it", "yes buy it", "send it", "yes send it",
         "ja", "ja bitte", "ja gerne", "gerne", "klar", "ja klar", "jawohl", "passt", "ja passt", "mach das", "ja mach das", "mach es", "ja mach es", "mach", "ja mach", "buch das", "ja buch das", "buch es", "ja buch es", "buchen", "ja buchen",
         "ja kaufen", "ja senden", "okay mach das", "ok mach das"].contains(plain(answer))
    }
    static func isNo(_ answer: String) -> Bool {
        ["no", "nope", "no thanks", "no thank you", "stop", "cancel", "dont", "don t", "not now", "leave it", "nein", "nein danke", "nee", "nicht", "jetzt nicht", "abbrechen", "stopp", "lass es", "lass das", "doch nicht", "nein lass"].contains(plain(answer))
    }

    /// "Type Bremen here" ends with the typing. Everything else goes on after a field is filled.
    static func isOnlyTyping(_ request: String) -> Bool {
        plain(request).range(of: "^(?:hey clemii )?(?:please |bitte )?(?:type|enter|fill|write|put|tippe?|schreibe?|trage?|gib|fülle?)\\b", options: .regularExpression) != nil
    }

    /// The same control after its page finished loading: "Cheapest, fetching results, 130 €" becomes "Cheapest, 130 €".
    /// It may lose words, never gain one, change its price or become something that needs a yes.
    static func isStill(_ label: String, now: String) -> Bool {
        if now == label { return true }
        let (old, new) = (plain(label).split(separator: " "), plain(now).split(separator: " "))
        return !new.isEmpty && old.first == new.first && Set(new).isSubset(of: old) && prices(in: label) == prices(in: now) && !asks(now)
    }

    /// "Cheapest from 130 €" puts the offers in order. It takes none of them.
    static func isSorting(_ element: CoworkerObservation.Element) -> Bool {
        [kAXRadioButtonRole, "AXTab"].contains(element.role)
            && plain(element.label).range(of: "^(?:am |the )?(?:cheapest|best|fastest|quickest|günstigste|beste|schnellste|billigste)", options: .regularExpression) != nil
    }

    /// "Find the cheapest flight" ends with the flight, "open YouTube" with the page.
    /// What was named one after the other: "Click A and then B" are two steps.
    static func steps(in request: String) -> [String] {
        let next = #"(?i)[,.;]?\s+(?:and then|then|after that|afterwards|und dann|dann|und danach|danach|anschließend|(?:and|und)(?=\s+(?:click|press|select|open|klicke?|drücke?|wähle?|öffne)\b))\b[,:]?\s+(?=\S)"#
        return request.replacingOccurrences(of: next, with: "\n", options: .regularExpression).split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }
    /// Steps that are all clicks on something named need no model.
    static func clicks(in request: String) -> [CoworkerReply.Next] {
        let steps = steps(in: request), names = steps.compactMap(CoworkerInstantCommand.pressing)
        return names.count > 1 && names.count == steps.count ? names.map { .init(action: .press, label: $0, content: "") } : []
    }
    static func wantsAnswer(_ request: String) -> Bool {
        plain(request).range(of: "^(?:hey clemii )?(?:(?:now|so|and|but|okay|ok|well|no|und|aber|also|jetzt|ja|nein|please|bitte) )*(?:what|which|who|when|where|how|was|welche[rsnm]?|wer|wann|wo|wie|tell me|sag mir|nenne?|compare|vergleiche?)\\b|\\b(?:cheapest|lowest|günstigste[rsnm]?|billigste[rsnm]?|niedrigste[rsnm]?|how much|wie viel)\\b", options: .regularExpression) != nil
    }

    /// Every price on the page. Between question and yes none may change.
    static func prices(on page: CoworkerObservation) -> [String] { prices(in: page.visibleText) }
    static func prices(in text: String) -> [String] {
        // Pages keep a price together with spaces that do not break.
        let text = text.replacingOccurrences(of: "[\\u00A0\\u202F\\u2009]", with: " ", options: .regularExpression)
        let pattern = #"(?:[€$£] ?\d{1,3}(?:[.,\u00A0 ]?\d{3})*(?:[.,]\d{2})?|\d{1,3}(?:[.,\u00A0 ]?\d{3})*(?:[.,]\d{2})? ?(?:€|EUR\b|[Ee]uros?\b|\$|£))"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        var seen = Set<String>()
        return regex.matches(in: text, range: NSRange(text.startIndex..., in: text))
            .compactMap { Range($0.range, in: text).map { String(text[$0])} }.filter { seen.insert($0).inserted }
    }

    static func isGerman(_ text: String) -> Bool {
        let recognizer = NLLanguageRecognizer()
        recognizer.languageConstraints = [.english, .german]
        recognizer.processString(text)
        return recognizer.dominantLanguage == .german
    }

    /// The control the yes was for, on a page read again. Of several alike it is the one at the same place among as many.
    static func same(_ id: Int, in then: CoworkerObservation, on now: CoworkerObservation) -> Int? {
        prices(on: now) == prices(on: then) ? place(of: id, in: then, on: now) : nil
    }
    /// The same control on the same page, read again after it was scrolled.
    static func place(of id: Int, in then: CoworkerObservation, on now: CoworkerObservation) -> Int? {
        guard now.pageURL == then.pageURL, let element = then.elements.first(where: { $0.id == id }) else { return nil }
        func alike(_ page: CoworkerObservation) -> [Int] { page.elements.filter { $0.role == element.role && $0.label == element.label && $0.url == element.url }.map(\.id) }
        let before = alike(then), after = alike(now)
        guard before.count == after.count, let place = before.firstIndex(of: id) else { return nil }
        return after[place]
    }

    /// Says only what stood on the page. The day is named when the page shows exactly one.
    static func question(choice: String, on page: CoworkerObservation, german: Bool) -> String {
        let day = day(on: page).map { " (\($0))" } ?? ""
        return german ? "\(choice)\(day). Soll ich das nehmen?" : "\(choice)\(day). Shall I take this one?"
    }
    static func question(label: String, chosen: String?, on page: CoworkerObservation, german: Bool) -> String {
        let site = page.pageURL.flatMap(URL.init(string:))?.host.map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 } ?? page.application
        // Taking something away costs nothing, so a price elsewhere on the page has nothing to do with it.
        let isTaking = plain(label).range(of: "\\b(?:remove|delete|erase|entfernen|löschen|unsubscribe|abmelden)\\b", options: .regularExpression) != nil
        let prices = isTaking ? [] : prices(on: page), seen = prices.count == 1 && chosen?.contains(prices[0]) != true ? prices[0] : nil
        let about = [chosen, seen].compactMap { $0 }.joined(separator: ", ")
        let start = about.isEmpty ? "" : about + ". "
        return german ? "\(start)Als N\u{00E4}chstes kommt \u{201E}\(label)\u{201C} auf \(site). Soll ich dr\u{00FC}cken?"
            : "\(start)Next is \u{201C}\(label)\u{201D} on \(site). Shall I press it?"
    }
    static func privateApp(_ name: String, german: Bool) -> String {
        german ? "\(name) bleibt privat. Ich lese und dr\u{00FC}cke dort nichts." : "\(name) stays private. I don\u{2019}t read or press anything there."
    }
    static func question(menu title: String, app: String, german: Bool) -> String {
        german ? "Das ist \u{201E}\(title)\u{201C} in \(app). Soll ich?" : "That is \u{201C}\(title)\u{201D} in \(app). Shall I?"
    }
    static func question(search query: String, german: Bool) -> String {
        german ? "Daf\u{00FC}r w\u{00FC}rde ich im Web nach \u{201E}\(query)\u{201C} suchen. Soll ich?" : "For this I would search the web for \u{201C}\(query)\u{201D}. Shall I?"
    }
    static func question(visit host: String, german: Bool) -> String {
        german ? "Daf\u{00FC}r w\u{00FC}rde ich \(host) \u{00F6}ffnen. Soll ich?" : "For this I would open \(host). Shall I?"
    }
    private static func day(on page: CoworkerObservation) -> String? {
        let pattern = #"\b\d{1,2}\. ?(?:\d{1,2}\.(?: ?\d{4})?|(?:Jan|Feb|Mär|Apr|Mai|Jun|Jul|Aug|Sep|Okt|Nov|Dez)[a-zä]*\.?(?: \d{4})?)"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let text = page.visibleText.replacingOccurrences(of: "\u{00A0}", with: " ")
        let found = Set(regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { Range($0.range, in: text).map { String(text[$0]) } })
        return found.count == 1 ? found.first : nil
    }

    /// "I've filled the form. Which day?" keeps its question. What was done is told by the steps themselves.
    static func withoutClaims(_ message: String) -> String {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.hasSuffix("?") else { return message }
        let kept = text.replacingOccurrences(of: #"(?i)(?:^|(?<=[.!]\s))(?:I[\u2019']ve|I have|Ich habe)\b[^.!?]*[.!]\s+"#, with: "", options: .regularExpression)
        return kept.isEmpty ? message : kept
    }

    /// A reading of the page: every number in it stands there. Anything else could be a claim of something done.
    static func isRead(_ message: String, from page: CoworkerObservation) -> Bool {
        let numbers = message.matches(of: /\d+(?:[:.,]\d+)*/).map { String($0.output) }.filter { $0.count > 1 }
        // Also what lies further down, for a comparison takes in the whole page.
        let text = CoworkerReader.text(of: page)
        return !numbers.isEmpty && numbers.allSatisfy { text.contains($0) || page.visibleText.contains($0) }
    }
}

enum CoworkerCautionError: LocalizedError {
    case yours(String)
    var errorDescription: String? { if case .yours(let text) = self { text } else { nil } }
}
