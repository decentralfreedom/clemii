import AppKit
import ApplicationServices

@MainActor
protocol CoworkerDesktopControlling {
    var availableActions: [CoworkerReply.Action] { get }
    func frame(for reply: CoworkerReply) -> CGRect?
    func perform(_ reply: CoworkerReply, request: String) async throws -> CoworkerActionResult
    func perform(_ reply: CoworkerReply, request: String, onVerification: @escaping @MainActor () -> Void) async throws -> CoworkerActionResult
    /// The person said yes to this one control.
    func confirm(_ reply: CoworkerReply)
    /// What comes next, so that the wait ends as soon as it is there.
    func expect(_ next: CoworkerReply.Next?)
    /// The text of the card a control stands in, like a fare with its price.
    func surroundings(of reply: CoworkerReply) -> String?
    /// Scrolls until the control is in view.
    func show(_ reply: CoworkerReply) async -> Bool
    /// Waits until the person did this step. `moved` tells where the control is now, or nil while it is out of sight.
    func follow(_ reply: CoworkerReply, moved: @escaping @MainActor (CGRect?) -> Void) async throws -> OrbitFollow.Result
}

extension CoworkerDesktopControlling {
    var availableActions: [CoworkerReply.Action] { [.newTab, .press, .clickHere, .navigate, .fill, .submitSearch] }
    func confirm(_ reply: CoworkerReply) {}
    func surroundings(of reply: CoworkerReply) -> String? { nil }
    func show(_ reply: CoworkerReply) async -> Bool { false }
    func follow(_ reply: CoworkerReply, moved: @escaping @MainActor (CGRect?) -> Void) async throws -> OrbitFollow.Result { .nothing }
    func perform(_ reply: CoworkerReply, request: String, onVerification: @escaping @MainActor () -> Void) async throws -> CoworkerActionResult {
        try await perform(reply, request: request)
    }
    func expect(_ next: CoworkerReply.Next?) { }
}

/// Exact voice commands do not need model inference or a preview/confirmation UI.
enum CoworkerDirectCommand {
    /// "Search for David Guetta" on a page with one search field: typed and sent in one go, without a model.
    /// Anything longer, or with a condition in it, is understood first.
    static func search(_ request: String, on page: CoworkerObservation) -> CoworkerReply? {
        let pattern = #"(?i)^\s*(?:hey\s+clemii[,!]?\s*)?(?:(?:please|can you|could you|bitte|kannst du)\s+)?(?:search(?:\s+here)?\s+for|such(?:e|st)?(?:\s+(?:hier|mal|bitte|mir))*\s+nach)\s+([^,;:?]+?)\s*(?:\s+(?:please|bitte))?[.!?]?\s*$"#
        guard page.pageURL?.hasPrefix("http") == true, page.availableActions?.contains(.fill) == true,
              let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: request, range: NSRange(request.startIndex..., in: request)),
              let range = Range(match.range(at: 1), in: request) else { return nil }
        let query = String(request[range])
        let holds = #"(?i)\b(?:and|then|from|to|under|over|with|without|in|on|this|here|current|tomorrow|today|und|dann|von|nach|unter|über|mit|ohne|auf|bei|diese\w*|hier|morgen|heute)\b"#
        guard query.split(whereSeparator: \.isWhitespace).count <= 5, query.range(of: holds, options: .regularExpression) == nil,
              CoworkerReader.direction(query) == nil, let field = page.only(page.elements.filter(CoworkerSiteSearch.isField)) else { return nil }
        return .init(message: "", action: .searchPage, content: query, target: field.id, start: "", minutes: 0)
    }

    static func reply(to request: String) -> CoworkerReply? {
        // Only an explicit web provider is an unambiguous shortcut. Generic
        // 'search for ... on this tab' needs the current page and conversation.
        let pattern = #"(?i)^\s*(?:hey\s+clemii[,!]?\s*)?(?:(?:please|can you|could you)\s+)?(?:search\s+(?:google|the web|the internet)\s+for|google)\s+(.+?)\s*[.!?]?\s*$"#
        if let regex = try? NSRegularExpression(pattern: pattern),
           let match = regex.firstMatch(in: request, range: NSRange(request.startIndex..., in: request)),
           let range = Range(match.range(at: 1), in: request) {
            let query = String(request[range]).trimmingCharacters(in: .whitespacesAndNewlines)
            // Compound requests need the observation loop, not a whole sentence in Google.
            let sequence = query.range(of: #"(?i)\b(?:then|and\s+(?:open|click|play|select|visit|go|search))\b"#, options: .regularExpression)
            let contextual = query.range(of: #"(?i)\b(?:this|here|current|then|within|inside)\b"#, options: .regularExpression)
            if !query.isEmpty, sequence == nil, contextual == nil {
                return .init(message: "I'll search for that.", action: .search, content: query, target: 0, start: "", minutes: 0)
            }
        }
        var words = request.lowercased().components(separatedBy: CharacterSet.letters.inverted)
            .filter { !$0.isEmpty }
        if words.first == "hey" { words.removeFirst() }
        // Its name, and the name it had before, as hush.
        if words.first == "clemii" || words.first == "hush" { words.removeFirst() }
        if words.starts(with: ["can", "you"]) || words.starts(with: ["could", "you"]) { words.removeFirst(2) }
        if words.first == "please" { words.removeFirst() }
        if words.last == "please" { words.removeLast() }
        let command = words.joined(separator: " ")
        let action: CoworkerReply.Action
        switch command {
        case "open a new tab", "open new tab", "open a new browser tab", "new tab", "öffne einen neuen tab", "neuer tab", "öffne bitte einen neuen tab", "mach einen neuen tab auf": action = .newTab
        case "click here", "click right here", "click where i am pointing", "klick hier", "klicke hier", "klick mal hier": action = .clickHere
        default: return nil
        }
        return .init(message: action == .newTab ? "I'll open a new tab." : "I'll click where you pointed.",
                     action: action, content: "", target: 0, start: "", minutes: 0)
    }
}

/// Binds native actions to an observed process/window/control. No model-supplied code,
/// shortcut, or pixel coordinate is executed. Pixel clicking requires a user-pointed location.
@MainActor
final class CoworkerDesktopControl: CoworkerDesktopControlling {
    private let application: NSRunningApplication
    private let window: AXUIElement
    private let targets: [Int: AXUIElement]
    private let labels: [Int: String]
    /// Days and times made of several numbers, and which of the two each one is.
    private let dates: [Int: String]
    private let items: [Int: String]
    private let pointer: CGPoint
    private let windowFrame: CGRect
    private let values: [Int: String]
    private let urls: [Int: URL]
    private let sourcePage: URL?
    private let sourceContent: [String]
    private var confirmed: Int?
    private static let browsers = Set(["com.apple.safari", "com.google.chrome", "com.google.chrome.canary",
        "com.brave.browser", "com.microsoft.edgemac", "company.thebrowser.browser", "org.mozilla.firefox", "com.operasoftware.opera"])

    init(application: NSRunningApplication, read: CoworkerPageReader.Result, pointer: CGPoint) throws {
        guard let frame = read.windowFrame else { throw CoworkerError.changedContext }
        self.application = application; self.window = read.window; self.targets = read.controls; self.labels = read.labels
        dates = Dictionary(uniqueKeysWithValues: read.elements.filter { CoworkerDateField.roles.contains($0.role) }.map { ($0.id, $0.role) })
        items = Dictionary(uniqueKeysWithValues: read.elements.filter { $0.role == CoworkerItem.role }.map { ($0.id, $0.value ?? "") })
        self.pointer = pointer; self.windowFrame = frame
        (values, urls) = (read.values, read.urls)
        (sourcePage, sourceContent) = (read.browser.url, read.fingerprint)
    }

    func frame(for reply: CoworkerReply) -> CGRect? {
        if reply.action == .clickHere { return CGRect(x: pointer.x - 10, y: pointer.y - 10, width: 20, height: 20) }
        return targets[reply.target].flatMap { CoworkerAX.frame($0) }
    }

    func confirm(_ reply: CoworkerReply) { confirmed = reply.target }

    func follow(_ reply: CoworkerReply, moved: @escaping @MainActor (CGRect?) -> Void) async throws -> OrbitFollow.Result {
        guard let target = targets[reply.target] else { throw DesktopError.unavailableControl }
        // What stands in a password field is not read, only that keys were pressed in it.
        let isSecret = CoworkerAX.string(kAXSubroleAttribute, target) == kAXSecureTextFieldSubrole
        func value() -> String { isSecret ? "" : CoworkerAX.string(kAXValueAttribute, target) ?? "" }
        let app = AXUIElementCreateApplication(application.processIdentifier)
        func hasFocus() -> Bool { CoworkerAX.element(kAXFocusedUIElementAttribute, app).map { CFEqual($0, target) } == true }
        let text = value(), before = await signature(), began = ContinuousClock.now
        if reply.action == .fill, !text.isEmpty, text == reply.content { return .done }
        var state = OrbitFollow(action: reply.action), last = before, place = frame(for: reply)
        moved(place)
        // Only what goes to other apps arrives here, so nothing that is done to clemii itself counts.
        var inputs: [(isKey: Bool, code: UInt16, at: CGPoint)] = []
        let monitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseUp, .keyDown]) { event in
            inputs.append((event.type == .keyDown, event.type == .keyDown ? event.keyCode : 0, event.cgEvent?.location ?? .zero))
        }
        defer { if let monitor { NSEvent.removeMonitor(monitor) } }
        while began.duration(to: .now) < .seconds(120) {
            try await Task.sleep(for: .milliseconds(150))
            guard !application.isTerminated else { return .nothing }
            let isFront = NSWorkspace.shared.frontmostApplication?.processIdentifier == application.processIdentifier
            let seen = inputs; inputs = []
            guard isFront else { if place != nil { place = nil; moved(nil) }; continue }
            for input in seen {
                if input.isKey { state.key([36, 76].contains(input.code) ? .enter : input.code == 49 ? .space : .other, inTarget: hasFocus()) }
                else { state.click(inside: place?.insetBy(dx: -4, dy: -4).contains(input.at) == true) }
            }
            let window = CoworkerAX.element(kAXFocusedWindowAttribute, app)
            let isOther = window.map { !CFEqual($0, self.window) } ?? false
            let now = isOther ? nil : frame(for: reply)
            if now != place { place = now; moved(now) }
            guard state.hasActed else { continue }
            let page = isOther ? [] : await signature()
            if let result = state.result(changed: isOther || page != before, settled: isOther || page == last, value: value() == text || value().isEmpty ? .same : .new, isSecret: isSecret) { return result }
            last = page
        }
        return .nothing
    }

    func show(_ reply: CoworkerReply) async -> Bool {
        guard let target = targets[reply.target], AXUIElementPerformAction(target, "AXScrollToVisible" as CFString) == .success else { return false }
        var last: CGRect?
        for _ in 0..<12 {
            do { try await Task.sleep(for: .milliseconds(60)) } catch { return false }
            // In view and standing still: some pages scroll softly.
            let frame = CoworkerAX.frame(target)
            if let frame, frame == last, frame.intersects(windowFrame) { return true }
            last = frame
        }
        return false
    }

    func surroundings(of reply: CoworkerReply) -> String? {
        guard var node = targets[reply.target] else { return nil }
        let own = CoworkerAX.frame(node)
        for _ in 0..<6 {
            guard let parent = CoworkerAX.element(kAXParentAttribute, node) else { return nil }
            node = parent
            var stack = [node], words: [String] = [], column: [String] = [], row: [String] = [], count = 0
            while let item = stack.popLast(), count < 160 {
                count += 1
                if CoworkerAX.string(kAXRoleAttribute, item) == kAXStaticTextRole, let text = CoworkerAX.string(kAXValueAttribute, item), !text.isEmpty {
                    words.append(text)
                    if let own, let frame = CoworkerAX.frame(item) {
                        if frame.maxX > own.minX, frame.minX < own.maxX, frame.minY < own.maxY { column.append(text) }
                        if frame.maxY > own.minY, frame.minY < own.maxY { row.append(text) }
                    }
                }
                if let children = CoworkerAX.attribute(kAXChildrenAttribute, item) as? [AXUIElement] { stack.append(contentsOf: children.prefix(40).reversed()) }
            }
            let text = words.joined(separator: " "), prices = CoworkerCaution.prices(in: text)
            // More than two prices: that is no longer one card but the list of them. Then it is what
            // stands above the control or next to it.
            if prices.count > 2 {
                return [column, row].map { $0.joined(separator: " ") }.first { (1...2).contains(CoworkerCaution.prices(in: $0).count) }
            }
            if !prices.isEmpty { return text }
        }
        return nil
    }

    var availableActions: [CoworkerReply.Action] {
        var actions: [CoworkerReply.Action] = [.newTab, .clickHere]
        if Self.browsers.contains(application.bundleIdentifier?.lowercased() ?? "") {
            actions += [.navigate, .search]
            if CoworkerReply.bundledBrowserOperationsEnabled { actions.append(.openPage) }
        }
        if targets.contains(where: { id, target in
            guard let label = labels[id], !label.isEmpty else { return false }
            var names: CFArray?
            return AXUIElementCopyActionNames(target, &names) == .success && (names as? [String])?.contains(kAXPressAction) == true
        }) { actions.append(.press) }
        let fields = targets.keys.compactMap { id -> (Int, AXUIElement)? in
            guard let field = try? boundField(id) else { return nil }
            return (id, field)
        }
        if fields.contains(where: { id, field in isSearchField(field, id: id) }) {
            // On a searchable page, use its bound field. An unrelated web search
            // must not silently replace a site-specific request.
            actions.removeAll { $0 == .search }
            if CoworkerReply.bundledBrowserOperationsEnabled { actions.append(.searchPage) }
        }
        if fields.contains(where: { _, field in
            var settable = DarwinBoolean(false)
            return AXUIElementIsAttributeSettable(field, kAXValueAttribute as CFString, &settable) == .success && settable.boolValue
        }) || targets.values.contains(where: { CoworkerAX.string(kAXRoleAttribute, $0) .map { [kAXPopUpButtonRole, kAXSliderRole].contains($0) } == true }) || !dates.isEmpty { actions.append(.fill) }
        if fields.contains(where: { id, field in isSearchField(field, id: id) && !(values[id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) {
            actions.append(.submitSearch)
        }
        return actions
    }

    private func changed(_ place: String) -> CoworkerError {
        #if DEBUG
        let app = AXUIElementCreateApplication(application.processIdentifier), front = NSWorkspace.shared.frontmostApplication
        let window = CoworkerAX.element(kAXFocusedWindowAttribute, app)
        FileHandle.standardError.write(Data("CHANGED \(place) front=\(front?.bundleIdentifier ?? "-") sameWindow=\(window.map { CFEqual($0, self.window) } ?? false) sameFrame=\(CoworkerAX.frame(self.window) == windowFrame) url=\(CoworkerBrowserState.read(self.window).url?.absoluteString ?? "-")\n".utf8))
        #endif
        return .changedContext
    }

    private func validate() throws {
        guard AXIsProcessTrusted(), !application.isTerminated,
              let current = CoworkerAX.element(kAXFocusedWindowAttribute, AXUIElementCreateApplication(application.processIdentifier)),
              CFEqual(current, window), CoworkerAX.frame(window) == windowFrame else { throw changed("2") }
        let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier
        guard pid == application.processIdentifier || pid == ProcessInfo.processInfo.processIdentifier else {
            throw changed("3")
        }
        // The start page of an empty tab changes its own address while it is built. There is nothing on it to mix up.
        if let sourcePage, ["http", "https", "file"].contains(sourcePage.scheme?.lowercased() ?? ""), CoworkerBrowserState.read(window).url != sourcePage { throw changed("4") }
    }

    private func activate(_ app: NSRunningApplication) async throws {
        app.activate()
        for _ in 0..<40 {
            try Task.checkCancellation()
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        throw changed("5")
    }

    func perform(_ reply: CoworkerReply, request: String) async throws -> CoworkerActionResult {
        try await perform(reply, request: request, onVerification: {})
    }

    func perform(_ reply: CoworkerReply, request: String, onVerification: @escaping @MainActor () -> Void) async throws -> CoworkerActionResult {
        try validate()
        switch reply.action {
        case .openPage:
            guard Self.browsers.contains(application.bundleIdentifier?.lowercased() ?? "") else { throw DesktopError.browserUnavailable }
            // Authorize against the ORIGINAL observation, before any mutation. After
            // tab creation only the resolved URL crosses the boundary, never old IDs.
            let url = try resolveURL(reply, request: request)
            let tab = try await perform(.init(message: "", action: .newTab, content: "", target: 0, start: "", minutes: 0),
                                        request: request, onVerification: onVerification)
            guard tab.canContinue else { return tab }
            try Task.checkCancellation()
            let app = AXUIElementCreateApplication(application.processIdentifier)
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == application.processIdentifier,
                  let current = CoworkerAX.element(kAXFocusedWindowAttribute, app), CFEqual(current, window),
                  CoworkerAX.frame(current) == windowFrame else { throw changed("6") }
            let read = await CoworkerAX.offMain { CoworkerPageReader.address(of: current) }
            let fresh = try CoworkerDesktopControl(application: application, read: read, pointer: pointer)
            // The native-resolved URL is now the authorized input for navigation.
            return try await fresh.perform(.init(message: "", action: .navigate, content: url.absoluteString,
                target: 0, start: "", minutes: 0), request: url.absoluteString, onVerification: onVerification)

        case .newTab:
            let browser: NSRunningApplication
            if Self.browsers.contains(application.bundleIdentifier?.lowercased() ?? "") { browser = application }
            else {
                guard let url = NSWorkspace.shared.urlForApplication(toOpen: URL(string: "https://example.com")!),
                      let id = Bundle(url: url)?.bundleIdentifier,
                      Self.browsers.contains(id.lowercased()) else { throw DesktopError.browserUnavailable }
                browser = try await NSWorkspace.shared.openApplication(at: url, configuration: .init())
            }
            try await activate(browser)
            let app = AXUIElementCreateApplication(browser.processIdentifier)
            AXUIElementSetMessagingTimeout(app, 0.1)
            let beforeWindow = CoworkerAX.element(kAXFocusedWindowAttribute, app)
            let beforeTabs = beforeWindow.flatMap { CoworkerBrowserState.read($0).tabCount }
            try Task.checkCancellation()
            try Self.key(17, flags: .maskCommand, to: browser.processIdentifier)
            onVerification()
            return await Task { @MainActor in
                for _ in 0..<15 {
                    try? await Task.sleep(for: .milliseconds(100))
                    if let current = CoworkerAX.element(kAXFocusedWindowAttribute, app),
                       let beforeWindow, CFEqual(current, beforeWindow),
                       // A window with a single tab shows no bar, so it reports none.
                       CoworkerBrowserState.read(current).tabCount == (beforeTabs ?? 1) + 1 {
                        // The tab is there before its address field is. What is typed until then gets lost.
                        var still = 0
                        for _ in 0..<20 where still < 3 {
                            try? await Task.sleep(for: .milliseconds(100))
                            let field = CoworkerAX.element(kAXFocusedUIElementAttribute, app)
                            let isReady = field.map { [kAXTextFieldRole, kAXComboBoxRole].contains(CoworkerAX.string(kAXRoleAttribute, $0) ?? "") && !CoworkerBrowserState.insidePage($0, window: current) } ?? false
                            still = isReady ? still + 1 : 0
                        }
                        return CoworkerActionResult(message: "Opened a new tab in \(browser.localizedName ?? "your browser").", verification: .verified, applicationPID: browser.processIdentifier)
                    }
                }
                return CoworkerActionResult(message: "I used your browser's New Tab shortcut. Please check that the tab opened.", verification: .unverified)
            }.value

        case .navigate, .search:
            guard Self.browsers.contains(application.bundleIdentifier?.lowercased() ?? "") else { throw DesktopError.browserUnavailable }
            // A search never takes the place of the page the person has open.
            if reply.action == .search, let sourcePage, sourcePage.scheme?.hasPrefix("http") == true, !CoworkerLinkPolicy.isWebSearch(sourcePage) {
                let tab = try await perform(.init(message: "", action: .newTab, content: "", target: 0, start: "", minutes: 0), request: request)
                guard tab.canContinue else { return tab }
                try Task.checkCancellation()
                let app = AXUIElementCreateApplication(application.processIdentifier)
                guard NSWorkspace.shared.frontmostApplication?.processIdentifier == application.processIdentifier,
                      let current = CoworkerAX.element(kAXFocusedWindowAttribute, app), CFEqual(current, window) else { throw changed("6") }
                let read = await CoworkerAX.offMain { CoworkerPageReader.address(of: current) }
                return try await CoworkerDesktopControl(application: application, read: read, pointer: pointer).perform(reply, request: request, onVerification: onVerification)
            }
            let url: URL
            if reply.action == .search {
                var components = URLComponents(string: "https://www.google.com/search")!
                components.queryItems = [.init(name: "q", value: reply.content)]
                guard let searchURL = components.url else { throw CoworkerError.invalidLink }
                url = searchURL
            } else {
                url = try resolveURL(reply, request: request)
            }
            try await activate(application)
            try validate()
            try Task.checkCancellation()
            try Self.key(37, flags: .maskCommand, to: application.processIdentifier) // Native address bar.
            try await Task.sleep(for: .milliseconds(100))
            let app = AXUIElementCreateApplication(application.processIdentifier)
            guard let field = CoworkerAX.element(kAXFocusedUIElementAttribute, app),
                  CoworkerAX.element(kAXWindowAttribute, field).map({ CFEqual($0, window) }) == true,
                  !CoworkerBrowserState.insidePage(field, window: window),
                  [kAXTextFieldRole, kAXComboBoxRole].contains(CoworkerAX.string(kAXRoleAttribute, field) ?? "") else {
                throw DesktopError.unavailableControl
            }
            guard try await setField(field, text: url.absoluteString) else {
                return .init(message: "I couldn't verify the address field. Please check the browser.", verification: .unverified)
            }
            try validate()
            try Task.checkCancellation()
            guard Self.isFocused(field, in: app) else { throw changed("7") }
            try Self.key(36, flags: [], to: application.processIdentifier)
            onVerification()
            return await verifyPage {
                reply.action == .search
                    ? CoworkerLinkPolicy.arrivedAtWebSearch(query: reply.content, actual: $0)
                    : CoworkerLinkPolicy.arrived(at: url, actual: $0)
            }

        case .fill, .submitSearch, .searchPage:
            try await activate(application)
            try validate()
            if reply.action == .fill, let menu = boundMenu(reply.target) { return try await choose(reply.content, in: menu.element, name: menu.label) }
            if reply.action == .fill, let node = targets[reply.target], let role = dates[reply.target] {
                let name = labels[reply.target] ?? "the date"
                guard CoworkerDateField.group(node, role: role)?.label == name, CoworkerBrowserState.insidePage(node, window: window) else { throw DesktopError.unavailableControl }
                guard let set = try await CoworkerDateField.set(node, role: role, to: CoworkerDateField.coming(reply.content, role: role, field: name, said: request, now: Date()), type: { part, digits in
                    try await self.focusField(part)
                    for digit in digits { try Self.key(0, flags: [], to: self.application.processIdentifier, writing: digit) }
                    try await Task.sleep(for: .milliseconds(50))
                }) else { return .init(message: "I couldn\u{2019}t set \u{201C}\(name)\u{201D} to \(reply.content).", verification: .unverified) }
                return .init(message: "Set \u{201C}\(name)\u{201D} to \(set).", verification: .verified)
            }
            // "Fill" a box with "true" means to tick it. The press keeps all its own checks.
            if reply.action == .fill, let node = targets[reply.target], CoworkerAX.string(kAXRoleAttribute, node) == kAXCheckBoxRole {
                let name = labels[reply.target] ?? "the box"
                guard let isOn = CoworkerAX.isOn(node), let wanted = CoworkerForm.ticks(reply.content) else { throw DesktopError.notPressed(name, "can only be on or off") }
                if isOn == wanted { return .init(message: "\u{201C}\(name)\u{201D} is already \(wanted ? "on" : "off").", verification: .verified) }
                return try await perform(.init(message: reply.message, action: .press, content: "", target: reply.target, start: "", minutes: 0), request: request, onVerification: onVerification)
            }
            if reply.action == .fill, let node = targets[reply.target], CoworkerAX.string(kAXRoleAttribute, node) == kAXSliderRole {
                let name = labels[reply.target] ?? "the slider"
                guard let state = CoworkerSlider.state(node), let wanted = CoworkerSlider.wanted(reply.content, in: state) else { throw DesktopError.notPressed(name, "does not go to \(reply.content)") }
                guard let set = try await CoworkerSlider.set(node, to: wanted) else { return .init(message: "I couldn\u{2019}t move \u{201C}\(name)\u{201D} to \(reply.content).", verification: .unverified) }
                return .init(message: "Set \u{201C}\(name)\u{201D} to \(CoworkerSlider.text(set)).", verification: .verified)
            }
            var field = try boundField(reply.target)
            if reply.action == .fill {
                let isFilled: Bool
                do { isFilled = try await fillPageField(field, named: labels[reply.target] ?? "", text: reply.content) } catch let error where !(error is CancellationError) {
                    // Nothing was sent. Some boxes look like a field and only offer a list, and no page says so beforehand.
                    guard try await openList(of: field) else { throw error }
                    if let result = try await pick(reply.content, for: field, name: labels[reply.target] ?? "the field") { return result }
                    return .init(message: "\u{201C}\(labels[reply.target] ?? "The field")\u{201D} takes no text. Its list is open now: press the option that fits.", verification: .changed)
                }
                guard isFilled else {
                    // Some pages put another field in place of the one that was clicked. That one is found with the next look.
                    if CoworkerAX.string(kAXRoleAttribute, field) == nil { throw changed("14") }
                    // One line that shows something else now, such as a day that opens a calendar. Nothing was sent, so the next look
                    // goes on from what stands there. Longer texts stay as they are, for they may hold what a person wrote.
                    if CoworkerAX.string(kAXRoleAttribute, field) != kAXTextAreaRole, CoworkerBrowserState.insidePage(field, window: window), let now = try? CoworkerNativeTextAccess(field: field).text() {
                        return .init(message: "\u{201C}\(labels[reply.target] ?? "The field")\u{201D} did not take \u{201C}\(reply.content.prefix(60))\u{201D}. It reads \u{201C}\(now.prefix(60))\u{201D}. It is set another way, such as in what opened below it.", verification: .changed)
                    }
                    return .init(message: "The field change couldn't be verified. Please check it.", verification: .unverified)
                }
                return await chooseSuggestion(for: field, text: reply.content, name: labels[reply.target] ?? "the field")
            }
            let name = labels[reply.target] ?? ""
            guard isSearchField(field, id: reply.target), CoworkerBrowserState.insidePage(field, window: window) else { throw DesktopError.unavailableControl }
            let value: String
            if reply.action == .searchPage {
                guard try await fillPageField(field, named: name, text: reply.content) else {
                    return .init(message: "I couldn't verify the search text, so I haven't submitted it.", verification: .unverified)
                }
                try Task.checkCancellation()
                // Same observed field, fresh value. A page change or user edit must
                // stop the bundle before Return can submit a different destination.
                try validate()
                value = reply.content
                field = successor(of: field, named: name, holding: value)
            } else {
                guard let original = values[reply.target] else { throw DesktopError.unavailableControl }
                value = original
            }
            guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  CoworkerAX.string(kAXValueAttribute, field) == value else { throw changed("8") }
            if CoworkerSiteSearch.shows(value, at: sourcePage) { return CoworkerSiteSearch.open(value) }
            try await focusField(field)
            let app = AXUIElementCreateApplication(application.processIdentifier)
            guard Self.isFocused(field, in: app) else { throw changed("9") }
            try validate()
            try Task.checkCancellation()
            try Self.key(36, flags: [], to: application.processIdentifier)
            onVerification()
            return await verifyPage { CoworkerSiteSearch.arrived(from: self.sourcePage, query: value, at: $0) }

        case .press:
            guard let target = targets[reply.target], let label = labels[reply.target], !label.isEmpty else { throw DesktopError.unavailableControl }
            if let kind = items[reply.target] { return try await openItem(target, named: label, isSafe: kind != CoworkerItem.Kind.other.rawValue || confirmed == reply.target) }
            #if DEBUG
            // A second lock for test runs, apart from everything Orbit decides itself.
            if ProcessInfo.processInfo.environment["CLEMII_ALWAYS_NO"] != nil,
               label.range(of: #"\b(?:buy|book|order|pay|checkout|purchase|reserve|send|submit order|sign up|subscribe|delete|kaufen|buchen|bestell\w*|bezahl\w*|zahlungspflichtig|reservier\w*|senden|absenden|abonnier\w*|löschen|warenkorb|cart|basket)\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
                throw DesktopError.notPressed(label, "is locked during tests")
            }
            #endif
            // The question was asked before. This is the lock behind it.
            guard confirmed == reply.target || !CoworkerCaution.asks(label) else { throw DesktopError.notPressed(label, "needs your yes first") }
            guard CoworkerCaution.isStill(label, now: CoworkerAX.name(target)) else { throw DesktopError.notPressed(label, "is no longer there") }
            guard CoworkerAX.attribute(kAXEnabledAttribute, target) as? Bool != false else { throw DesktopError.notPressed(label, "is greyed out") }
            guard let frame = CoworkerAX.frame(target), frame.intersects(windowFrame) else { throw DesktopError.notPressed(label, "is not in the window") }
            try await activate(application)
            try validate()
            try Task.checkCancellation()
            // A menu left open holds up its whole app. It is opened only to choose from it.
            if let menu = boundMenu(reply.target) { return try await choose(reply.content.isEmpty ? request : reply.content, in: menu.element, name: menu.label) }
            // A search button and Return in its field have the same postcondition.
            // Bind the query before dispatch; never send a second event as a retry.
            let searchQuery = queryForSearchButton(target, label: label)
            if let searchQuery, CoworkerSiteSearch.shows(searchQuery, at: sourcePage) { return CoworkerSiteSearch.open(searchQuery) }
            var actions: CFArray?
            guard AXUIElementCopyActionNames(target, &actions) == .success,
                  (actions as? [String])?.contains(kAXPressAction) == true else { throw DesktopError.notPressed(label, "can't be pressed") }
            let before = await signature(), title = CoworkerAX.string(kAXTitleAttribute, window) ?? ""
            // Looking took a moment. The window, the control and the wish must still be the same.
            try Task.checkCancellation()
            try validate()
            guard CoworkerCaution.isStill(label, now: CoworkerAX.name(target)) else { throw DesktopError.notPressed(label, "is no longer there") }
            let wasOn = CoworkerAX.isOn(target)
            let isChoice = CoworkerAX.string(kAXRoleAttribute, target) == kAXRadioButtonRole
            if isChoice, wasOn == true { return .init(message: "\u{201C}\(label)\u{201D} is already chosen.", verification: .verified) }
            // Even an error may come after the press went through, so it is never sent twice.
            let isEntry = CoworkerAX.isListEntry(target)
            let sent = isEntry ? await take(target, named: label) : AXUIElementPerformAction(target, kAXPressAction as CFString) == .success
            onVerification()
            if isEntry, !sent { return .init(message: "\u{201C}\(label)\u{201D} is still in the list. It took no notice of me.", verification: .unverified) }
            if let url = urls[reply.target] { return await verifyPage { CoworkerLinkPolicy.arrived(at: url, actual: $0) } }
            if let searchQuery {
                return await verifyPage { CoworkerSiteSearch.arrived(from: self.sourcePage, query: searchQuery, at: $0) }
            }
            if let wasOn {
                var isDone = await turns(target, from: wasOn)
                // Some pages take no notice of a press from outside. Choosing one of several twice is still choosing it once,
                // and it can be read that the first press did nothing.
                if !isDone, isChoice, await pressSpace(on: target) { isDone = await turns(target, from: wasOn) }
                if isDone {
                    _ = await answered(to: before)
                    return .init(message: "Changed \u{201C}\(label)\u{201D}.", verification: .verified)
                }
            }
            // A control that is gone afterwards, such as a suggestion in a list, was taken.
            let answer = await answered(to: before)
            if answer || (sent && CoworkerAX.string(kAXRoleAttribute, target) == nil) { 
                let now = await signature()
                return .init(message: "I pressed \u{201C}\(label)\u{201D} and the page went on. Have a look.", verification: .changed,
                             seen: CoworkerWaiting.result(before: title, after: CoworkerAX.string(kAXTitleAttribute, window) ?? ""),
                             isOpening: CoworkerAX.attribute(kAXExpandedAttribute, target) as? Bool == true || CoworkerWaiting.hasDialog(now, since: before))
            }
            // Opening a menu changes nothing yet. On a slow page it is found with the next look, and a step without effect is not taken twice.
            if Self.opening.contains(CoworkerAX.string(kAXRoleAttribute, target) ?? "") {
                guard try await openList(of: target, wasPressed: true, since: before) else { throw DesktopError.notPressed(label, "did not open") }
                return .init(message: "Opened \u{201C}\(label)\u{201D}.", verification: .changed, isOpening: true)
            }
            return .init(message: sent ? "I pressed \u{201C}\(label)\u{201D}. Have a look." : "I tried to press \u{201C}\(label)\u{201D}, but can't tell whether it worked. Have a look.", verification: .unverified)

        case .clickHere:
            guard CoworkerDirectCommand.reply(to: request)?.action == .clickHere,
                  windowFrame.contains(pointer), let now = CGEvent(source: nil)?.location,
                  hypot(now.x - pointer.x, now.y - pointer.y) < 6 else { throw changed("10") }
            try await activate(application)
            try validate()
            try Task.checkCancellation()
            var element: AXUIElement?
            let app = AXUIElementCreateApplication(application.processIdentifier)
            if AXUIElementCopyElementAtPosition(app, Float(pointer.x), Float(pointer.y), &element) == .success, let element {
                let label = CoworkerAX.label(element)
                guard !CoworkerCaution.asks(label), CoworkerAX.string(kAXSubroleAttribute, element) != kAXSecureTextFieldSubrole else {
                    throw DesktopError.unavailableControl
                }
            }
            guard let source = CGEventSource(stateID: .privateState),
                  let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: pointer, mouseButton: .left),
                  let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: pointer, mouseButton: .left) else {
                throw DesktopError.unavailableControl
            }
            for event in [down, up] {
                event.setIntegerValueField(.eventSourceUserData, value: MailAssistantDestination.pasteEventMarker)
                event.post(tap: .cghidEventTap)
            }
            return .init(message: "I clicked where you pointed. Have a look.", verification: .unverified)
        default: throw DesktopError.unavailableControl
        }
    }

    private func openItem(_ item: AXUIElement, named name: String, isSafe: Bool) async throws -> CoworkerActionResult {
        guard isSafe else { throw DesktopError.notPressed(name, "needs your yes first") }
        try await activate(application)
        guard CoworkerAX.string(kAXValueAttribute, item) == name else { throw DesktopError.notPressed(name, "is no longer there") }
        let before = await signature()
        // Finder opens it and still reports an error. What counts is what is seen afterwards.
        AXUIElementPerformAction(item, CoworkerItem.open as CFString)
        // A folder shows its name as the title of the window, a document opens in front.
        for _ in 0..<40 {
            try await Task.sleep(for: .milliseconds(75))
            let title = CoworkerAX.element(kAXFocusedWindowAttribute, AXUIElementCreateApplication(application.processIdentifier)).flatMap { CoworkerAX.string(kAXTitleAttribute, $0) }
            if title == name || NSWorkspace.shared.frontmostApplication?.processIdentifier != application.processIdentifier { return .init(message: "Opened \u{201C}\(name)\u{201D}.", verification: .verified) }
        }
        if await answered(to: before) { return .init(message: "Opened \u{201C}\(name)\u{201D}. Have a look.", verification: .changed) }
        return .init(message: "I tried to open \u{201C}\(name)\u{201D}, but can\u{2019}t tell whether it worked. Have a look.", verification: .unverified)
    }

    private func resolveURL(_ reply: CoworkerReply, request: String) throws -> URL {
        let links = urls.map { CoworkerObservation.Element(id: $0.key, role: "AXLink", label: labels[$0.key] ?? "", url: $0.value.absoluteString) }
        let observation = CoworkerObservation(application: "", window: "", selectedText: "", visibleText: "", elements: links, editable: false, limitation: nil)
        return try CoworkerLinkPolicy.resolve(reply, request: request, observation: observation)
    }

    private func boundField(_ id: Int) throws -> AXUIElement {
        guard let field = targets[id], let label = labels[id], CoworkerAX.label(field) == label,
              CoworkerAX.string(kAXValueAttribute, field) == values[id],
              [kAXTextFieldRole, kAXComboBoxRole].contains(CoworkerAX.string(kAXRoleAttribute, field) ?? ""),
              CoworkerAX.string(kAXSubroleAttribute, field) != kAXSecureTextFieldSubrole,
              CoworkerBrowserState.insidePage(field, window: window),
              CoworkerAX.attribute(kAXEnabledAttribute, field) as? Bool != false else { throw DesktopError.unavailableControl }
        return field
    }

    private static let opening = [kAXComboBoxRole, kAXPopUpButtonRole, kAXMenuButtonRole]
    /// Three ways to open the same list, the gentlest first. Opening sends nothing, so here another try is allowed.
    private func openList(of field: AXUIElement, wasPressed: Bool = false, since before: Set<String>? = nil) async throws -> Bool {
        let role = CoworkerAX.string(kAXRoleAttribute, field) ?? "", label = CoworkerAX.label(field)
        func isOpen() -> Bool { CoworkerAX.attribute(kAXExpandedAttribute, field) as? Bool == true }
        guard Self.opening.contains(role) else { return false }
        try validate()
        // Some pages take no notice of a press from outside. The down arrow opens a list too, and changes no text.
        for way in 0..<4 {
            if way == 1 { if wasPressed { continue }; AXUIElementPerformAction(field, kAXPressAction as CFString) }
            if way == 2, role != kAXComboBoxRole { continue }
            if way == 3 {
                // Looked at once more, so that a list that opened slowly is not closed again.
                if let before, await signature().symmetricDifference(before).count > 1 { return true }
                try Task.checkCancellation()
                try validate()
                guard !CoworkerCaution.asks(label), CoworkerCaution.isStill(label, now: CoworkerAX.label(field)),
                      await CoworkerPointer.click(field, in: application, window: window) else { return false }
            }
            if way == 2 {
                AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                try await Task.sleep(for: .milliseconds(100))
                try validate()
                guard Self.isFocused(field, in: AXUIElementCreateApplication(application.processIdentifier)) else { return false }
                try Self.key(125, flags: [], to: application.processIdentifier)
            }
            for _ in 0..<(way == 0 ? 1 : 10) {
                if isOpen() { return true }
                try await Task.sleep(for: .milliseconds(100))
            }
        }
        guard let before else { return false }
        return await signature().symmetricDifference(before).count > 1
    }
    private func boundMenu(_ id: Int) -> (element: AXUIElement, label: String)? {
        guard let menu = targets[id], let label = labels[id], CoworkerAX.string(kAXRoleAttribute, menu) == kAXPopUpButtonRole,
              CoworkerCaution.isStill(label, now: CoworkerAX.label(menu)), CoworkerAX.attribute(kAXEnabledAttribute, menu) as? Bool != false else { return nil }
        return (menu, label)
    }

    /// The list of a box that takes no text is open and the keyboard stands in it. Nil when it has no entry that fits.
    private func pick(_ wanted: String, for field: AXUIElement, name: String) async throws -> CoworkerActionResult? {
        let app = AXUIElementCreateApplication(application.processIdentifier)
        var entries: [(node: AXUIElement, name: String)] = []
        for _ in 0..<8 where entries.isEmpty {
            var above = CoworkerAX.element(kAXFocusedUIElementAttribute, app)
            for _ in 0..<5 {
                guard let node = above, CoworkerAX.string(kAXRoleAttribute, node) != "AXWebArea" else { break }
                if [kAXListRole, kAXMenuRole].contains(CoworkerAX.string(kAXRoleAttribute, node) ?? "") {
                    entries = (CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] ?? []).prefix(60).map { ($0, CoworkerAX.name($0)) }
                    break
                }
                above = CoworkerAX.element(kAXParentAttribute, node)
            }
            if entries.isEmpty { try await Task.sleep(for: .milliseconds(100)) }
        }
        guard entries.count > 1, let index = await CoworkerForm.choose(wanted, among: entries.map(\.name)) else { return nil }
        let (entry, chosen) = entries[index]
        try Task.checkCancellation()
        guard !CoworkerCaution.asks(chosen), CoworkerCaution.isStill(chosen, now: CoworkerAX.name(entry)),
              await take(entry, named: chosen) else { return nil }
        // Once it was pressed there is no second try: it stands there now, or that is said.
        for _ in 0..<15 {
            try? await Task.sleep(for: .milliseconds(100))
            if CoworkerForm.stands(chosen, in: [CoworkerAX.string(kAXValueAttribute, field) ?? "", CoworkerAX.label(field)]) { return .init(message: "Set \u{201C}\(name)\u{201D} to \(chosen).", verification: .verified) }
        }
        return .init(message: "I chose \(chosen) for \u{201C}\(name)\u{201D}.", verification: .changed)
    }

    /// Opens a menu, takes the option that was meant and closes it again in any case.
    private func choose(_ wanted: String, in menu: AXUIElement, name: String) async throws -> CoworkerActionResult {
        // While a menu is open its app answers no press. So the press must not hold up the screen.
        let before = await signature()
        Task.detached { AXUIElementPerformAction(menu, kAXPressAction as CFString) }
        return try await Task { @MainActor in
            var items: [AXUIElement] = []
            @MainActor func look() async {
                for _ in 0..<30 where items.isEmpty {
                    try? await Task.sleep(for: .milliseconds(50))
                    items = openItems(of: menu)
                }
            }
            await look()
            if items.isEmpty {
                // Some of these buttons open a panel instead of a menu: on the page, or as a window of its own like a calendar. The next look finds it.
                @MainActor func hasPanel() async -> Bool { if openMenu != nil { return true }; return await signature().symmetricDifference(before).count > 1 }
                if await hasPanel() { return .init(message: "Opened \u{201C}\(name)\u{201D}.", verification: .changed, isOpening: true) }
                guard try await openList(of: menu, wasPressed: true, since: before) else { throw DesktopError.notPressed(name, "did not open") }
                await look()
                if items.isEmpty { return .init(message: "Opened \u{201C}\(name)\u{201D}.", verification: .changed, isOpening: true) }
            }
            let names = items.map { CoworkerAX.name($0) }
            guard let index = await CoworkerForm.choose(wanted, among: names), !CoworkerCaution.asks(names[index]) else {
                await close(menu)
                let offered = names.filter { !$0.isEmpty }.prefix(12).joined(separator: ", ")
                return .init(message: offered.isEmpty ? "I couldn\u{2019}t open \u{201C}\(name)\u{201D}." : "\u{201C}\(name)\u{201D} offers: \(offered).", verification: offered.isEmpty ? .unverified : .changed)
            }
            let item = items[index], chosen = names[index], folded = CoworkerInstantCommand.folded(chosen)
            Task.detached { AXUIElementPerformAction(item, kAXPressAction as CFString) }
            for _ in 0..<30 {
                try? await Task.sleep(for: .milliseconds(50))
                if CoworkerInstantCommand.folded(CoworkerAX.string(kAXValueAttribute, menu) ?? "") == folded {
                    // Some menus stay on the screen although the choice has been taken. It counts when it still stands there without them.
                    if openMenu != nil {
                        try? await Task.sleep(for: .milliseconds(200))
                        await close(menu)
                        guard CoworkerInstantCommand.folded(CoworkerAX.string(kAXValueAttribute, menu) ?? "") == folded else { continue }
                    }
                    return .init(message: "Set \u{201C}\(name)\u{201D} to \(chosen).", verification: .verified)
                }
            }
            await close(menu)
            return .init(message: "I chose \(chosen) for \u{201C}\(name)\u{201D}, but can\u{2019}t see it there.", verification: .unverified)
        }.value
    }
    private func openItems(of menu: AXUIElement) -> [AXUIElement] {
        let app = AXUIElementCreateApplication(application.processIdentifier)
        func children(_ node: AXUIElement) -> [AXUIElement] { CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] ?? [] }
        func isMenu(_ node: AXUIElement) -> Bool { CoworkerAX.string(kAXRoleAttribute, node) == kAXMenuRole }
        // An app hangs its open menu under the control. A web page's menu belongs to the app or to where the focus is.
        let focus = CoworkerAX.element(kAXFocusedUIElementAttribute, app)
        let open = children(menu).first(where: isMenu) ?? children(app).first(where: isMenu)
            ?? focus.flatMap { isMenu($0) ? $0 : CoworkerAX.element(kAXParentAttribute, $0).flatMap { isMenu($0) ? $0 : nil } }
        if let open { return children(open).filter { CoworkerAX.string(kAXRoleAttribute, $0) == kAXMenuItemRole } }
        // Safari names it nowhere. It is still a window, and whatever lies in there answers for itself.
        guard let frame = openMenu else { return [] }
        for y in stride(from: frame.minY + 8, to: frame.maxY, by: 9) {
            var hit: AXUIElement?
            AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(frame.midX), Float(y), &hit)
            if let hit, CoworkerAX.string(kAXRoleAttribute, hit) == kAXMenuItemRole, let menu = CoworkerAX.element(kAXParentAttribute, hit), isMenu(menu) {
                return children(menu).filter { CoworkerAX.string(kAXRoleAttribute, $0) == kAXMenuItemRole }
            }
        }
        return []
    }
    /// Where a menu of this app is open on the screen now.
    private var openMenu: CGRect? {
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return windows.first { ($0[kCGWindowLayer as String] as? Int) == Int(CGWindowLevelForKey(.popUpMenuWindow)) && ($0[kCGWindowOwnerPID as String] as? pid_t) == application.processIdentifier }
            .flatMap { $0[kCGWindowBounds as String] as? NSDictionary }.flatMap { CGRect(dictionaryRepresentation: $0) }
    }
    private func close(_ menu: AXUIElement) async {
        for _ in 0..<3 where openMenu != nil || !openItems(of: menu).isEmpty {
            try? Self.key(53, flags: [], to: application.processIdentifier)
            try? await Task.sleep(for: .milliseconds(150))
        }
    }

    private func isSearchField(_ field: AXUIElement, id: Int) -> Bool {
        let label = (labels[id] ?? "").lowercased()
        return CoworkerAX.string(kAXSubroleAttribute, field) == "AXSearchField" ||
            !Set(label.components(separatedBy: CharacterSet.letters.inverted)).isDisjoint(with: ["search", "suche", "suchen"])
    }

    /// While suggestions are open the Mac names the marked suggestion, and the field still has the keyboard.
    private static func isFocused(_ field: AXUIElement, in app: AXUIElement) -> Bool {
        CoworkerAX.element(kAXFocusedUIElementAttribute, app).map { CFEqual($0, field) } == true
            || (CoworkerAX.string(kAXRoleAttribute, field) == kAXComboBoxRole && CoworkerAX.attribute(kAXFocusedAttribute, field) as? Bool == true)
    }

    private func focusField(_ field: AXUIElement) async throws {
        try validate()
        try Task.checkCancellation()
        guard AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success else {
            throw DesktopError.unavailableControl
        }
        let app = AXUIElementCreateApplication(application.processIdentifier)
        for _ in 0..<20 {
            try Task.checkCancellation()
            try validate()
            if Self.isFocused(field, in: app) { return }
            try await Task.sleep(for: .milliseconds(25))
        }
        throw DesktopError.unavailableControl
    }

    private func queryForSearchButton(_ button: AXUIElement, label: String) -> String? {
        guard CoworkerSiteSearch.isSubmitButton(role: CoworkerAX.string(kAXRoleAttribute, button) ?? "", label: label),
              CoworkerBrowserState.insidePage(button, window: window) else { return nil }
        let queries = targets.keys.compactMap { id -> String? in
            guard let field = try? boundField(id), isSearchField(field, id: id),
                  let query = values[id], !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            return query
        }
        return queries.count == 1 ? queries.first : nil
    }

    /// Web inputs need ordinary text input events. A reported AXValue setter can
    /// succeed without updating a controlled HTML input. Use the shared, verified
    /// native paste transaction up front, never as a retry after an uncertain write.
    /// A page may put a new field in place of the old one the moment it gets the cursor. Until the text is sent
    /// nothing has happened, so getting ready is repeated until the page stands still. The text is sent only once.
    private func fillPageField(_ first: AXUIElement, named name: String, text: String) async throws -> Bool {
        var field = first
        for attempt in 0..<5 {
            field = successor(of: field, named: name)
            do { return try await fillOnce(field, text: text) || hasMoved(field, text: text) } catch let error where !(error is CancellationError) {
                // The user went somewhere else: that is not the page being slow.
                try validate()
                if hasMoved(field, text: text) { return true }
                // After the last try the page is read again. Some put a new field in place of the one that was clicked.
                if attempt < 4 { try await Task.sleep(for: .milliseconds(200)) }
            }
        }
        throw changed("13")
    }

    /// Many pages build their search field anew as soon as it is clicked. The new one counts only when the old one is gone
    /// and exactly one field on the page has its name.
    private func successor(of field: AXUIElement, named name: String, holding text: String? = nil) -> AXUIElement {
        guard CoworkerAX.string(kAXRoleAttribute, field) == nil || (text != nil && CoworkerAX.string(kAXValueAttribute, field) != text), !name.isEmpty else { return field }
        let wanted = CoworkerInstantCommand.folded(name)
        let same = fields([kAXComboBoxRole, kAXTextFieldRole]).filter { CoworkerInstantCommand.folded(CoworkerAX.name($0)) == wanted && (text == nil || CoworkerAX.string(kAXValueAttribute, $0) == text) }
        return same.count == 1 ? same[0] : field
    }

    /// The page put another field in place of this one while it was typed into, and the text stands there. Typing again would double it.
    private func hasMoved(_ field: AXUIElement, text: String) -> Bool {
        guard let now = CoworkerAX.element(kAXFocusedUIElementAttribute, AXUIElementCreateApplication(application.processIdentifier)), !CFEqual(now, field) else { return false }
        return [kAXTextFieldRole, kAXComboBoxRole].contains(CoworkerAX.string(kAXRoleAttribute, now) ?? "") && CoworkerAX.string(kAXValueAttribute, now) == text
            && CoworkerAX.string(kAXSubroleAttribute, now) != kAXSecureTextFieldSubrole && CoworkerBrowserState.insidePage(now, window: window)
    }

    /// Throws only before anything was sent.
    private func fillOnce(_ field: AXUIElement, text: String) async throws -> Bool {
        let access = CoworkerNativeTextAccess(field: field)
        let original = try access.text()
        let selection = NSRange(location: 0, length: original.utf16.count)
        try await focusField(field)
        guard try access.text() == original else { throw changed("11") }
        try access.select(selection)
        let expected = try CoworkerTextSnapshot(text: original, selection: selection)
        for _ in 0..<20 {
            try Task.checkCancellation()
            if (try? access.snapshot()) == expected { break }
            try await Task.sleep(for: .milliseconds(25))
        }
        let app = AXUIElementCreateApplication(application.processIdentifier)
        let proposal = AssistantProposal(decision: .draft, message: "", blocks: [.init(kind: .paragraph, text: text)])
        let result = try await CoworkerPaste().perform(proposal, application: application, access: access,
            original: original, range: selection) {
                try self.validate()
                guard Self.isFocused(field, in: app) else {
                    throw changed("12")
                }
            }
        return result == .verified
    }

    private func setField(_ field: AXUIElement, text: String) async throws -> Bool {
        var settable = DarwinBoolean(false)
        guard AXUIElementIsAttributeSettable(field, kAXValueAttribute as CFString, &settable) == .success,
              settable.boolValue else { throw DesktopError.unavailableControl }
        try validate()
        try Task.checkCancellation()
        let result = AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, text as CFString)
        guard result == .success else { return false }
        // WebKit applies AX setters across a process boundary. A successful dispatch
        // is not synchronous read-back. Observe once-dispatched work; never retype it.
        return await Task { @MainActor in
            for _ in 0..<20 {
                if CoworkerAX.string(kAXValueAttribute, field) == text { return true }
                try? await Task.sleep(for: .milliseconds(50))
            }
            return false
        }.value
    }

    private var expected: String?

    /// What can be read and pressed right now, so that an answer of the page can be noticed.
    private func signature() async -> Set<String> { let window = window; return await CoworkerAX.offMain { Self.signature(of: window) } }
    private nonisolated static func signature(of window: AXUIElement) -> Set<String> {
        let state = CoworkerBrowserState.read(window)
        var stack = [state.page ?? window], visited = Set<CFHashCode>(), found: Set<String> = ["url|" + (state.url?.absoluteString ?? "")]
        let deadline = ContinuousClock.now.advanced(by: .milliseconds(250))
        while let node = stack.popLast(), visited.count < 700, ContinuousClock.now < deadline {
            guard visited.insert(CFHash(node)).inserted else { continue }
            guard let part = CoworkerAX.node(node) else { continue }
            if CoworkerWaiting.isDialog(role: part.role, subrole: part.subrole) { found.insert("dialog|" + part.label.prefix(80)) }
            let value = part.value.isEmpty ? CoworkerAX.isOn(node).map(String.init) ?? "" : part.value
            if !part.label.isEmpty || !value.isEmpty { found.insert([part.role, String(part.label.prefix(80)), String(value.prefix(80))].joined(separator: "|")) }
            stack.append(contentsOf: part.children.prefix(350).reversed())
        }
        return found
    }

    private func turns(_ target: AXUIElement, from old: Bool) async -> Bool {
        for _ in 0..<12 {
            if let now = CoworkerAX.isOn(target), now != old { return true }
            try? await Task.sleep(for: .milliseconds(100))
        }
        return false
    }

    /// The way of someone without a mouse: go to the control, then the space bar. Only while the keyboard is on that control.
    private func pressSpace(on target: AXUIElement) async -> Bool {
        let app = AXUIElementCreateApplication(application.processIdentifier)
        guard AXUIElementSetAttributeValue(target, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success,
              let source = CGEventSource(stateID: .privateState) else { return false }
        try? await Task.sleep(for: .milliseconds(100))
        guard !Task.isCancelled, (try? validate()) != nil,
              CoworkerAX.element(kAXFocusedUIElementAttribute, app).map({ CFEqual($0, target) }) == true else { return false }
        for isDown in [true, false] {
            guard let event = CGEvent(keyboardEventSource: source, virtualKey: 49, keyDown: isDown) else { return false }
            event.setIntegerValueField(.eventSourceUserData, value: MailAssistantDestination.pasteEventMarker)
            event.post(tap: .cghidEventTap)
        }
        return true
    }

    /// True once the page did something about the press. It then waits until the page is quiet, so the
    /// next look does not meet a half-loaded one. That is no proof that the right thing happened.
    func expect(_ next: CoworkerReply.Next?) { expected = next?.label }
    private func answered(to before: Set<String>) async -> Bool {
        await Task { @MainActor in
            let started = ContinuousClock.now
            var last = before, changed = false, quiet = 0, isLoading = false
            while started.duration(to: .now) < (changed || isLoading ? .seconds(12) : .seconds(3)) {
                try? await Task.sleep(for: .milliseconds(150))
                // A reply or a panel comes in a window of its own.
                if let front = CoworkerAX.element(kAXFocusedWindowAttribute, AXUIElementCreateApplication(application.processIdentifier)), !CFEqual(front, window) {
                    try? await Task.sleep(for: .milliseconds(500))
                    return true
                }
                let now = await signature()
                changed = changed || now.symmetricDifference(before).count > 1
                // A banner that turns by itself is not the page still loading.
                let isStill = now.symmetricDifference(last).count <= 2
                isLoading = isStill ? await isBusy() : isLoading
                quiet = isStill && !isLoading ? quiet + 1 : 0
                last = now
                // Still for about a third of a second and nothing loading: that is what crawlers wait for too.
                if changed, quiet >= 2 { return true }
                if let expected, !isLoading, CoworkerWaiting.hasAppeared(expected, in: now, since: before) { return true }
            }
            return changed
        }.value
    }
    /// Still loading: the browser says so, or a sign for it stands on the page.
    private func isBusy() async -> Bool { let window = window; return await CoworkerAX.offMain { CoworkerBrowserState.read(window).loaded == false || Self.isBusy(window) } }
    private nonisolated static func isBusy(_ window: AXUIElement) -> Bool {
        guard let page = CoworkerBrowserState.read(window).page else { return false }
        var stack = [page], count = 0
        while let node = stack.popLast(), count < 500 {
            count += 1
            if CoworkerAX.attribute("AXElementBusy", node) as? Bool == true { return true }
            if CoworkerLoading.isSign(role: CoworkerAX.string(kAXRoleAttribute, node) ?? "", label: CoworkerAX.label(node),
                                      hasValue: CoworkerAX.attribute(kAXValueAttribute, node) != nil) { return true }
            if let children = CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] { stack.append(contentsOf: children.prefix(200).reversed()) }
        }
        return false
    }

    /// Takes an entry of an open list. Some lists take no notice of a press from outside. What they all have to follow is the
    /// keyboard: the arrow down to the entry, then Return. Return is sent only while the keyboard stands on exactly this entry.
    private func take(_ entry: AXUIElement, named name: String) async -> Bool {
        let app = AXUIElementCreateApplication(application.processIdentifier)
        func focused() -> AXUIElement? { CoworkerAX.element(kAXFocusedUIElementAttribute, app) }
        // Some lists draw themselves anew with every key. The entry is the one with this name that stands there now.
        func standing() -> AXUIElement? {
            func isIt(_ node: AXUIElement) -> Bool { CoworkerAX.string(kAXRoleAttribute, node) != nil && !CoworkerAX.isCut(CoworkerAX.frame(node)) && CoworkerAX.name(node) == name }
            if isIt(entry) { return entry }
            return focused().flatMap { focus in isIt(focus) ? focus : Self.entries(near: focus).first { $0.label == name }?.element }
        }
        func isGone(within tries: Int) async -> Bool {
            for _ in 0..<tries { if standing() == nil { return true }; try? await Task.sleep(for: .milliseconds(100)) }
            return standing() == nil
        }
        let isEntry = CoworkerAX.isListEntry(entry)
        let sent = AXUIElementPerformAction(entry, kAXPressAction as CFString) == .success
        if await isGone(within: 6) { return true }
        // Lists that stay open after a choice are not for the keyboard: a second time could take it back.
        guard isEntry else { return sent }
        for _ in 0..<12 {
            guard !Task.isCancelled, (try? validate()) != nil, standing() != nil, (try? Self.key(125, flags: [], to: application.processIdentifier)) != nil else { return false }
            try? await Task.sleep(for: .milliseconds(80))
            guard let now = focused(), let wanted = standing(), CFEqual(now, wanted) else { continue }
            guard !Task.isCancelled, (try? validate()) != nil, (try? Self.key(36, flags: [], to: application.processIdentifier)) != nil else { return false }
            return await isGone(within: 15)
        }
        return false
    }

    /// The suggestions of a list that is open below a field.
    private func suggestions(near field: AXUIElement) -> [(label: String, element: AXUIElement)] {
        guard let page = CoworkerBrowserState.read(window).page else { return [] }
        // The list belongs to its field, so it is looked for there first. On a long page that is also faster.
        let near = Self.entries(near: field)
        return near.isEmpty ? Self.entries(in: page, limit: 1_500) : near
    }
    private static func entries(near field: AXUIElement) -> [(label: String, element: AXUIElement)] {
        var above = CoworkerAX.element(kAXParentAttribute, field)
        for _ in 0..<6 {
            guard let now = above, CoworkerAX.string(kAXRoleAttribute, now) != "AXWebArea" else { break }
            let found = entries(in: now, limit: 200)
            if !found.isEmpty { return found }
            above = CoworkerAX.element(kAXParentAttribute, now)
        }
        return []
    }
    /// The fields with a list that stand on the page now. The one that was typed into may have been replaced.
    private func fields(_ roles: Set<String> = [kAXComboBoxRole]) -> [AXUIElement] {
        guard let page = CoworkerBrowserState.read(window).page else { return [] }
        var stack = [page], found: [AXUIElement] = [], count = 0
        while let node = stack.popLast(), count < 1_500, found.count < 20 {
            count += 1
            if let role = CoworkerAX.string(kAXRoleAttribute, node), roles.contains(role) { found.append(node); continue }
            if let children = CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] { stack.append(contentsOf: children.prefix(350).reversed()) }
        }
        return found
    }
    private static func entries(in root: AXUIElement, limit: Int) -> [(label: String, element: AXUIElement)] {
        var stack = [(root, false)], found: [(String, AXUIElement)] = [], count = 0
        while let (node, inList) = stack.popLast(), count < limit, found.count < 20 {
            count += 1
            let role = CoworkerAX.string(kAXRoleAttribute, node) ?? ""
            if inList, CoworkerAX.isOption(node, role: role) { found.append((CoworkerAX.name(node), node)); continue }
            if let children = CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] { stack.append(contentsOf: children.prefix(350).reversed().map { ($0, inList || role == kAXListRole) }) }
        }
        return found
    }

    /// A field with suggestions counts as filled once one of them is taken, like a station or an address.
    private func chooseSuggestion(for field: AXUIElement, text: String, name: String) async -> CoworkerActionResult {
        let app = AXUIElementCreateApplication(application.processIdentifier)
        // Some pages put another field in place of the one that was typed into. The keyboard is in it then.
        func current() -> AXUIElement {
            guard CoworkerAX.string(kAXRoleAttribute, field) == nil || CoworkerAX.attribute(kAXExpandedAttribute, field) as? Bool != true,
                  let now = CoworkerAX.element(kAXFocusedUIElementAttribute, app), CoworkerAX.string(kAXRoleAttribute, now) == kAXComboBoxRole,
                  CoworkerAX.string(kAXValueAttribute, now) == text else { return field }
            return now
        }
        func isOpen() -> Bool { CoworkerAX.attribute(kAXExpandedAttribute, current()) as? Bool == true }
        let plain = CoworkerActionResult(message: "Filled \u{201C}\(name)\u{201D} with \(text).", verification: .verified)
        return await Task { @MainActor in
            // A field made for a list gets more time: the browser reports the open list a moment after the text.
            let tries = CoworkerAX.string(kAXRoleAttribute, field) == kAXTextFieldRole ? 5 : 15
            for _ in 0..<tries where !isOpen() { try? await Task.sleep(for: .milliseconds(100)) }
            guard isOpen() else { return plain }
            let wanted = CoworkerInstantCommand.folded(text)
            var fitting: [(label: String, element: AXUIElement)] = [], exact: (label: String, element: AXUIElement)?
            // The list fills while it is open. Only one that stays the same for a moment is all there.
            var last: [String] = [], quiet = 0
            for _ in 0..<25 {
                fitting = suggestions(near: current()).filter { CoworkerInstantCommand.folded($0.label).hasPrefix(wanted) }
                quiet = !fitting.isEmpty && fitting.map(\.label) == last ? quiet + 1 : 0
                last = fitting.map(\.label)
                if quiet >= 2 { break }
                try? await Task.sleep(for: .milliseconds(100))
            }
            exact = CoworkerSuggestion.pick(text, from: last).map { fitting[$0] }
            let before = await signature()
            guard let exact, (try? validate()) != nil, !Task.isCancelled, !CoworkerCaution.asks(exact.label), await take(exact.element, named: exact.label) else {
                return fitting.isEmpty ? plain : .init(message: "Typed \(text) into \u{201C}\(name)\u{201D}. Its suggestions are open: press the right one next.", verification: .changed)
            }
            for _ in 0..<15 where isOpen() { try? await Task.sleep(for: .milliseconds(100)) }
            // Taking an entry can open another page. The next look must not meet it half loaded.
            _ = await answered(to: before)
            let chosen = exact.label.trimmingCharacters(in: CharacterSet(charactersIn: ". "))
            var holds = false
            for _ in 0..<8 where !holds {
                holds = !isOpen() && ([field] + fields()).contains { CoworkerInstantCommand.folded(CoworkerAX.string(kAXValueAttribute, $0) ?? "").hasPrefix(wanted) }
                if !holds { try? await Task.sleep(for: .milliseconds(100)) }
            }
            return .init(message: holds ? "Chose \(chosen) for \u{201C}\(name)\u{201D}." : "I chose \(chosen) for \u{201C}\(name)\u{201D}, but can't see it there.", verification: holds ? .verified : .unverified)
        }.value
    }

    /// Verification outlives cancellation after dispatch. The caller cannot start another
    /// mutation until it settles, and cancellation never causes a second key/click.
    private func verifyPage(_ predicate: @escaping @MainActor (URL) -> Bool) async -> CoworkerActionResult {
        await Task { @MainActor in
            let started = ContinuousClock.now
            let deadline = started.advanced(by: .seconds(12))
            var readiness = CoworkerPageReadiness(previous: sourceContent)
            var reason = "deadline"
            var lastState: CoworkerBrowserState?
            var lastContent: [String] = []
            var resting: (url: URL?, title: String, since: ContinuousClock.Instant)?
            while ContinuousClock.now < deadline {
                try? await Task.sleep(for: .milliseconds(100))
                let app = AXUIElementCreateApplication(application.processIdentifier)
                guard let current = CoworkerAX.element(kAXFocusedWindowAttribute, app), CFEqual(current, window),
                      NSWorkspace.shared.frontmostApplication?.processIdentifier == application.processIdentifier else {
                    reason = "focused_window_changed"; break
                }
                let bound = window
                let state = await CoworkerAX.offMain { CoworkerBrowserState.read(bound) }
                lastState = state
                let matches = state.url.map(predicate) ?? false
                // Many pages rewrite the address they were opened with. Loaded, still and somewhere new is open. Loaded, still and
                // unchanged for much longer means that nothing came of it. Neither gets better by waiting to the end.
                let title = CoworkerAX.string(kAXTitleAttribute, window) ?? ""
                if matches || !state.documentReady || state.loaded == false { resting = nil }
                else if resting?.url != state.url || resting?.title != title { resting = (state.url, title, .now) }
                else if let since = resting?.since, since.duration(to: .now) > (state.url != sourcePage ? .seconds(2) : .seconds(6)) {
                    if await isBusy() { resting = nil } else { break }
                }
                // Search suggestions and updated page titles are not new results.
                lastContent = matches && state.documentReady ? await CoworkerAX.offMain { state.contentFingerprint() } : []
                if readiness.observe(documentReady: state.documentReady, urlMatches: matches,
                                     content: lastContent, elapsed: started.duration(to: .now),
                                     requiresContentChange: state.url != sourcePage) {
                    // The address is right before the results are there. A sign that never goes away does not hold the step up.
                    let isLate = started.duration(to: .now) > .seconds(8), isLoading = isLate ? false : await isBusy()
                    if !isLoading {
                        return .init(message: "The requested page is open in this tab.", verification: .verified,
                                     seen: title.isEmpty ? "The page is open." : "\u{201C}\(title.prefix(80))\u{201D} is open.")
                    }
                }
            }
            if let url = lastState?.url, url != sourcePage, lastState?.documentReady == true, reason == "deadline" {
                let title = CoworkerAX.string(kAXTitleAttribute, window) ?? ""
                return .init(message: title.isEmpty ? "A new page is open. Have a look." : "\u{201C}\(title.prefix(80))\u{201D} is open. Have a look.", verification: .changed)
            }
            var result = CoworkerActionResult(message: "The browser action was sent, but I couldn't verify the destination. Please check the page.", verification: .unverified)
            #if DEBUG
            result.diagnostics = ["reason": reason, "observed_url": lastState?.url?.absoluteString ?? "missing",
                "document_ready": String(lastState?.documentReady ?? false),
                "document_loaded": lastState?.loaded.map(String.init) ?? "unknown",
                "url_matches": String(lastState?.url.map(predicate) ?? false),
                "content_changed": String(lastContent != sourceContent),
                "content_items": String(lastContent.count)]
            #endif
            return result
        }.value
    }

    private static func key(_ code: CGKeyCode, flags: CGEventFlags, to pid: pid_t, writing character: Character? = nil) throws {
        guard let source = CGEventSource(stateID: .privateState),
              let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false) else { throw DesktopError.unavailableControl }
        for event in [down, up] {
            event.flags = event.type == .keyDown ? flags : []
            // The character itself, so it is right on every keyboard layout.
            if let character { let units = Array(String(character).utf16); event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units) }
            event.setIntegerValueField(.eventSourceUserData, value: MailAssistantDestination.pasteEventMarker)
            event.postToPid(pid)
        }
    }
}

enum CoworkerSiteSearch {
    private static let words: Set<String> = ["search", "suche", "suchen"]
    static func isField(_ element: CoworkerObservation.Element) -> Bool {
        [kAXTextFieldRole, kAXComboBoxRole, "AXSearchField"].contains(element.role)
            && (element.subrole == "AXSearchField" || !Set(element.label.lowercased().components(separatedBy: CharacterSet.letters.inverted)).isDisjoint(with: words))
    }
    /// The results of exactly this search are open already. Sending it again changes nothing that could be waited for.
    static func shows(_ query: String, at url: URL?) -> Bool {
        guard let url, var form = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        form.percentEncodedQuery = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return !wanted.isEmpty && (form.queryItems ?? []).contains { $0.value?.caseInsensitiveCompare(wanted) == .orderedSame }
    }
    static func open(_ query: String) -> CoworkerActionResult { .init(message: "The results for \u{201C}\(query)\u{201D} are open.", verification: .verified) }

    static func isSubmitButton(role: String, label: String) -> Bool {
        role == kAXButtonRole && ["search", "suche", "suchen"].contains(label.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())
    }

    /// A site-owned search must remain on the bound origin and expose the submitted
    /// query in a changed destination. Form decoding preserves literal %2B values.
    static func arrived(from source: URL?, query: String, at actual: URL) -> Bool {
        guard let source, let before = URLComponents(url: source, resolvingAgainstBaseURL: false),
              let after = URLComponents(url: actual, resolvingAgainstBaseURL: false),
              ["http", "https"].contains(after.scheme?.lowercased() ?? ""),
              after.scheme == before.scheme, after.host?.lowercased() == before.host?.lowercased(),
              after.port == before.port, after.user == nil, after.password == nil,
              before.path != after.path || before.percentEncodedQuery != after.percentEncodedQuery else { return false }
        var form = URLComponents()
        form.percentEncodedQuery = after.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        let items = form.queryItems ?? []
        return items.contains { item in
            item.value == query && items.filter { $0.name == item.name }.count == 1
        }
    }
}

/// All of these are raised before anything is sent, so another way may be tried.
enum DesktopError: LocalizedError {
    case unavailableControl, browserUnavailable, notPressed(String, String)
    var errorDescription: String? {
        switch self {
        case .unavailableControl: "I couldn't get hold of that part of the page. Tell me in other words what you'd like to change."
        case .notPressed(let label, let reason): "I didn\u{2019}t press \u{201C}\(label)\u{201D}: it \(reason)."
        case .browserUnavailable: "I couldn't find a supported browser. Open Safari or Chrome and ask me again."
        }
    }
}

/// Which suggestion of an open list is the one that was typed.
enum CoworkerSuggestion {
    /// "BREMEN. Press right for favourites" is "BREMEN". Several that only begin alike are not decided here.
    static func pick(_ text: String, from labels: [String]) -> Int? {
        let wanted = CoworkerInstantCommand.folded(text)
        let names = labels.map { CoworkerInstantCommand.folded($0.components(separatedBy: ". ")[0]) }
        if let same = names.firstIndex(of: wanted) { return same }
        return labels.count == 1 ? 0 : nil
    }
}

/// What a page shows while its content is still on the way.
enum CoworkerLoading {
    /// Without spaces and accents, as names are compared everywhere.
    private static let words: Set<String> = ["loading", "loadingresults", "fetchingresults", "pleasewait", "wirdgeladen", "ladt", "laden", "bittewarten"]

    /// A bar with a value measures something, such as storage. One without only turns.
    static func isSign(role: String, label: String, hasValue: Bool) -> Bool {
        if role == kAXBusyIndicatorRole { return true }
        if role == kAXProgressIndicatorRole { return !hasValue }
        guard [kAXGroupRole, kAXStaticTextRole, kAXImageRole].contains(role), label.count < 30 else { return false }
        return words.contains(CoworkerInstantCommand.folded(label))
    }
}
