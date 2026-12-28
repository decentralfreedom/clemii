import AVFoundation
import UniformTypeIdentifiers

/// A recording from somewhere else as a meeting: a voice memo, a saved call, a video of one.
/// It becomes the track of the call, so everything after it is the same as for a recording made here.
public enum SoundImport {
    public enum Failure: LocalizedError, Equatable {
        case unreadable, silent
        public var errorDescription: String? {
            switch self {
            case .unreadable: "clemii cannot read the sound of this file."
            case .silent: "There is no sound in this file."
            }
        }
    }

    public static let endings = ["m4a", "mp3", "wav", "aif", "aiff", "caf", "aac", "flac", "mp4", "m4v", "mov"]
    public static var types: [UTType] { endings.compactMap { UTType(filenameExtension: $0) } }
    public static func reads(_ file: URL) -> Bool { endings.contains(file.pathExtension.lowercased()) }

    /// Copies the sound into a new meeting that waits to be written. The file stays as it is, and
    /// after a failure nothing is left behind.
    public static func add(_ file: URL, to store: MeetingStore) async throws -> MeetingDocument {
        let track = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).caf")
        defer { try? FileManager.default.removeItem(at: track) }
        let seconds = try await copy(file, to: track)
        let made = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .now
        let title = file.deletingPathExtension().lastPathComponent.replacing(/[_]+/, with: " ")
        let document = MeetingDocument(title: title, created: made.formatted(.iso8601), seconds: seconds, blocks: [])
        let folder = try await store.save(document)
        do {
            try FileManager.default.moveItem(at: track, to: folder.appending(path: MeetingRecorder.call))
            try Data().write(to: folder.appending(path: MeetingStore.unwritten))
        } catch {
            // Only what was made here a moment ago.
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
        return document
    }

    /// In pieces, so hours of sound are never in memory at once. Gives back the length.
    static func copy(_ file: URL, to track: URL) async throws -> Double {
        let asset = AVURLAsset(url: file)
        guard let sound = try? await asset.loadTracks(withMediaType: .audio), !sound.isEmpty, let reader = try? AVAssetReader(asset: asset) else { throw Failure.unreadable }
        // Every track of the file, such as one for each side of a call, mixed into one.
        let output = AVAssetReaderAudioMixOutput(audioTracks: sound, audioSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: TrackFile.rate, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
        ])
        guard reader.canAdd(output) else { throw Failure.unreadable }
        reader.add(output)
        guard reader.startReading() else { throw Failure.unreadable }
        let into = try TrackFile(track)
        defer { into.close() }
        var isSilent = true
        while let piece = output.copyNextSampleBuffer() {
            try Task.checkCancellation()
            guard let block = CMSampleBufferGetDataBuffer(piece) else { continue }
            var samples = [Int16](repeating: 0, count: CMBlockBufferGetDataLength(block) / 2)
            let status = samples.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: $0.count, destination: $0.baseAddress!) }
            guard status == noErr else { throw Failure.unreadable }
            if isSilent { isSilent = !samples.contains { abs(Int($0)) > 33 } }
            try into.write(samples)
        }
        guard reader.status == .completed else { throw Failure.unreadable }
        guard !isSilent else { throw Failure.silent }
        return Double(into.frames) / TrackFile.rate
    }
}
