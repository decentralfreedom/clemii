import Foundation

/// Which words of the microphone are the person's own.
///
/// Without headphones the microphone hears the call too. Echo cancellation takes most of it out,
/// but Parakeet still writes down quiet remains as if the person had said them. For each word this
/// asks which is more likely, own voice or remains of the call (a likelihood ratio from four
/// measurements), and then lets neighbours decide together: people speak in stretches, not in
/// single words. It only ever removes words.
///
/// Weights learned on 85 recordings of real loudspeaker echo from the ICASSP 2022 AEC challenge
/// with voices from LibriSpeech, behind the echo canceller LocalVQE 1.4. They belong to that
/// canceller: another one leaves other remains and needs its own.
///
/// Tested once on 125 other devices (2026-12-27): it cost none of the person's words (-0.01 points,
/// 99% interval -0.12 to 0.06) and removed 78.5% of the call's words heard while the person was
/// silent (99% interval 61 to 93), 37 down to 8 a minute. The goal had been 80%. Very short replies
/// lose a little: 63.5% to 61.3% right. English read aloud only, not yet real conversations.
public enum OwnVoice {
    /// The power of a track in steps of 10 ms, from 16 kHz samples in the range of 16-bit numbers.
    public static func power(_ samples: [Int16]) -> [Double] {
        (0..<samples.count / 160).map { step in
            samples[step * 160..<(step + 1) * 160].reduce(0.0) { $0 + Double($1) * Double($1) } / 160 + 1
        }
    }

    static let weights = [0.91034, 0.16601, -1.98722, 0.41092, 1.13345]
    static let threshold = -0.75
    static let link = 8.0

    /// `microphone`, `cleaned` and `call` are the powers of the three tracks, all starting together.
    /// `words` were heard in the cleaned track, `callWords` in the call.
    public static func words(_ words: [MeetingDocument.Word], callWords: [MeetingDocument.Word], microphone: [Double], cleaned: [Double], call: [Double]) -> [MeetingDocument.Word] {
        let steps = min(microphone.count, cleaned.count, call.count)
        let cleanedLevel = cleaned.prefix(steps).map { 10 * log10($0) }, callLevel = call.prefix(steps).map { 10 * log10($0) }
        var first = 0
        let scores = words.map { word -> Double in
            let from = max(0, Int(word.start * 100) - 3), to = min(steps, max(Int(word.end * 100) + 5, from + 15))
            // Times past the end of the sound say nothing; such a word stays.
            guard from < to else { return 1 }
            while first < callWords.count, callWords[first].start < word.start - near { first += 1 }
            var same = false, index = first
            while !same, index < callWords.count, callWords[index].start <= word.start + near {
                same = bare(callWords[index]) == bare(word)
                index += 1
            }
            let before = max(0, from - 10)
            let left = 10 * log10(sum(cleaned, from, to) / sum(microphone, from, to))
            let against = 10 * log10(sum(cleaned, from, to) / Double(to - from) / max(sum(call, before, to) / Double(to - before), 1))
            let follows = likeness(cleanedLevel, callLevel, max(0, from - 40), min(steps, to + 40))
            return weights[0] * min(max(left, -40), 0) / 10 + weights[1] * min(max(against, -50), 30) / 10
                + weights[2] * (same ? 1 : 0) + weights[3] * follows + weights[4] - threshold
        }
        return zip(words, together(words, scores)).compactMap { $1 ? $0 : nil }
    }

    /// The most likely course of "speaks" and "is silent" (Viterbi). The longer the silence between
    /// two words, the less one says about the other.
    static func together(_ words: [MeetingDocument.Word], _ scores: [Double]) -> [Bool] {
        guard !words.isEmpty else { return [] }
        var silent = 0.0, speaks = scores[0], switched: [(silent: Bool, speaks: Bool)] = []
        for index in words.indices.dropFirst() {
            let cost = link * exp(-max(0, words[index].start - words[index - 1].end))
            let toSilent = speaks - cost > silent, toSpeaks = silent - cost > speaks
            (silent, speaks) = (toSilent ? speaks - cost : silent, (toSpeaks ? silent - cost : speaks) + scores[index])
            switched.append((toSilent, toSpeaks))
        }
        var state = speaks > silent, out = [state]
        for step in switched.reversed() {
            if state ? step.speaks : step.silent { state.toggle() }
            out.append(state)
        }
        return out.reversed()
    }

    /// Whether what is left rises and falls with the call, at the best of the short delays (0 to 150 ms).
    private static func likeness(_ left: [Double], _ call: [Double], _ from: Int, _ to: Int) -> Double {
        var best = -Double.infinity
        for (number, delay) in [0, 3, 6, 10, 15].enumerated() {
            let count = to - delay - from
            var value = 0.0
            if count > 10 {
                var a = 0.0, b = 0.0, aa = 0.0, bb = 0.0, ab = 0.0
                for step in from..<from + count { a += left[step + delay]; b += call[step] }
                a /= Double(count); b /= Double(count)
                for step in from..<from + count {
                    let x = left[step + delay] - a, y = call[step] - b
                    aa += x * x; bb += y * y; ab += x * y
                }
                value = ab / (aa * bb).squareRoot()
            }
            if number == 0, value.isNaN { return 0 }
            if value > best { best = value }
        }
        return best
    }

    /// Longer than the way from the loudspeaker to the microphone and the doubt in the times.
    private static let near = 0.4
    private static func sum(_ values: [Double], _ from: Int, _ to: Int) -> Double { values[from..<to].reduce(0, +) }
    /// The word without case and punctuation; a sign alone stays itself.
    private static func bare(_ word: MeetingDocument.Word) -> String {
        let letters = word.text.lowercased().filter { $0.isLetter || $0.isNumber }
        return letters.isEmpty ? word.text : letters
    }
}
