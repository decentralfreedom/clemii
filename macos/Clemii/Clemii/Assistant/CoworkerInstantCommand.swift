import AppKit
import ApplicationServices

/// The first step of the ladder: what is meant exactly as it is said needs no model. Only a whole
/// sentence that names exactly one thing counts; everything else goes on to the model.
enum CoworkerInstantCommand {
    struct App: Sendable, Equatable { let name: String, bundleIdentifier: String, url: URL }

    /// "Open Notes", "Öffne bitte die Systemeinstellungen", "Kannst du Safari aufmachen?"
    nonisolated static func opening(_ request: String) -> String? {
        first(in: request, of: [
            #"(?:open|launch|start)(?: up)? (?:the )?(.+?)(?: app)?(?: for me)?"#,
            #"(?:öffne|starte|oeffne)(?: mir)?(?: bitte)?(?: mal)?(?: die| das| den)?(?: app)? (.+?)(?:[- ]app)?"#,
            #"mach(?:e)?(?: mir)?(?: bitte)?(?: mal)?(?: die| das| den)?(?: app)? (.+?)(?:[- ]app)?(?: bitte)? auf"#,
            #"(?:kannst du|könntest du)(?: mir)?(?: bitte)?(?: mal)?(?: die| das| den)?(?: app)? (.+?)(?:[- ]app)?(?: bitte)? (?:öffnen|starten|aufmachen)"#,
        ])
    }
    /// "Click Continue", "Klick auf Weiter"
    nonisolated static func pressing(_ request: String) -> String? {
        first(in: request, of: [
            #"(?:click|press|tap)(?: on)?(?: the)? (.+?)(?: button| link)?"#,
            #"(?:klick|klicke|drück|drücke|tippe|tipp)(?: bitte)?(?: mal)?(?: auf)?(?: den| die| das)?(?: knopf| link| button)? (.+?)(?:[- ](?:knopf|button|link))?"#,
        ])
    }
    private nonisolated static func first(in request: String, of patterns: [String]) -> String? {
        let polite = #"^(?:hey )?(?:clemii[,!]? )?(?:(?:please|bitte|can you|could you|can you please|could you please),? )?"#
        let text = request.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"(?i),? (?:please|bitte)?[.!?]*$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: ".!? "))
        for pattern in patterns {
            guard let regex = try? NSRegularExpression(pattern: polite + pattern + "$", options: .caseInsensitive),
                  let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)), let range = Range(match.range(at: 1), in: text) else { continue }
            return String(text[range])
        }
        return nil
    }

    /// Case, accents, spaces and signs do not count, digits do: "one password" is not "1Password", "1 password" is.
    nonisolated static func folded(_ name: String) -> String {
        String(name.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil).unicodeScalars.filter(CharacterSet.alphanumerics.contains))
    }

    /// People say "settings" and mean the Mac's own, in either language.
    private nonisolated static let settings = Set(["settings", "systemsettings", "macsettings", "macossettings", "settingsmacos", "settingsonmymac", "systempreferences",
                                                  "einstellungen", "systemeinstellungen", "maceinstellungen", "macoseinstellungen", "einstellungenmacos", "einstellungenvommac"])

    /// The one app with this name, or nothing.
    nonisolated static func app(named name: String, among apps: [String: [App]]) -> App? {
        let wanted = folded(name)
        if settings.contains(wanted), let own = apps.values.joined().first(where: { $0.bundleIdentifier == "com.apple.systempreferences" }) { return own }
        guard let found = apps[wanted], Set(found.map(\.bundleIdentifier)).count == 1 else { return nil }
        return found[0]
    }

    /// Every app of this Mac under each of its names, also the one in the language of the Mac.
    nonisolated static func installed() -> [String: [App]] {
        let files = FileManager.default
        var places = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", NSHomeDirectory() + "/Applications"].map { URL(filePath: $0) }
        var all: [String: [App]] = [:]
        // Some come in a folder of their own.
        for place in places {
            places += ((try? files.contentsOfDirectory(at: place, includingPropertiesForKeys: [.isDirectoryKey], options: .skipsHiddenFiles)) ?? []).filter { $0.pathExtension.isEmpty && $0.lastPathComponent != "Utilities" && $0.hasDirectoryPath }
        }
        let bundles = places.flatMap { (try? files.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? [] }.filter { $0.pathExtension == "app" }
            + ["/System/Library/CoreServices/Finder.app", "/System/Cryptexes/App/System/Applications/Safari.app"].map { URL(filePath: $0) }
        for url in bundles {
            guard let bundle = Bundle(url: url), let id = bundle.bundleIdentifier else { continue }
            let shown = files.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: "")
            let app = App(name: shown, bundleIdentifier: id, url: url)
            let names = [shown, url.deletingPathExtension().lastPathComponent] + ["CFBundleDisplayName", "CFBundleName"].compactMap { bundle.object(forInfoDictionaryKey: $0) as? String }
            for name in Set(names.map(folded)) where !name.isEmpty { all[name, default: []].append(app) }
        }
        return all
    }

    /// What can be pressed and carries exactly this name, once.
    static func control(named name: String, in elements: [CoworkerObservation.Element]) -> CoworkerObservation.Element? {
        let wanted = folded(name), roles: Set = ["AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXMenuButton", "AXPopUpButton", "AXTab", "AXDisclosureTriangle"]
        guard !wanted.isEmpty else { return nil }
        let found = elements.filter { folded($0.label) == wanted }
        return found.count == 1 && roles.contains(found[0].role) && CoworkerDesktopControl.isAllowedLabel(found[0].label) ? found[0] : nil
    }

    // MARK: Doing it

    /// The names are read once in the background and again whenever Orbit is opened after a while.
    @MainActor private static var names: Task<[String: [App]], Never>?
    @MainActor private static var read = Date.distantPast
    @MainActor static func prepare() {
        guard names == nil || Date().timeIntervalSince(read) > 300 else { return }
        read = Date()
        names = Task.detached(priority: .userInitiated) { installed() }
    }
    @MainActor static func app(for request: String, elements: [CoworkerObservation.Element]) async -> App? {
        guard let name = opening(request) else { return nil }
        // Something on this page with the same name could be meant just as well.
        guard !elements.contains(where: { folded($0.label) == folded(name) }) else { return nil }
        prepare()
        return app(named: name, among: await names?.value ?? [:])
    }

    /// Open is only said once it really is in front.
    @MainActor static func open(_ app: App) async throws -> Bool {
        let running = try await NSWorkspace.shared.openApplication(at: app.url, configuration: .init())
        for _ in 0..<60 {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == running.processIdentifier { return true }
            try await Task.sleep(for: .milliseconds(25))
        }
        return false
    }
}
