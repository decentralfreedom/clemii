import Foundation
import Testing
@testable import Clemii

/// R1: no dictation is lost at the recording limit. A recording that reaches the cap keeps
/// everything said until then; only audio after the cap is dropped.
@Suite("Recording limit")
struct RecordingLimitTests {
    private let rate = 16_000.0

    private func second(_ value: Float) -> [Float] { Array(repeating: value, count: 16_000) }

    @Test("Reaching the limit keeps every sample recorded until then")
    func keepsAudioAtLimit() {
        var buffer = RecordingBuffer(maxDuration: 3, sampleRate: rate)
        let first = buffer.append(second(0.1))
        let second2 = buffer.append(second(0.2))
        let third = buffer.append(second(0.3))
        #expect(!first && !second2)
        #expect(third, "The third second reaches the 3-second cap")
        let samples = buffer.take()
        #expect(samples.count == 48_000)
        #expect(samples.first == 0.1 && samples.last == 0.3)
    }

    @Test("Audio after the limit is dropped, and the limit is reported once")
    func dropsOnlyLaterAudio() {
        var buffer = RecordingBuffer(maxDuration: 1, sampleRate: rate)
        let reached = buffer.append(second(0.1) + [0.9, 0.9])
        let again = buffer.append(second(0.5))
        #expect(reached, "Frames past the cap are cut at the cap")
        #expect(!again, "Already at the cap: no second report")
        #expect(buffer.reachedLimit)
        #expect(buffer.take() == second(0.1))
    }

    @Test("Taking the samples starts the next recording empty")
    func takeResets() {
        var buffer = RecordingBuffer(maxDuration: 1, sampleRate: rate)
        buffer.append(second(0.1))
        _ = buffer.take()
        #expect(!buffer.reachedLimit)
        #expect(buffer.take().isEmpty)
        let reached = buffer.append([0.2])
        #expect(!reached)
    }

    @Test("The limit is two minutes and is named in words")
    func twoMinutes() {
        #expect(AudioRecorder.maxDurationSeconds == 120)
        #expect(AudioRecorder.limitDescription.contains("2"))
    }

    @Test("A hands-free dictation records for up to ten minutes")
    func handsFreeTenMinutes() {
        #expect(AudioRecorder.handsFreeMaxDurationSeconds == 600)
        #expect(AudioRecorder.describe(limit: 600).contains("10"))
        #expect(AudioRecorder.describe(limit: 30).contains("30"))
    }

    @Test("Turning hands-free mid-recording raises the cap and keeps every sample")
    func raiseKeepsAudio() {
        var buffer = RecordingBuffer(maxDuration: 2, sampleRate: rate)
        buffer.append(second(0.1))
        buffer.raiseLimit(to: 4)
        #expect(buffer.maxDuration == 4)
        let pastOldCap = buffer.append(second(0.2) + second(0.3))
        #expect(!pastOldCap, "Three seconds no longer reach the cap")
        let reached = buffer.append(second(0.4) + second(0.5))
        #expect(reached)
        let samples = buffer.take()
        #expect(samples.count == 64_000, "Four seconds, nothing before the switch lost")
        #expect(samples.first == 0.1 && samples.last == 0.4)
    }

    @Test("The cap never shrinks, and a finished recording stays finished")
    func raiseIsOneWay() {
        var buffer = RecordingBuffer(maxDuration: 2, sampleRate: rate)
        buffer.raiseLimit(to: 1)
        #expect(buffer.maxDuration == 2)
        buffer.append(second(0.1) + second(0.2))
        buffer.raiseLimit(to: 10)
        #expect(buffer.reachedLimit)
        #expect(buffer.maxDuration == 2, "Audio after the cap was already dropped")
    }

    @Test("Ten minutes of recording stays one bounded buffer: 9.6 million samples")
    func tenMinutesInMemory() {
        var buffer = RecordingBuffer(maxDuration: AudioRecorder.handsFreeMaxDurationSeconds, sampleRate: rate)
        let minute = [Float](repeating: 0.01, count: 960_000)
        for _ in 0 ..< 10 { buffer.append(minute) }
        #expect(buffer.reachedLimit)
        #expect(buffer.samples.count == 9_600_000)
        let again = buffer.append(minute)
        #expect(!again, "Nothing is added past the cap")
        #expect(buffer.samples.count == 9_600_000)
    }
}

/// DR-003: the HUD clock counts minutes and shows the time left near the cap.
@Suite("HUD timecode")
struct HUDTimecodeTests {
    @Test("Elapsed time reads as minutes and seconds")
    func elapsed() {
        #expect(HUDTimecode.elapsed(9) == "0:09")
        #expect(HUDTimecode.elapsed(75) == "1:15", "Before this fix 75 s read 0:75")
        #expect(HUDTimecode.elapsed(600) == "10:00")
    }

    @Test("The last 30 seconds show the time left")
    func remaining() {
        #expect(HUDTimecode.label(seconds: 60, limit: 120) == "1:00")
        #expect(HUDTimecode.label(seconds: 95, limit: 120) == "0:25 left")
        #expect(HUDTimecode.isNearLimit(seconds: 95, limit: 120))
        #expect(!HUDTimecode.isNearLimit(seconds: 60, limit: 600))
        #expect(HUDTimecode.label(seconds: 590, limit: 600) == "0:10 left")
        #expect(HUDTimecode.label(seconds: 12, limit: nil) == "0:12")
    }
}
