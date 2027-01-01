import ApplicationServices
import Foundation

/// Reads one window: its text, and every control with its name and place. It knows kinds of controls,
/// not apps, so a new app needs no new code.
nonisolated enum CoworkerPageReader {
    struct Result {
        let window: AXUIElement, windowFrame: CGRect?, browser: CoworkerBrowserState
        var title = "", selected = "", isSecure = false, privacy: CoworkerPrivacy?, isFocusPrivate = false
        /// What stood in each control and where it led, to notice a change before anything is pressed.
        var values: [Int: String] = [:], urls: [Int: URL] = [:], fingerprint: [String] = []
        /// The whole page in its order, also what is not in view. Only for comparing, the planner gets the short one.
        var words: [String] = [], isCut = false
        var text: [String] = [], elements: [CoworkerObservation.Element] = []
        var frames: [Int: CGRect] = [:], controls: [Int: AXUIElement] = [:], labels: [Int: String] = [:]
        /// Not everything in view, or not everything outside of it, could be read in time.
        var isPartial = false, isPartialBelow = false
    }

    /// Only where the window is and which page it shows, for a step that presses nothing.
    static func address(of window: AXUIElement) -> Result {
        let browser = CoworkerBrowserState.read(window)
        var result = Result(window: window, windowFrame: CoworkerAX.frame(window), browser: browser)
        result.fingerprint = browser.contentFingerprint()
        return result
    }

    /// Nil when the app shows no window that can be read.
    static func read(_ pid: pid_t) -> Result? {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.08)
        guard let window = CoworkerAX.element(kAXFocusedWindowAttribute, app) else { return nil }
        let focused = CoworkerAX.element(kAXFocusedUIElementAttribute, app)
        let browser = CoworkerBrowserState.read(window), page = browser.page, windowFrame = CoworkerAX.frame(window)
        var result = Result(window: window, windowFrame: windowFrame, browser: browser)
        if let focused, CoworkerAX.string(kAXSubroleAttribute, focused) == kAXSecureTextFieldSubrole { result.isSecure = true; return result }
        result.title = CoworkerAX.string(kAXTitleAttribute, window) ?? ""
        let isFocusPrivate = focused.flatMap { CoworkerAX.node($0) }.map { CoworkerPrivacy.isPrivate(role: $0.role, label: $0.label, value: $0.value) } == true
        if isFocusPrivate { result.privacy = .field; result.isFocusPrivate = true }
        else { result.selected = focused.flatMap { CoworkerAX.string(kAXSelectedTextAttribute, $0) } ?? "" }
        let deadline = Date().addingTimeInterval(0.65)
        /// `path` is the place in the document, so the numbers stay the same wherever the page is scrolled to.
        struct Stop { let node: AXUIElement, depth: Int, path: [Int]; var isBelow = false }
        struct Control { let node: AXUIElement, path: [Int], label: String, frame: CGRect?, element: CoworkerObservation.Element }
        var queue: [Stop] = [], later: [Stop] = []
        // The active document gets the control budget before browser chrome.
        // A focused toolbar or many open tabs must not hide the page's search field.
        if let page = page { queue.append(.init(node: page, depth: 0, path: [0])) }
        if let focused {
            queue.append(.init(node: focused, depth: 0, path: [1]))
            var ancestor = CoworkerAX.element(kAXParentAttribute, focused)
            for _ in 0..<20 {
                guard let node = ancestor else { break }
                if CoworkerAX.string(kAXRoleAttribute, node) == "AXWebArea" { queue.append(.init(node: node, depth: 0, path: [2])); break }
                ancestor = CoworkerAX.element(kAXParentAttribute, node)
            }
        }
        if page == nil { queue.append(.init(node: window, depth: 0, path: [0])) }
        var visited = Set<CFHashCode>()
        var index = 0, seen = Set<String>(), count = 0, length = 0
        var found: [Control] = []
        // Every control in view counts: only then is "the one button with this name" true.
        // On a web page what lies above and below follows, once everything in view was read.
        // The words for the model stay short, or it gets slow.
        while true {
            if index >= queue.count {
                guard !later.isEmpty else { break }
                queue = later; later = []; index = 0
            }
            let stop = queue[index], node = stop.node, depth = stop.depth
            guard visited.count < 1_500, found.count < CoworkerObservation.mostControls, Date() < deadline else {
                if stop.isBelow { result.isPartialBelow = true } else { result.isPartial = true }
                break
            }
            index += 1
            guard !visited.contains(CFHash(node)), let part = CoworkerAX.node(node) else { continue }
            let role = part.role, frame = part.frame, title = part.label, isPrivate = CoworkerPrivacy.isPrivate(role: role, label: title, value: part.value)
            let value = isPrivate ? "" : part.value
            if isPrivate { result.privacy = .field }
            if let frame, let windowFrame, !frame.isEmpty, !frame.intersects(windowFrame) {
                // Beside the window is where pages hide things. Above and below is the rest of the page.
                guard page != nil, frame.maxX > windowFrame.minX, frame.minX < windowFrame.maxX else { visited.insert(CFHash(node)); continue }
                if !stop.isBelow { later.append(.init(node: node, depth: depth, path: stop.path, isBelow: true)); continue }
            }
            visited.insert(CFHash(node))
            if part.subrole == kAXSecureTextFieldSubrole || part.isHidden { continue }
            for candidate in [title, value] where !candidate.isEmpty && candidate != result.words.last {
                if length + candidate.count > 14_000 { result.isCut = true } else { result.words.append(candidate); length += candidate.count + 1 }
            }
            if !stop.isBelow, visited.count <= 220 {
                for candidate in [title, value] where !candidate.isEmpty {
                    let bounded = String(candidate.prefix(min(2_000, max(0, 7_000 - count))))
                    if !bounded.isEmpty, seen.insert(bounded).inserted { result.text.append(bounded); count += bounded.count }
                }
            }
            if role == kAXIncrementorRole, !isPrivate, let day = CoworkerDateField.group(around: node), !found.contains(where: { CFEqual($0.node, day.node) && $0.element.role == day.role }) {
                found.append(.init(node: day.node, path: stop.path, label: day.label, frame: CoworkerAX.frame(day.node), element: .init(id: 0, role: day.role, label: String(day.label.prefix(160)), url: nil, value: day.value, offscreen: stop.isBelow || CoworkerAX.isCut(frame) ? true : nil)))
            }
            if role == kAXTextFieldRole, page == nil, !isPrivate, let kind = CoworkerItem.read(node, name: value) {
                found.append(.init(node: node, path: stop.path, label: value, frame: frame, element: .init(id: 0, role: CoworkerItem.role, label: String(value.prefix(160)), url: nil, value: kind.rawValue)))
                continue
            }
            if role == kAXSliderRole, !isPrivate, let state = CoworkerSlider.state(node), !stop.isBelow || frame.map({ $0.width > 1 }) == true {
                let name = title.isEmpty ? "Slider" : title
                found.append(.init(node: node, path: stop.path, label: name, frame: frame, element: .init(id: 0, role: role, label: String(name.prefix(160)), url: nil, value: CoworkerSlider.shown(state), offscreen: stop.isBelow || CoworkerAX.isCut(frame) ? true : nil)))
            }
            let name = CoworkerAX.name(role: role, label: title, value: value)
            let isOption = role == kAXStaticTextRole && !name.isEmpty && CoworkerAX.element(kAXParentAttribute, node).flatMap { CoworkerAX.string(kAXRoleAttribute, $0) } == kAXListRole && CoworkerAX.isOption(node, role: role)
            if isOption || ["AXLink", kAXButtonRole, kAXTextAreaRole, kAXTextFieldRole, kAXComboBoxRole, kAXCheckBoxRole, kAXRadioButtonRole, kAXPopUpButtonRole, kAXMenuButtonRole, kAXMenuItemRole].contains(role),
               !stop.isBelow || frame.map({ $0.width > 1 && $0.height > 1 }) == true {
                let url = role == "AXLink" ? (CoworkerAX.attribute(kAXURLAttribute, node) as? URL)?.absoluteString : nil
                found.append(.init(node: node, path: stop.path, label: name, frame: frame, element: .init(id: 0, role: isOption ? "AXOption" : role, label: String(name.prefix(160)), url: url,
                    value: isPrivate ? CoworkerPrivacy.hidden : [kAXTextFieldRole, kAXComboBoxRole, kAXPopUpButtonRole].contains(role) ? String(value.prefix(250)) : CoworkerAX.isOn(node).map { $0 ? CoworkerReply.chosen : CoworkerReply.notChosen },
                    subrole: part.subrole, offscreen: stop.isBelow || CoworkerAX.isCut(frame) ? true : nil)))
            }
            // A page repeats the words of a field below it.
            let children = isPrivate ? [] : part.children
            if !children.isEmpty, depth >= 40 || children.count > 400 { if stop.isBelow { result.isPartialBelow = true } else { result.isPartial = true } }
            if depth < 40, !children.isEmpty {
                // Walk each visible subtree in document order. Breadth-first queue
                // allocation let broad sidebars consume the budget before nested
                // header inputs (the observed search field was node 453 vs 16).
                // Processing remains bounded by 1,500 nodes, depth 40 and 650 ms.
                let isNavigation = page != nil && part.subrole == "AXLandmarkNavigation"
                let path = isNavigation ? [1_000_000] + stop.path : stop.path
                let descendants = children.prefix(400).enumerated().map { Stop(node: $1, depth: depth + 1, path: path + [$0], isBelow: stop.isBelow) }
                if isNavigation {
                    // Keep global navigation available, but give the page's main
                    // content a chance before a long sidebar exhausts the budget.
                    queue.append(contentsOf: descendants)
                } else {
                    queue.insert(contentsOf: descendants, at: index)
                }
            }
        }
        for control in found.sorted(by: { $0.path.lexicographicallyPrecedes($1.path) }) {
            let id = result.elements.count + 1, element = control.element
            result.elements.append(.init(id: id, role: element.role, label: element.label, url: element.url, value: element.value, subrole: element.subrole, offscreen: element.offscreen))
            if let frame = control.frame { result.frames[id] = frame }
            result.controls[id] = control.node
            result.labels[id] = control.label
        }
        result.values = result.controls.compactMapValues { CoworkerAX.string(kAXValueAttribute, $0) }
        result.urls = result.controls.compactMapValues { CoworkerAX.attribute(kAXURLAttribute, $0) as? URL }
        result.fingerprint = browser.contentFingerprint()
        return result
    }
}
