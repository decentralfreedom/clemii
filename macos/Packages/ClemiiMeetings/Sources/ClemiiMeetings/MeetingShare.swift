import AppKit

/// Where a meeting can go: to a person or an app as macOS offers them, to the clipboard, into a file.
/// The share button of the page and a right click in the list offer the same.
@MainActor final class MeetingShare: NSObject {
    private let document: @MainActor () async -> MeetingDocument?, place: @MainActor () -> (view: NSView, rect: NSRect)?
    private var picker: NSSharingServicePicker?

    init(document: @escaping @MainActor () async -> MeetingDocument?, place: @escaping @MainActor () -> (view: NSView, rect: NSRect)?) {
        (self.document, self.place) = (document, place)
    }

    func add(to menu: NSMenu) {
        // Grouped as in Notes, with a symbol only for what is meant most.
        for group in [[("Share Meeting…", #selector(send))], [("Copy Notes", #selector(copyNotes)), ("Copy Transcript", #selector(copyTranscript))], [("Save as Markdown…", #selector(saveMarkdown)), ("Save as Text…", #selector(saveText))]] {
            if !menu.items.isEmpty { menu.addItem(.separator()) }
            for (title, action) in group { menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = self }
        }
        menu.items.first?.image = NSImage(systemSymbolName: "square.and.arrow.up", accessibilityDescription: nil)
        // The menu lives longer than what it was made for.
        menu.items.last?.representedObject = self
    }

    /// The notes; a page without any has only its transcript.
    static func notes(_ document: MeetingDocument) -> String {
        var written = document
        if written.notes?.isEmpty == false { written.blocks = [] }
        return "\(written.title)\n\n\(written.plainText)"
    }
    static func transcript(_ document: MeetingDocument) -> String {
        var said = document
        said.notes = nil
        return said.plainText
    }

    private func with(_ body: @escaping @MainActor (MeetingDocument) -> Void) { Task { if let document = await document() { body(document) } } }

    @objc private func send() {
        with { [self] document in
            guard let place = place() else { return }
            picker = NSSharingServicePicker(items: [Self.notes(document)])
            picker?.show(relativeTo: place.rect, of: place.view, preferredEdge: .minY)
        }
    }
    @objc private func copyNotes() { with { Self.copy(Self.notes($0)) } }
    @objc private func copyTranscript() { with { Self.copy(Self.transcript($0)) } }
    @objc private func saveMarkdown() { with { [self] in write($0.markdown, named: "\($0.title).md") } }
    @objc private func saveText() { with { [self] in write($0.timedText, named: "\($0.title).txt") } }

    private static func copy(_ text: String) {
        // Nothing said, nothing to take: what was copied before stays.
        guard !text.isEmpty else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    private func write(_ text: String, named name: String) {
        guard let window = place()?.view.window else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name.replacingOccurrences(of: "/", with: "-")
        panel.beginSheetModal(for: window) { answer in
            guard answer == .OK, let file = panel.url else { return }
            do { try Data(text.utf8).write(to: file, options: .atomic) } catch { NSAlert(error: error).beginSheetModal(for: window) }
        }
    }
}
