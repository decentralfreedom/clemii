import AVFoundation

/// Lifts the microphone of the Mac while a call filters it for itself. macOS then hands everybody
/// else the raw microphones, 26 to 53 dB quieter, depending on the Mac (measured by Meeting
/// Transcriber, issue 1090, MIT). The voice is all there, but would be lost in a 16 bit file.
struct QuietVoice {
    static let start: Float = 36, most: Float = 50
    /// Where the microphone of a Mac puts speech without a call, in dB.
    static let target: Float = -28
    /// No sample gets louder than this.
    static let ceiling: Float = 0.7

    private(set) var gain = start
    private var limit: Float = 0  // what the last loud sample took away, in dB
    private var power: Float = 0, count = 0, speech = 0, history: [Float] = []

    mutating func lift(_ frames: inout [SIMD2<Float>], rate: Double) {
        let window = max(1, Int(rate / 50)), release = Float(20 / rate)
        var factor = pow(10, (gain - limit) / 20)
        for index in frames.indices {
            let heard = frames[index].x
            power += heard * heard
            count += 1
            if limit > 0 {
                limit = max(0, limit - release)
                factor = pow(10, (gain - limit) / 20)
            }
            if abs(heard) * factor > Self.ceiling {
                factor = Self.ceiling / abs(heard)
                limit = gain - 20 * log10(factor)
            }
            frames[index].x = heard * factor
            if count == window {
                follow(10 * log10(max(power / Float(window), 1e-12)))
                (power, count) = (0, 0)
                factor = pow(10, (gain - limit) / 20)
            }
        }
    }

    /// Speech stands out from the quietest moment of the last 1.5 seconds; a pause changes nothing,
    /// so the room does not get louder and louder.
    private mutating func follow(_ level: Float) {
        guard level > -119 else { return }
        history.append(level)
        if history.count > 75 { history.removeFirst() }
        speech = level > history.min()! + 8 ? speech + 1 : 0
        guard speech >= 3 else { return }
        let away = Self.target - (level + gain)
        // At most 2 dB a second.
        if abs(away) > 2 { gain = min(Self.most, max(0, gain + (away > 0 ? 0.04 : -0.04))) }
    }
}

/// How much louder a track is played so that every meeting is as easy to hear. The file stays as it is.
enum PlayLevel {
    /// What podcasts in mono are brought to: -19 LUFS. Rooms are not lifted without end.
    static let target = -19.0, most = 36.0

    /// A factor of at least 1. A few loud moments may be cut off, or one cough would keep all quiet.
    static func factor(_ file: URL) -> Float {
        guard let (loudness, peak) = measure(file) else { return 1 }
        return Float(max(1, min(pow(10, min(target - loudness, most) / 20), 0.9 / max(peak, 1e-6))))
    }

    /// Loudness by the standard ITU-R BS.1770: weighted as people hear, in blocks of 0.4 seconds,
    /// without the pauses. And how high 99.5 percent of the short moments reach.
    static func measure(_ file: URL) -> (loudness: Double, peak: Double)? {
        guard let sound = try? AVAudioFile(forReading: file), let buffer = AVAudioPCMBuffer(pcmFormat: sound.processingFormat, frameCapacity: 160_000) else { return nil }
        let rate = sound.processingFormat.sampleRate, step = Int(rate / 10)
        var shelf = Filter.shelf(rate), low = Filter.low(rate)
        var steps: [Double] = [], peaks: [Double] = [], power = 0.0, peak = 0.0, count = 0
        while (try? sound.read(into: buffer)) != nil, buffer.frameLength > 0 {
            for sample in UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength)) {
                let heard = low.pass(shelf.pass(Double(sample)))
                power += heard * heard
                peak = max(peak, abs(Double(sample)))
                count += 1
                if count == step {
                    steps.append(power / Double(step))
                    peaks.append(peak)
                    (power, peak, count) = (0, 0, 0)
                }
            }
        }
        guard steps.count >= 4 else { return nil }
        func level(_ power: Double) -> Double { -0.691 + 10 * log10(max(power, 1e-20)) }
        func mean(_ blocks: [Double]) -> Double { blocks.reduce(0, +) / Double(max(1, blocks.count)) }
        let blocks = (0...steps.count - 4).map { mean(Array(steps[$0..<$0 + 4])) }.filter { level($0) > -70 }
        guard !blocks.isEmpty else { return nil }
        let floor = level(mean(blocks)) - 10
        peaks.sort()
        return (level(mean(blocks.filter { level($0) > floor })), peaks[peaks.count * 995 / 1_000])
    }

    private struct Filter {
        let b: (Double, Double, Double), a: (Double, Double)
        var one = 0.0, two = 0.0
        mutating func pass(_ x: Double) -> Double {
            let y = b.0 * x + one
            one = b.1 * x - a.0 * y + two
            two = b.2 * x - a.1 * y
            return y
        }
        /// The two filters of the standard, for any sample rate.
        static func shelf(_ rate: Double) -> Filter {
            let k = tan(.pi * 1681.974450955533 / rate), q = 0.7071752369554196, high = pow(10, 3.999843853973347 / 20), band = pow(high, 0.4996667741545416)
            let a = 1 + k / q + k * k
            return Filter(b: ((high + band * k / q + k * k) / a, 2 * (k * k - high) / a, (high - band * k / q + k * k) / a), a: (2 * (k * k - 1) / a, (1 - k / q + k * k) / a))
        }
        static func low(_ rate: Double) -> Filter {
            let k = tan(.pi * 38.13547087602444 / rate), q = 0.5003270373238773, a = 1 + k / q + k * k
            return Filter(b: (1, -2, 1), a: (2 * (k * k - 1) / a, (1 - k / q + k * k) / a))
        }
    }
}
