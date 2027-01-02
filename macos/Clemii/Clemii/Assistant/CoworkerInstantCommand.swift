import AppKit
import ApplicationServices

/// The first step of the ladder: what is meant exactly as it is said needs no model. Only a whole
/// sentence that names exactly one thing counts; everything else goes on to the model.
enum CoworkerInstantCommand {
    struct App: Sendable, Equatable { let name: String, bundleIdentifier: String, url: URL }

    /// "Open Notes", "YouTube öffnen", "Öffne bitte die Systemeinstellungen", "Kannst du Safari aufmachen?"
    nonisolated static func opening(_ request: String) -> String? {
        let little = #"(?: mir| bitte| mal| doch| jetzt| die| das| den| meine| meinen| mein| app| website| webseite| seite)*"#
        let kind = #"(?:[- ](?:app|website|webseite|seite|site|page))?(?: (?:on|auf|vom) (?:my |the |dem |meinem )?mac)?(?: for me| bitte| mal| jetzt| now)*"#
        return first(in: request, of: [
            #"(?:i want to |i would like to |i'd like to )?(?:open|launch|start|go to|take me to|bring up|pull up)(?: up)?(?: the| my)? (.+?)"# + kind,
            #"(?:[öo]e?ffne[nt]?|starte[nt]?|geh(?:e)?(?: mal| bitte)*(?: auf| zu))"# + little + " (.+?)" + kind,
            #"mach(?:e)?"# + little + " (.+?)" + kind + " auf",
            #"(?:kannst du|könntest du|ich möchte|ich will|ich würde gerne?)"# + little + " (.+?)" + kind + " (?:[öo]e?ffnen|starten|aufmachen|aufrufen)",
            // The way one says it in passing: "YouTube öffnen", "Safari bitte aufmachen".
            #"(?:die |das |den |meine |meinen )?(.+?)"# + kind + " (?:[öo]e?ffnen|starten|aufmachen|aufrufen)",
        ])
    }
    /// "Click Continue", "Klick auf Weiter"
    nonisolated static func pressing(_ request: String) -> String? {
        first(in: request, of: [
            #"(?:click|press|tap)(?: on)?(?: the)? (.+?)(?: button| link)?"#,
            #"(?:klick|klicke|drück|drücke|tippe|tipp)(?: bitte)?(?: mal)?(?: auf)?(?: den| die| das)?(?: knopf| link| button)? (.+?)(?:[- ](?:knopf|button|link))?"#,
        ])
    }
    /// "Hey clemii, scroll down" is "scroll down". The name is made up, so it is also known the way
    /// speech recognition writes it. Only after a "hey" or right before a comma, never inside a sentence.
    nonisolated static func withoutName(_ request: String) -> String {
        let name = #"(?:clemii|clemi|clemmie|clemmy|clemy|clemie|klemi|klemmi|klemmy|clay ?me|claymi|claimi|claimy|claim me|claim ?e|clammy|cleamy|clemency|kle ?mi|cle ?me|hush)"#
        let rest = request.replacingOccurrences(of: #"(?i)^\s*(?:(?:hey|hi|hallo|okay|ok|he|hei)[,.!]?\s+"# + name + #"\b[,.!?:]*|"# + name + #"[,:!])\s*"#, with: "", options: .regularExpression)
        guard let start = rest.first(where: { !$0.isWhitespace }), rest != request else { return request }
        return start.uppercased() + rest.drop(while: \.isWhitespace).dropFirst()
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

    /// What people call by its name although it is a website. Only these, and only their first page:
    /// an address is never guessed from a name.
    private nonisolated static let sites: [String: (name: String, address: String)] = {
        let all = [("YouTube", "www.youtube.com"), ("Google", "www.google.com"), ("Gmail", "mail.google.com"), ("Google Mail", "mail.google.com"), ("Google Drive", "drive.google.com"), ("Google Docs", "docs.google.com"),
                   ("Google Maps", "maps.google.com"), ("Google Calendar", "calendar.google.com"), ("Google Kalender", "calendar.google.com"), ("GitHub", "github.com"), ("ChatGPT", "chatgpt.com"), ("Claude", "claude.ai"),
                   ("Wikipedia", "www.wikipedia.org"), ("Reddit", "www.reddit.com"), ("LinkedIn", "www.linkedin.com"), ("Instagram", "www.instagram.com"), ("Facebook", "www.facebook.com"), ("TikTok", "www.tiktok.com"),
                   ("WhatsApp Web", "web.whatsapp.com"), ("Twitter", "x.com"), ("Netflix", "www.netflix.com"), ("Amazon", "www.amazon.de"), ("eBay", "www.ebay.de"), ("Spotify", "open.spotify.com"),
                   ("Notion", "www.notion.so"), ("Figma", "www.figma.com"), ("Product Hunt", "www.producthunt.com"), ("Hacker News", "news.ycombinator.com"), ("Deutsche Bahn", "www.bahn.de"), ("Bahn", "www.bahn.de"), ("DB", "www.bahn.de"), ("clemii", "clemii.com"),
                   ("Kiwi", "www.kiwi.com"), ("Skyscanner", "www.skyscanner.de"), ("Google Flights", "www.google.com/travel/flights")]
        return Dictionary(all.map { (folded($0.0), (name: $0.0, address: $0.1)) }, uniquingKeysWith: { first, _ in first })
    }()

    nonisolated static let knownHosts = Set(sites.values.map { site in
        let host = String(site.address.prefix { $0 != "/" })
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    })

    /// "YouTube", "clemii.com", "heise Punkt de"
    nonisolated static func site(named name: String) -> App? {
        func page(_ name: String, _ host: String) -> App? { URL(string: "https://" + host).map { .init(name: name, bundleIdentifier: "", url: $0) } }
        if let known = sites[folded(name)] { return page(known.name, known.address) }
        let host = name.lowercased().replacingOccurrences(of: #" ?(?:\.| punkt | dot ) ?"#, with: ".", options: .regularExpression)
        guard host.range(of: #"^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|de|org|net|io|ai|app|dev|at|ch|eu|co|tv|info|me)$"#, options: .regularExpression) != nil else { return nil }
        return page(host, host)
    }

    /// Case, accents, spaces and signs do not count, digits do: "one password" is not "1Password", "1 password" is.
    nonisolated static func folded(_ name: String) -> String {
        String(name.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil).unicodeScalars.filter(CharacterSet.alphanumerics.contains))
    }

    /// People say "settings" and mean the Mac's own, in either language.
    private nonisolated static let settings = Set(["settings", "setting", "systemsetting", "systemeinstellung", "systemsettings", "macsettings", "macossettings", "settingsmacos", "settingsonmymac", "systempreferences",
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
    static func control(named name: String, on page: CoworkerObservation) -> CoworkerObservation.Element? {
        let wanted = folded(name), roles: Set = ["AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXMenuButton", "AXPopUpButton", "AXTab", "AXDisclosureTriangle", "AXOption"]
        guard !wanted.isEmpty else { return nil }
        return page.only(page.elements.filter { folded($0.label) == wanted }).flatMap { roles.contains($0.role) ? $0 : nil }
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
    /// "Kiwi in Safari" is Kiwi when Safari opens it anyway. Any other browser is a wish of its own.
    nonisolated static func withoutBrowser(_ name: String, browser: String?) -> String {
        guard let match = name.firstMatch(of: /(?i)^(.+?) (?:in|im|on)(?: the| my| dem| meinem)? (.+)$/) else { return name }
        let place = folded(String(match.2)), own = browser.map(folded) ?? ""
        return place == "browser" || place == "safaribrowser" && own == "safari" || !own.isEmpty && place == own ? String(match.1) : name
    }

    /// To open is said about apps and websites, to click about what is on the page. So a word that
    /// also stands in the window does not get in the way. An app comes before a website of its name.
    @MainActor static func app(for request: String) async -> App? {
        guard let said = opening(request) else { return nil }
        prepare()
        let name = withoutBrowser(said, browser: NSWorkspace.shared.urlForApplication(toOpen: URL(string: "https://clemii.com")!)?.deletingPathExtension().lastPathComponent)
        let all = await names?.value ?? [:]
        if let app = app(named: name, among: all) { return app }
        // Two apps with this name: that is a question, not a website.
        return all[folded(name)] == nil ? site(named: name) : nil
    }

    /// Open is only said once it really is in front.
    @MainActor static func open(_ app: App) async throws -> Bool {
        let running = app.url.isFileURL ? try await NSWorkspace.shared.openApplication(at: app.url, configuration: .init())
            : try await NSWorkspace.shared.open(app.url, configuration: .init())
        for _ in 0..<60 {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == running.processIdentifier { return true }
            try await Task.sleep(for: .milliseconds(25))
        }
        return false
    }
}
