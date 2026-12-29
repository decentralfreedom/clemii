import Foundation

/// A meeting being recorded: its folder exists from the first moment, marked as unfinished. The
/// mark is a locked file. The system frees the lock when clemii ends for whatever reason, so a mark
/// without a lock means a recording that was cut off.
public actor MeetingSession {
    private static let mark = ".recording"

    public let recorder: MeetingRecorder
    /// The meeting being recorded.
    public nonisolated let id: String
    private var document: MeetingDocument
    private let store: MeetingStore, folder: URL, lock: Int32

    /// Starts recording. If that fails, no trace of a meeting is left.
    public static func start(title: String, in store: MeetingStore) async throws -> MeetingSession {
        try await start(title: title, in: store) { try MeetingRecorder(folder: $0) }
    }

    static func start(title: String, in store: MeetingStore, recorder: (URL) throws -> MeetingRecorder) async throws -> MeetingSession {
        let document = MeetingDocument(title: title, created: Date.now.formatted(.iso8601), seconds: 0, blocks: [])
        let folder = try await store.save(document)
        var lock: Int32 = -1
        do {
            lock = open(folder.appending(path: mark).path(percentEncoded: false), O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
            guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else { throw CocoaError(.fileWriteUnknown) }
            try Data().write(to: folder.appending(path: MeetingStore.unwritten))
            let recorder = try recorder(folder)
            try await recorder.start()
            return MeetingSession(document, store, folder, lock, recorder)
        } catch {
            if lock >= 0 { Darwin.close(lock) }
            // Only what was made here a moment ago, and nothing was recorded yet.
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }

    private init(_ document: MeetingDocument, _ store: MeetingStore, _ folder: URL, _ lock: Int32, _ recorder: MeetingRecorder) {
        id = document.id
        (self.document, self.store, self.folder, self.lock, self.recorder) = (document, store, folder, lock, recorder)
    }

    /// Remembers this moment, at once in a file: it survives a crash like the sound does.
    public func mark() async throws {
        let marks = MeetingMarks.read(folder) + [await recorder.status.seconds]
        try JSONEncoder().encode(marks).write(to: folder.appending(path: MeetingMarks.file), options: .atomic)
    }

    public func stop() async throws -> MeetingDocument {
        document.seconds = await recorder.stop()
        try await store.save(document)
        try? FileManager.default.removeItem(at: folder.appending(path: Self.mark))
        Darwin.close(lock)
        return document
    }

    /// Completes meetings whose recording was cut off, and names them. For the start of the app.
    public static func recover(in store: MeetingStore) async -> [String] {
        var found: [String] = []
        for entry in await store.list() {
            let path = entry.folder.appending(path: mark)
            let lock = open(path.path(percentEncoded: false), O_RDWR | O_CLOEXEC)
            guard lock >= 0 else { continue }
            defer { Darwin.close(lock) }
            guard flock(lock, LOCK_EX | LOCK_NB) == 0, var document = try? await store.open(entry.id) else { continue }
            document.seconds = [MeetingRecorder.microphone, MeetingRecorder.call].map { TrackFile.seconds(entry.folder.appending(path: $0)) }.max()!
            guard (try? await store.save(document)) != nil else { continue }
            try? FileManager.default.removeItem(at: path)
            found.append(entry.id)
        }
        return found
    }
}
