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

    /// Whatever macOS calls sound or video. What it cannot play after all says so when it is added.
    public static let types: [UTType] = [.audio, .movie]
    public static func reads(_ file: URL) -> Bool {
        guard let type = UTType(filenameExtension: file.pathExtension) else { return false }
        return types.contains { type.conforms(to: $0) }
    }

    /// Copies the sound into a new meeting that waits to be written. The file stays as it is, and
    /// after a failure nothing is left behind.
    public static func add(_ file: URL, to store: MeetingStore) async throws -> MeetingDocument {
        let track = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).caf")
        defer { try? FileManager.default.removeItem(at: track) }
        let seconds: Double
        do { seconds = try await copy(file, to: track) } catch Failure.unreadable {
            // Some files open only one way, some only the other.
            try? FileManager.default.removeItem(at: track)
            seconds = try copyPlainly(file, to: track)
        }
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
            AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
        ])
        // Two channels are added up, 1.4 times as loud: written at once as whole numbers, a loud file would be cut off.
        var isStereo = false
        for track in sound { for format in (try? await track.load(.formatDescriptions)) ?? [] where (CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee.mChannelsPerFrame ?? 1) > 1 { isStereo = true } }
        let level: Float = isStereo ? Float(0.5).squareRoot() : 1
        guard reader.canAdd(output) else { throw Failure.unreadable }
        reader.add(output)
        nonisolated(unsafe) let (reading, pieces) = (reader, output)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { done in
                queue.async { done.resume(with: Result { try write(pieces, of: reading, level: level, to: track) }) }
            }
        } onCancel: { reading.cancelReading() }
    }

    /// AVFoundation makes its reader wait for the next piece. Waiting is for a queue of its own: the few
    /// threads of Swift's tasks are shared, and on a Mac with few cores everything else would stand still.
    private static let queue = DispatchQueue(label: "com.clemii.sound-import", qos: .userInitiated)

    private static func write(_ output: AVAssetReaderOutput, of reader: AVAssetReader, level: Float, to track: URL) throws -> Double {
        guard reader.startReading() else { throw reader.status == .cancelled ? CancellationError() : Failure.unreadable }
        let into = try TrackFile(track)
        defer { into.close() }
        var isSilent = true
        while let piece = output.copyNextSampleBuffer() {
            guard let block = CMSampleBufferGetDataBuffer(piece) else { continue }
            var waves = [Float](repeating: 0, count: CMBlockBufferGetDataLength(block) / 4)
            let status = waves.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: $0.count, destination: $0.baseAddress!) }
            guard status == noErr else { throw Failure.unreadable }
            let samples = waves.map { Int16(max(-1, min(1, $0 * level)) * 32_767) }
            if isSilent { isSilent = !samples.contains { abs(Int($0)) > 33 } }
            try into.write(samples)
        }
        if reader.status == .cancelled { throw CancellationError() }
        guard reader.status == .completed else { throw Failure.unreadable }
        guard !isSilent else { throw Failure.silent }
        return Double(into.frames) / TrackFile.rate
    }

    /// The older way in, for sound without a film around it.
    static func copyPlainly(_ file: URL, to track: URL) throws -> Double {
        guard let sound = try? AVAudioFile(forReading: file), let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: TrackFile.rate, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: sound.processingFormat, to: format),
              let input = AVAudioPCMBuffer(pcmFormat: sound.processingFormat, frameCapacity: 1 << 16), let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1 << 16) else { throw Failure.unreadable }
        converter.downmix = true
        let into = try TrackFile(track)
        defer { into.close() }
        var isSilent = true
        while true {
            try Task.checkCancellation()
            var failure: NSError?
            let status = converter.convert(to: output, error: &failure) { _, state in
                guard sound.framePosition < sound.length, (try? sound.read(into: input)) != nil, input.frameLength > 0 else { state.pointee = .endOfStream; return nil }
                state.pointee = .haveData
                return input
            }
            guard status != .error else { throw Failure.unreadable }
            let samples = Array(UnsafeBufferPointer(start: output.int16ChannelData![0], count: Int(output.frameLength)))
            if isSilent { isSilent = !samples.contains { abs(Int($0)) > 33 } }
            try into.write(samples)
            if status == .endOfStream { break }
        }
        guard into.frames > 0 else { throw Failure.unreadable }
        guard !isSilent else { throw Failure.silent }
        return Double(into.frames) / TrackFile.rate
    }
}
