import AppKit

/// A new email, opened as a draft the way every link to an address does. It can never send, and who
/// gets it is typed by the person.
enum CoworkerEmail {
    static let limit = 4_000

    nonisolated static func link(subject: String, body: String) -> URL? {
        // Mail reads a plus as a plus, so a space has to be %20.
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        guard let subject = subject.addingPercentEncoding(withAllowedCharacters: allowed),
              let body = body.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\n", with: "\r\n").addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        return URL(string: "mailto:?subject=\(subject)&body=\(body)")
    }

    /// The draft it became, so that "shorter" changes this one. Nil where the app cannot be read, such as a website.
    @MainActor static func open(subject: String, body: String) async throws -> (isOpen: Bool, draft: CoworkerMailDraftTarget?, application: NSRunningApplication?) {
        guard body.count <= limit, let link = link(subject: subject, body: body) else { throw CoworkerError.invalidResponse }
        let app = try await NSWorkspace.shared.open(link, configuration: .init())
        guard app.bundleIdentifier == "com.apple.mail" else { return (false, nil, app) }
        let start = CoworkerInstantCommand.folded(String(body.prefix(60)))
        // Mail may have to start first.
        for _ in 0..<100 {
            try await Task.sleep(for: .milliseconds(100))
            if let draft = try? CoworkerMailDraftTarget(application: app), CoworkerInstantCommand.folded(draft.capturedBody).contains(start) { return (true, draft, app) }
        }
        return (false, nil, app)
    }
}
