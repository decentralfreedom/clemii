import AppKit
import ApplicationServices

/// Moving around needs no model: scrolling, tabs, zoom, one page back. Only a whole sentence counts,
/// in English and German, and only what can be undone by saying the opposite.
enum OrbitMove: Equatable, Sendable {
    /// In windows full, down is more than zero.
    case scroll(Double), top, bottom
    /// The last scroll once more, or a part of it.
    case again(Double)
    case nextTab, previousTab, zoomIn, zoomOut, back, forward, reload

    nonisolated static func named(_ request: String) -> Self? {
        let text = request.lowercased().replacingOccurrences(of: #"[.!?,]+"#, with: " ", options: .regularExpression)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
            .replacingOccurrences(of: #"^(?:hey )?(?:clemii )?(?:please |bitte |can you |could you |kannst du |könntest du )*"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"(?: please| bitte| mal| for me)+$"#, with: "", options: .regularExpression)
        func groups(_ pattern: String) -> [String?]? {
            guard let regex = try? NSRegularExpression(pattern: "^(?:" + pattern + ")$"), let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
            return (1..<max(1, match.numberOfRanges)).map { Range(match.range(at: $0), in: text).map { String(text[$0]) } }
        }
        func isUp(_ word: String?) -> Bool { ["up", "hoch", "rauf", "nach oben", "nach oben hin"].contains(word) }

        if groups(#"(?:scroll |go |jump )?(?:back )?(?:all the way (?:up|to the top)|to the (?:very )?(?:top|beginning)(?: of the page)?)|(?:scrolle?|geh|spring)(?: mal| bitte)?(?: zurück)? (?:ganz nach oben|(?:zum|an den) (?:seiten)?anfang(?: der seite)?)|ganz nach oben(?: scrollen)?"#) != nil { return .top }
        if groups(#"(?:scroll |go |jump )?(?:all the way (?:down|to the bottom)|to the (?:very )?(?:bottom|end)(?: of the page)?)|(?:scrolle?|geh|spring)(?: mal| bitte)? (?:ganz nach unten|(?:zum|ans) (?:seiten)?ende(?: der seite)?)|ganz nach unten(?: scrollen)?"#) != nil { return .bottom }
        let little = #"a little bit|a little|a bit|a tiny bit|ein bisschen|ein wenig|ein stück|etwas|leicht"#, lot = #"a lot|far|viel|weit|ein ganzes stück"#
        if let found = groups(#"scroll(?: (up|down))?(?: (\#(little)|\#(lot)))?(?: (up|down))?(?: more| further)?"#), !(found[0] != nil && found[2] != nil) {
            return .scroll(amount(found[1], little: little) * (isUp(found[0] ?? found[2]) ? -1 : 1))
        }
        let down = "runter|herunter|nach unten|hoch|rauf|nach oben"
        if let found = groups(#"scrolle?(?: mal| bitte)*(?: (\#(little)|\#(lot)))?(?: weiter)?(?: (\#(down)))?"#) { return .scroll(amount(found[0], little: little) * (isUp(found[1]) ? -1 : 1)) }
        if let found = groups(#"(?:(\#(little)|\#(lot)) )?(?:weiter )?(\#(down)) ?scrollen"#) { return .scroll(amount(found[0], little: little) * (isUp(found[1]) ? -1 : 1)) }
        if let found = groups(#"(?:page|(?:scroll |go )?(?:one|a) page) (up|down)"#) { return .scroll(isUp(found[0]) ? -0.85 : 0.85) }
        if groups("eine seite (?:runter|weiter runter|nach unten)") != nil { return .scroll(0.85) }
        if groups("eine seite (?:hoch|rauf|nach oben)") != nil { return .scroll(-0.85) }
        if groups("again|once more|(?:scroll |a bit )?more|further|keep scrolling|keep going|noch ?mal|nochmal|noch einmal|weiter ?scrollen|scrolle? weiter|noch weiter|weiter so|mehr") != nil { return .again(1) }
        if groups("(?:a )?(?:little|bit|tiny bit|little bit) (?:more|further)|(?:noch )?(?:ein bisschen|ein wenig|ein stück|etwas) (?:mehr|weiter)|noch (?:ein bisschen|ein wenig|ein stück|etwas)") != nil { return .again(0.5) }

        if groups("(?:(?:go|switch) to )?(?:the )?next tab|(?:(?:geh|wechsle?|spring)(?: mal| bitte)? )?(?:zum |in den |den )?nächste[nrs]? tab") != nil { return .nextTab }
        if groups("(?:(?:go|switch|back) (?:back )?to )?(?:the )?(?:previous|last) tab|(?:(?:geh|wechsle?|spring)(?: mal| bitte)? )?(?:zum |in den |den )?(?:vorherige|vorige|letzte)[nrs]? tab") != nil { return .previousTab }
        if groups("zoom in|make (?:it|the text|this|everything) (?:bigger|larger)|(?:zoome? )?(?:mal )?(?:rein|hinein|ran|heran)(?: ?zoomen| ?zoome)?|mach(?:e)?(?: es| das| den text| die schrift| alles)? größer|größer") != nil { return .zoomIn }
        if groups("zoom out|make (?:it|the text|this|everything) smaller|(?:zoome? )?(?:mal )?(?:raus|heraus)(?: ?zoomen| ?zoome)?|mach(?:e)?(?: es| das| den text| die schrift| alles)? kleiner|kleiner") != nil { return .zoomOut }
        if groups("(?:go |one page )?back(?: a page| one page)?|(?:geh(?:e)? )?(?:eine seite )?zurück|vorherige seite") != nil { return .back }
        if groups("go forward(?: a page| one page)?|(?:geh(?:e)? )?(?:eine seite )?(?:vor|vorwärts)") != nil { return .forward }
        if groups("(?:reload|refresh)(?: (?:the|this) page| page| it)?|(?:(?:lade?|aktualisiere)(?: bitte)? )?(?:die |diese )?seite (?:neu(?: laden)?|aktualisieren)|(?:lade?|aktualisiere)(?: die| diese)? seite(?: neu)?|neu laden|aktualisieren") != nil { return .reload }
        return nil
    }
    private nonisolated static func amount(_ word: String?, little: String) -> Double {
        guard let word else { return 0.6 }
        return word.range(of: "^(?:\(little))$", options: .regularExpression) != nil ? 0.25 : 1.7
    }

    /// Words to be typed as they are: "Type hello world", "Tippe Hallo Welt ein". "Type a reply to Anna"
    /// is a task and no text.
    nonisolated static func typing(_ request: String) -> String? {
        let text = request.trimmingCharacters(in: .whitespacesAndNewlines)
        for (pattern, isPlain) in [(#"^(?:please |bitte )?(?:type|tippe?|schreibe?)(?: bitte)?(?: the words| the text| exactly| literally| wörtlich| genau| den text| die wörter)[: ,]+(.+)$"#, true),
                                   (#"^(?:please |bitte )?(?:type|tippe?(?: ein)?)(?: bitte)?[:,]? [\"“„»'](.+)[\"”“«'][.!]?$"#, true),
                                   (#"^(?:please |bitte )?tippe?(?: bitte)? (.+?) ein[.!]?$"#, false), (#"^(?:please |bitte )?(?:tippe? ein|gib ein)[:,]? (.+)$"#, false), (#"^(?:please )?type[:,]? (.+)$"#, false)] {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive), let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)), let range = Range(match.range(at: 1), in: text) else { continue }
            let words = String(text[range])
            if !isPlain, words.range(of: #"(?i)^(?:an?|the|my|your|some|this|that|it|here|in(?:to)?|eine?[nmrs]?|de[rnm]|die|das|mein\w*|etwas|es|hier|auf|in) |\b(?:in(?:to)? the|and then|und dann|in das|ins|in den)\b"#, options: .regularExpression) != nil { return nil }
            return words
        }
        return nil
    }

    /// Said while it happens.
    var label: String {
        switch self {
        case .scroll, .top, .bottom, .again: "Scrolling"
        case .nextTab, .previousTab: "Switching tabs"
        case .zoomIn, .zoomOut: "Zooming"
        case .back: "Going back"
        case .forward: "Going forward"
        case .reload: "Reloading"
        }
    }

    // MARK: Doing it

    enum Failure: LocalizedError {
        case notHere(String), atTheEdge(String)
        var errorDescription: String? { switch self { case .notHere(let text), .atTheEdge(let text): text } }
    }

    /// True once it was seen to have happened.
    @MainActor func perform(in application: NSRunningApplication?) async throws -> Bool {
        guard AXIsProcessTrusted(), let application, !application.isTerminated else { throw CoworkerError.missingContext }
        let app = AXUIElementCreateApplication(application.processIdentifier)
        AXUIElementSetMessagingTimeout(app, 0.3)
        guard let window = CoworkerAX.element(kAXFocusedWindowAttribute, app) ?? CoworkerAX.element(kAXMainWindowAttribute, app) else { throw Failure.notHere("There is no window open to do this in.") }
        switch self {
        case .scroll(let windows): return try await Self.scroll(window, app: app) { place, step in place + windows * step }
        case .top: return try await Self.scroll(window, app: app) { _, _ in 0 }
        case .bottom: return try await Self.scroll(window, app: app) { _, _ in 1 }
        case .again: return false
        case .nextTab, .previousTab:
            let before = CoworkerAX.string(kAXTitleAttribute, window), url = CoworkerBrowserState.read(window).url
            try Self.press(48, flags: self == .nextTab ? .maskControl : [.maskControl, .maskShift], in: application)
            for _ in 0..<20 {
                try await Task.sleep(for: .milliseconds(25))
                if CoworkerAX.string(kAXTitleAttribute, window) != before || CoworkerBrowserState.read(window).url != url { return true }
            }
            return false
        case .zoomIn, .zoomOut: return try Self.choose("+-".map(String.init)[self == .zoomIn ? 0 : 1], or: self == .zoomIn ? "=" : nil, in: app)
        case .reload: return try Self.choose("R", in: app)
        case .back, .forward:
            let state = CoworkerBrowserState.read(window)
            guard state.page != nil, let button = Self.navigationButton(self == .back, in: window) else { throw Failure.notHere("I can\u{2019}t find a way \(self == .back ? "back" : "forward") in this window.") }
            guard CoworkerAX.attribute(kAXEnabledAttribute, button) as? Bool != false else { throw Failure.notHere(self == .back ? "This is the first page, there is no way back." : "There is no page to go forward to.") }
            guard AXUIElementPerformAction(button, kAXPressAction as CFString) == .success else { return false }
            for _ in 0..<60 {
                try await Task.sleep(for: .milliseconds(50))
                if CoworkerBrowserState.read(window).url != state.url { return true }
            }
            return false
        }
    }

    /// Moves the scroll bar itself, so it does not matter where the pointer is or how the wheel is set.
    @MainActor private static func scroll(_ window: AXUIElement, app: AXUIElement, to place: (Double, Double) -> Double) async throws -> Bool {
        guard let (area, bar) = scrollArea(window, app: app), let start = (CoworkerAX.attribute(kAXValueAttribute, bar) as? NSNumber)?.doubleValue else { throw Failure.notHere("There is nothing to scroll in this window.") }
        let height = CoworkerAX.frame(area)?.height ?? 0, full = contentHeight(area) ?? 0
        guard height > 0, full > height + 1 else { throw Failure.atTheEdge("Everything is on the screen.") }
        let end = min(1, max(0, place(start, height / (full - height))))
        guard abs(end - start) > 0.0005 else { throw Failure.atTheEdge(start < 0.5 ? "This is the top." : "This is the end.") }
        // A quarter of a second, fast first and then slower: one can follow where the page goes.
        let steps = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 1 : 14
        for step in 1...steps {
            let rest = 1 - Double(step) / Double(steps)
            guard AXUIElementSetAttributeValue(bar, kAXValueAttribute as CFString, NSNumber(value: start + (end - start) * (1 - rest * rest * rest))) == .success else { throw Failure.notHere("I can\u{2019}t scroll in this window.") }
            if step < steps { try await Task.sleep(for: .milliseconds(16)) }
        }
        for _ in 0..<10 {
            if let now = (CoworkerAX.attribute(kAXValueAttribute, bar) as? NSNumber)?.doubleValue, abs(now - start) > 0.0005 { return true }
            try await Task.sleep(for: .milliseconds(25))
        }
        return false
    }
    /// Around what has the keyboard, otherwise the largest one of the window.
    @MainActor private static func scrollArea(_ window: AXUIElement, app: AXUIElement) -> (AXUIElement, AXUIElement)? {
        func bar(_ node: AXUIElement) -> AXUIElement? {
            guard CoworkerAX.string(kAXRoleAttribute, node) == kAXScrollAreaRole, let bar = CoworkerAX.element(kAXVerticalScrollBarAttribute, node) else { return nil }
            var settable = DarwinBoolean(false)
            return AXUIElementIsAttributeSettable(bar, kAXValueAttribute as CFString, &settable) == .success && settable.boolValue ? bar : nil
        }
        var node = CoworkerAX.element(kAXFocusedUIElementAttribute, app)
        for _ in 0..<24 {
            guard let here = node, !CFEqual(here, window) else { break }
            // A small field with a bar of its own is not what is meant.
            if let found = bar(here), (CoworkerAX.frame(here)?.height ?? 0) > 200 { return (here, found) }
            node = CoworkerAX.element(kAXParentAttribute, here)
        }
        var stack = [window], count = 0, best: (AXUIElement, AXUIElement)?, size = 0.0
        while let here = stack.popLast(), count < 400 {
            count += 1
            if let found = bar(here), let frame = CoworkerAX.frame(here), frame.width * frame.height > size { (best, size) = ((here, found), frame.width * frame.height) }
            // What scrolls is the frame around the page, not something inside it.
            if CoworkerAX.string(kAXRoleAttribute, here) != "AXWebArea", let children = CoworkerAX.attribute(kAXChildrenAttribute, here) as? [AXUIElement] { stack += children.prefix(60) }
        }
        return best
    }
    @MainActor private static func contentHeight(_ area: AXUIElement) -> Double? {
        (CoworkerAX.attribute(kAXContentsAttribute, area) as? [AXUIElement] ?? CoworkerAX.attribute(kAXChildrenAttribute, area) as? [AXUIElement])?
            .filter { CoworkerAX.string(kAXRoleAttribute, $0) != kAXScrollBarRole }.compactMap { CoworkerAX.frame($0)?.height }.max().map(Double.init)
    }

    /// Through the menu of the app: it is the same on every keyboard, and grey where it cannot be done.
    @MainActor private static func choose(_ key: String, or other: String? = nil, in app: AXUIElement) throws -> Bool {
        guard let bar = CoworkerAX.element(kAXMenuBarAttribute, app) else { throw CoworkerError.missingContext }
        func children(_ node: AXUIElement) -> [AXUIElement] { CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] ?? [] }
        for menu in children(bar).dropFirst() {
            for item in children(menu).flatMap(children) {
                guard let char = CoworkerAX.string(kAXMenuItemCmdCharAttribute, item), char == key || char == other, (CoworkerAX.attribute(kAXMenuItemCmdModifiersAttribute, item) as? NSNumber)?.intValue == 0 else { continue }
                guard CoworkerAX.attribute(kAXEnabledAttribute, item) as? Bool != false else { throw Failure.notHere("That is not possible in this window right now.") }
                return AXUIElementPerformAction(item, kAXPressAction as CFString) == .success
            }
        }
        throw Failure.notHere("This app has no command for that.")
    }
    @MainActor private static func navigationButton(_ isBack: Bool, in window: AXUIElement) -> AXUIElement? {
        var stack = [window], count = 0
        while let node = stack.popLast(), count < 400 {
            count += 1
            let role = CoworkerAX.string(kAXRoleAttribute, node)
            if role == "AXWebArea" { continue }
            if role == kAXButtonRole || role == kAXMenuButtonRole {
                let names = [CoworkerAX.string(kAXIdentifierAttribute, node) ?? "", CoworkerAX.label(node)].map { $0.lowercased() }
                if names.contains(where: { (isBack ? ["back", "zurück", "backbutton"] : ["forward", "vorwärts", "vor", "forwardbutton"]).contains($0) }) { return node }
            }
            if let children = CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] { stack += children.prefix(60) }
        }
        return nil
    }
    private static func press(_ key: CGKeyCode, flags: CGEventFlags, in application: NSRunningApplication) throws {
        guard let source = CGEventSource(stateID: .privateState) else { throw CoworkerError.missingContext }
        for isDown in [true, false] {
            guard let event = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: isDown) else { throw CoworkerError.missingContext }
            event.flags = flags
            event.setIntegerValueField(.eventSourceUserData, value: MailAssistantDestination.pasteEventMarker)
            event.postToPid(application.processIdentifier)
        }
    }
}
