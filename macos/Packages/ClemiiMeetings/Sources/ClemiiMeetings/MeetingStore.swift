import Foundation

/// Meetings on disk: one folder each, with the document, a Markdown copy anybody can open, and
/// the sound beside them. All work happens off the main thread.
public actor MeetingStore {
    public struct Entry: Equatable, Sendable, Identifiable {
        public let id: String, title: String, created: Date, seconds: Double, people: [String]
        public let folder: URL
    }

    private let root: URL
    private var folders: [String: URL] = [:]

    public init(root: URL) { self.root = root }

    static func date(_ iso: String) -> Date? {
        (try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ?? (try? Date(iso, strategy: .iso8601))
    }

    /// Newest first. A folder that cannot be read is left alone and not listed.
    public func list() -> [Entry] {
        let found = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? []
        return found.compactMap { folder in
            guard let document = try? read(folder) else { return nil }
            folders[document.id] = folder
            var seen: Set<String> = []
            let people = document.turns.compactMap(\.person).filter { seen.insert($0).inserted }.compactMap { document.people[$0] }
            return Entry(id: document.id, title: document.title, created: Self.date(document.created) ?? .distantPast, seconds: document.seconds, people: people, folder: folder)
        }.sorted { $0.created > $1.created }
    }

    public func open(_ id: String) throws -> MeetingDocument {
        if folders[id] == nil { _ = list() }
        guard let folder = folders[id] else { throw CocoaError(.fileNoSuchFile) }
        return try read(folder)
    }

    private func read(_ folder: URL) throws -> MeetingDocument {
        try JSONDecoder().decode(MeetingDocument.self, from: Data(contentsOf: folder.appending(path: "meeting.json")))
    }

    /// Writes the whole document or nothing: a crash leaves the version before.
    @discardableResult
    public func save(_ document: MeetingDocument) throws -> URL {
        if folders[document.id] == nil { _ = list() }
        let folder = folders[document.id] ?? newFolder(for: document)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(document).write(to: folder.appending(path: "meeting.json"), options: .atomic)
        try Data(document.markdown.utf8).write(to: folder.appending(path: "Meeting.md"), options: .atomic)
        folders[document.id] = folder
        return folder
    }

    /// Never a folder that exists: two meetings can begin in the same minute.
    private func newFolder(for document: MeetingDocument) -> URL {
        let name = Self.name(for: document)
        var folder = root.appending(path: name), number = 2
        while FileManager.default.fileExists(atPath: folder.path(percentEncoded: false)) {
            folder = root.appending(path: "\(name) \(number)")
            number += 1
        }
        return folder
    }

    /// Into the Trash, so it can be taken back there.
    public func delete(_ id: String) throws {
        if folders[id] == nil { _ = list() }
        guard let folder = folders[id] else { return }
        try FileManager.default.trashItem(at: folder, resultingItemURL: nil)
        folders[id] = nil
    }

    /// 2026-12-27 09.30 3f2a: sorts by date in Finder and keeps its place when the title changes.
    private static func name(for document: MeetingDocument) -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute], from: date(document.created) ?? .now)
        // An id can come from a file; only harmless characters become part of a path.
        let short = document.id.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) && $0.isASCII }.prefix(8)
        return String(format: "%04d-%02d-%02d %02d.%02d ", parts.year!, parts.month!, parts.day!, parts.hour!, parts.minute!) + String(String.UnicodeScalarView(short))
    }
}
