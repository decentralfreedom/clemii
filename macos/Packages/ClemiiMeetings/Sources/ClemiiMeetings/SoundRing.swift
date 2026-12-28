import Synchronization

/// Hands sound from Core Audio's callback to the recorder without locks, waiting or memory
/// requests: the callback must never be held up, or the call itself would crackle.
///
/// One thread writes, one reads. Every frame has a fixed place in time. What the callback skipped,
/// or could not store because the reader was late, comes out as silence of the same length.
final class SoundRing: @unchecked Sendable {
    private let frames: UnsafeMutablePointer<SIMD2<Float>>, capacity: Int
    /// Counted from the first frame: how far written, how far read.
    private let head = Atomic(0), tail = Atomic(0)
    /// When the first frame was heard, in seconds of the system's clock, as bits; 0 before it.
    private let first = Atomic(UInt64(0))
    private var base = 0.0

    init(capacity: Int) {
        self.capacity = capacity
        frames = .allocate(capacity: capacity)
        frames.initialize(repeating: .zero, count: capacity)
    }
    deinit { frames.deallocate() }

    var start: Double? {
        let bits = first.load(ordering: .acquiring)
        return bits == 0 ? nil : Double(bitPattern: bits)
    }

    /// From the callback only. `sample` is its place on the device's own time line; `frame` gives
    /// microphone and call.
    @inline(__always)
    func write(sample: Double, seconds: @autoclosure () -> Double, count: Int, frame: (Int) -> SIMD2<Float>) {
        if first.load(ordering: .relaxed) == 0 {
            base = sample
            first.store(max(seconds(), .leastNonzeroMagnitude).bitPattern, ordering: .releasing)
        }
        var at = head.load(ordering: .relaxed)
        var room = capacity - (at - tail.load(ordering: .acquiring))
        let place = Int(sample - base)
        // A device that starts counting again just goes on where it was.
        if place < at { base -= Double(at - place) }
        let missing = max(0, place - at), silence = min(missing, room)
        for index in at..<at + silence { frames[index % capacity] = .zero }
        at += silence
        room -= silence
        if silence == missing, count <= room {
            for index in 0..<count { frames[(at + index) % capacity] = frame(index) }
            at += count
        }
        head.store(at, ordering: .releasing)
    }

    /// Everything that came in since the last time.
    func read() -> [SIMD2<Float>] {
        let from = tail.load(ordering: .relaxed), to = head.load(ordering: .acquiring)
        let out = (from..<to).map { frames[$0 % capacity] }
        tail.store(to, ordering: .releasing)
        return out
    }
}
