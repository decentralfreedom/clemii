import Foundation

/// One track of a meeting on disk: 16 kHz, one channel, 16 bits, the form every later step needs.
///
/// A CAF file may leave the length of its sound open when the sound comes last. The header is
/// therefore final from the first moment, and after a crash or a power cut there is nothing to
/// repair: the file simply ends earlier.
final class TrackFile {
    static let rate = 16_000.0
    fileprivate static let header: Data = {
        var data = Data("caff".utf8)
        func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.bigEndian) { data.append(contentsOf: $0) } }
        add(UInt16(1)); add(UInt16(0))
        data.append(contentsOf: "desc".utf8); add(Int64(32))
        add(rate.bitPattern); data.append(contentsOf: "lpcm".utf8)
        add(UInt32(2))  // little-endian whole numbers
        add(UInt32(2)); add(UInt32(1)); add(UInt32(1)); add(UInt32(16))
        data.append(contentsOf: "data".utf8); add(Int64(-1)); add(UInt32(0))
        return data
    }()

    private let handle: FileHandle
    private(set) var frames = 0

    /// Never writes over a file that exists.
    init(_ url: URL) throws {
        try Self.header.write(to: url, options: .withoutOverwriting)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path(percentEncoded: false))
        handle = try FileHandle(forWritingTo: url)
        try handle.seekToEnd()
    }

    func write(_ samples: [Int16]) throws {
        guard !samples.isEmpty else { return }
        try samples.withUnsafeBytes { try handle.write(contentsOf: $0) }
        frames += samples.count
    }

    /// Out of the system's memory onto the disk, so a power cut costs seconds and not minutes.
    func flush() throws { try handle.synchronize() }
    func close() { try? handle.close() }

    /// The length of a file as it lies there, finished or not.
    static func seconds(_ url: URL) -> Double {
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path(percentEncoded: false))[.size] as? Int) ?? 0
        return Double(max(0, size - header.count) / 2) / rate
    }
}

/// Reads a track piece by piece, finished or not.
final class TrackReader {
    private let handle: FileHandle

    init(_ url: URL) throws {
        handle = try FileHandle(forReadingFrom: url)
        guard try handle.read(upToCount: TrackFile.header.count) == TrackFile.header else { throw EchoCleaner.Failure.trackUnreadable }
    }

    deinit { try? handle.close() }

    /// Fewer than `count` samples only at the end, then none.
    func read(_ count: Int) throws -> [Int16] {
        let data = try handle.read(upToCount: count * 2) ?? Data()
        return [Int16](unsafeUninitializedCapacity: data.count / 2) { buffer, filled in
            filled = data.count / 2
            data.prefix(filled * 2).copyBytes(to: UnsafeMutableRawBufferPointer(buffer))
        }
    }
}
