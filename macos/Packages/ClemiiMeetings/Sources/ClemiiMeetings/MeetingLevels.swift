import Accelerate
import AVFoundation

/// How loud a meeting was, ten times a second: what the pictures of the voices are drawn from.
enum MeetingLevels {
    /// From 0, silence, to 1, the loudest speech of the meeting. Several files are heard as one.
    static func read(_ files: [URL]) async -> [Float] {
        await Task.detached(priority: .utility) {
            var out: [Float] = []
            for file in files {
                let peaks = peaks(file)
                // Each side by its own measure: a quiet microphone is a voice all the same.
                let sorted = peaks.filter { $0 > 0.0005 }.sorted()
                guard !sorted.isEmpty else { continue }
                let top = max(sorted[min(sorted.count - 1, sorted.count * 97 / 100)], 0.002)
                for (index, peak) in peaks.enumerated() {
                    // 36 decibels below the loudest is as good as silent.
                    let level = min(1, max(0, 1 + 20 * log10(max(peak, 1e-6) / top) / 36))
                    if index < out.count { out[index] = max(out[index], level) } else { out.append(level) }
                }
            }
            return out
        }.value
    }

    private static func peaks(_ file: URL) -> [Float] {
        guard let sound = try? AVAudioFile(forReading: file) else { return [] }
        let step = Int(sound.processingFormat.sampleRate / 10)
        guard step > 0, let buffer = AVAudioPCMBuffer(pcmFormat: sound.processingFormat, frameCapacity: AVAudioFrameCount(step * 100)) else { return [] }
        var out: [Float] = []
        while (try? sound.read(into: buffer)) != nil, buffer.frameLength > 0 {
            let samples = buffer.floatChannelData![0], count = Int(buffer.frameLength)
            for from in stride(from: 0, to: count, by: step) {
                var peak: Float = 0
                vDSP_maxmgv(samples + from, 1, &peak, vDSP_Length(min(step, count - from)))
                out.append(peak)
            }
        }
        return out
    }

    /// The usual level of a stretch: over minutes the loudest moment would be the same everywhere.
    static func mean(_ levels: [Float], from: Double, to: Double) -> Float {
        let first = max(0, Int(from * 10)), last = min(levels.count, max(first + 1, Int(to * 10)))
        guard first < last else { return 0 }
        let heard = levels[first..<last].filter { $0 > 0.15 }
        return heard.isEmpty ? 0 : heard.reduce(0, +) / Float(heard.count) * min(1, 0.35 + Float(heard.count) / Float(last - first))
    }

    static func peak(_ levels: [Float], from: Double, to: Double) -> Float {
        let first = max(0, Int(from * 10)), last = min(levels.count, max(first + 1, Int(to * 10)))
        return first < last ? levels[first..<last].max()! : 0
    }
}
