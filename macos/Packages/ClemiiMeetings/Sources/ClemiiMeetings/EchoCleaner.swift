import Foundation
import LocalVQE

/// Takes the sound of the call out of the microphone's track, once the meeting is over.
///
/// The original is only read. A piece of 16 seconds is in memory at a time, so a meeting may last
/// all day.
public enum EchoCleaner {
    public enum Failure: Error { case modelUnreadable, trackUnreadable }

    /// Writes the cleaned track, exactly as long as the microphone's and in step with it.
    /// Returns false and writes nothing if the call never made a sound: nothing can have leaked.
    public static func clean(microphone: URL, call: URL, to output: URL) throws -> Bool {
        guard let model = Bundle.module.url(forResource: "localvqe-v1.4-aec-200K-f32", withExtension: "gguf"),
              let engine = localvqe_open(model.path(percentEncoded: false)) else { throw Failure.modelUnreadable }
        defer { localvqe_close(engine) }

        var before = 0, begun = false
        try pieces(microphone, call) { _, call, _ in
            if let first = call.firstIndex(where: { abs($0) >= 0.001 }) { begun = true; before += first / hop * hop } else { before += call.count }
            return begun
        }
        guard begun else { return false }
        // Faint noise (below -60 dB) before the call counts as silence. The filter would learn from
        // it and let the call's first seconds through. A few seconds of it do no harm.
        let silent = before > 5 * 16_000 ? before : 0

        let partial = output.appendingPathExtension("part")
        try? FileManager.default.removeItem(at: partial)
        defer { try? FileManager.default.removeItem(at: partial) }
        let track = try TrackFile(partial)
        defer { track.close() }
        var late = hop  // the engine answers one block late: the first is dropped, one more is asked for
        var length = 0, at = 0
        func run(_ mic: [Float], _ call: [Float]) throws {
            var out = [Float](repeating: 0, count: mic.count)
            localvqe_process(engine, mic, call, Int32(mic.count), &out)
            let samples = out.dropFirst(late).prefix(length - track.frames).map { Int16(max(-1, min(1, $0)) * 32767) }
            late = 0
            try track.write(samples)
        }
        try pieces(microphone, call) { mic, call, count in
            length += count
            var call = call
            for i in 0..<max(0, min(call.count, silent - at)) { call[i] = 0 }
            at += call.count
            try run(mic, call)
            return false
        }
        try run([Float](repeating: 0, count: hop), [Float](repeating: 0, count: hop))
        try track.flush()
        _ = try FileManager.default.replaceItemAt(output, withItemAt: partial)
        return true
    }

    private static let hop = 256

    /// Both tracks side by side in whole blocks, the end filled with silence. `count` is how much of
    /// the piece the microphone really has. Goes on until `body` answers true.
    private static func pieces(_ microphone: URL, _ call: URL, _ body: (_ mic: [Float], _ call: [Float], _ count: Int) throws -> Bool) throws {
        let mic = try TrackReader(microphone), other = try TrackReader(call)
        while true {
            try Task.checkCancellation()
            let done = try autoreleasepool {
                let a = try mic.read(hop * 1000)
                guard !a.isEmpty else { return true }
                let size = (a.count + hop - 1) / hop * hop
                func whole(_ x: [Int16]) -> [Float] { x.map { Float($0) / 32768 } + [Float](repeating: 0, count: size - x.count) }
                return try body(whole(a), whole(Array(try other.read(hop * 1000).prefix(size))), a.count)
            }
            if done { return }
        }
    }
}
