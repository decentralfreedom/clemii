import AppKit
import ApplicationServices

/// The commands an app shows in its own menu bar. Who says one the way it stands there gets exactly that one,
/// in every app and every language, without a model. Menu titles never leave this file.
nonisolated enum OrbitMenu {
    struct Command: Equatable, Sendable {
        let title: String, path: [Int]
        var isEnabled = true
        /// These change or lose something for good.
        var asks: Bool {
            CoworkerCaution.asks(title) || title.range(of: #"(?i)^(?:clear|empty|reset|revert|discard|log out|shut down|restart|leeren|zurücksetzen|verwerfen|ausschalten|neustart)\b|\b(?:leeren|zurücksetzen|verwerfen)\b"#, options: .regularExpression) != nil
        }
    }

    /// What was visited, saved or opened is private and no command.
    private static let lists: Set<String> = Set(["History", "Verlauf", "Bookmarks", "Lesezeichen", "Window", "Fenster", "Services", "Dienste", "Open Recent", "Benutzte Dokumente", "Recently Closed", "Zuletzt geschlossen"].map(CoworkerInstantCommand.folded))

    /// The whole request has to be the name. "Print" is a command, "print the second page for Anna" is a task.
    static func name(in request: String) -> String? {
        let text = request.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"(?i)^(?:please |bitte |can you |could you )?(?:(?:choose|select|wähle|nimm) (?!all\b|alle)(?:the menu |das menü )?)?|[,]? (?:please|bitte)[.!]?$|[.!?…]+$"#, with: "", options: .regularExpression)
        guard text.split(separator: " ").count <= 7 else { return nil }
        let name = CoworkerInstantCommand.folded(text)
        return name.count > 2 ? name : nil
    }
    /// Two different commands with one name are no answer.
    static func match(_ name: String, in commands: [Command]) -> Command? {
        let found = commands.filter { CoworkerInstantCommand.folded($0.title) == name }
        let usable = found.filter(\.isEnabled)
        return usable.count == 1 ? usable[0] : usable.isEmpty ? found.first : nil
    }

    static func command(for request: String, in application: NSRunningApplication?) async -> Command? {
        guard let name = name(in: request), let application, !CoworkerPrivacy.isPrivate(application.bundleIdentifier) else { return nil }
        let pid = application.processIdentifier
        return await CoworkerAX.offMain { match(name, in: commands(of: pid)) }
    }

    private static func children(_ node: AXUIElement) -> [AXUIElement] { CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] ?? [] }
    private static func bar(of pid: pid_t) -> AXUIElement? {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.1)
        return CoworkerAX.element(kAXMenuBarAttribute, app)
    }
    private static func commands(of pid: pid_t) -> [Command] {
        guard let bar = bar(of: pid) else { return [] }
        let deadline = ContinuousClock.now.advanced(by: .milliseconds(500))
        var found: [Command] = []
        func read(_ node: AXUIElement, _ path: [Int]) {
            for (index, item) in children(node).enumerated() where ContinuousClock.now < deadline && found.count < 700 {
                // The first menu belongs to the Mac.
                if path.isEmpty, index == 0 { continue }
                let title = CoworkerAX.string(kAXTitleAttribute, item) ?? ""
                if CoworkerAX.string(kAXRoleAttribute, item) == kAXMenuRole { read(item, path + [index]); continue }
                guard !title.isEmpty, !lists.contains(CoworkerInstantCommand.folded(title)), path.count < 6 else { continue }
                if children(item).isEmpty { found.append(.init(title: title, path: path + [index], isEnabled: CoworkerAX.attribute(kAXEnabledAttribute, item) as? Bool != false)) }
                else { read(item, path + [index]) }
            }
        }
        read(bar, [])
        return found
    }

    /// True once something came of it. Not every command can be seen to work.
    @MainActor static func choose(_ command: Command, in application: NSRunningApplication) async throws -> Bool {
        let pid = application.processIdentifier, app = AXUIElementCreateApplication(pid)
        application.activate()
        func state() -> [String] {
            let window = CoworkerAX.element(kAXFocusedWindowAttribute, app)
            return [String((CoworkerAX.attribute(kAXWindowsAttribute, app) as? [AXUIElement])?.count ?? 0), window.flatMap { CoworkerAX.string(kAXTitleAttribute, $0) } ?? "",
                    window.map { String(CFHash($0)) } ?? "", window.map { String((CoworkerAX.attribute("AXSheets", $0) as? [AXUIElement])?.count ?? 0) } ?? "", String(NSPasteboard.general.changeCount)]
        }
        for _ in 0..<20 where NSWorkspace.shared.frontmostApplication?.processIdentifier != pid { try await Task.sleep(for: .milliseconds(25)) }
        let before = state()
        // The same place has to carry the same name still, and it has to be possible now.
        var node = bar(of: pid)
        for index in command.path { node = node.map(children).flatMap { $0.indices.contains(index) ? $0[index] : nil } }
        guard let node, CoworkerAX.string(kAXTitleAttribute, node) == command.title else { throw DesktopError.unavailableControl }
        guard CoworkerAX.attribute(kAXEnabledAttribute, node) as? Bool != false else { throw OrbitMove.Failure.notHere("\u{201C}\(command.title)\u{201D} is not possible here right now.") }
        try Task.checkCancellation()
        let result = AXUIElementPerformAction(node, kAXPressAction as CFString)
        // A command that opens a window may answer late.
        guard result == .success || result == .cannotComplete else { throw DesktopError.unavailableControl }
        for _ in 0..<20 {
            try await Task.sleep(for: .milliseconds(50))
            if state() != before || CoworkerAX.string(kAXTitleAttribute, node) != command.title { return true }
        }
        return false
    }
}
