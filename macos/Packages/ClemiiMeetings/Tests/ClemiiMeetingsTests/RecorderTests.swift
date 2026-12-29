import AVFoundation
import Foundation
import Synchronization
import Testing
@testable import ClemiiMeetings

/// A Mac without sound: the test turns the clock, plugs devices and speaks.
private final class Desk: @unchecked Sendable {
    let lock = NSLock()
    var time = 100.0, rate = 48_000.0, works = true, opened: [Device] = []
    func now() -> Double { lock.withLock { time } }
    func open() throws -> any MeetingInput {
        try lock.withLock {
            guard works else { throw MeetingRecorderError.sound("test", -1) }
            opened.append(Device(rate))
            return opened.last!
        }
    }
    var device: Device { opened.last! }
}
private final class Device: MeetingInput, @unchecked Sendable {
    let rate: Double, ring = SoundRing(capacity: 8 * 96_000)
    var isCurrent = true, closed = false, sample = 5_000.0
    init(_ rate: Double) { self.rate = rate }
    var start: Double? { ring.start }
    func read() -> [SIMD2<Float>] { ring.read() }
    func close() { closed = true }
}

private final class Flag: Sendable { let value = Atomic(false) }

@Suite("Recording a meeting")
struct RecorderTests {
    private let desk = Desk()
    private let folder = FileManager.default.temporaryDirectory.appending(path: "recorder-\(UUID().uuidString)")

    private func recorder() throws -> MeetingRecorder {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return try MeetingRecorder(folder: folder, now: desk.now, open: desk.open)
    }
    /// `seconds` of sound in callbacks of 512 frames; the recorder looks every 0.2 seconds.
    private func hear(_ recorder: MeetingRecorder, _ seconds: Double, microphone: Float = 0.25, call: Float = 0.5) async {
        let device = desk.device
        var left = Int((seconds * device.rate).rounded()), since = 0.0
        while left > 0 {
            let count = min(512, left), begin = desk.time
            device.ring.write(sample: device.sample, seconds: begin, count: count) { _ in SIMD2(microphone, call) }
            device.sample += Double(count)
            desk.time += Double(count) / device.rate
            since += Double(count) / device.rate
            left -= count
            if since >= 0.2 { await recorder.step(); since = 0 }
        }
        await recorder.step()
    }
    private func samples(_ name: String) throws -> [Float] {
        let file = try AVAudioFile(forReading: folder.appending(path: name))
        let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))!
        try file.read(into: buffer)
        return Array(UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength)))
    }
    private func level(_ samples: [Float], at second: Double) -> Float { samples[Int(second * 16_000)] }

    @Test("Two files of one length, the microphone in one and the call in the other")
    func tracks() async throws {
        let recorder = try recorder()
        try await recorder.begin()
        await hear(recorder, 3)
        let seconds = await recorder.stop()
        let mine = try samples(MeetingRecorder.microphone), theirs = try samples(MeetingRecorder.call)
        #expect(abs(seconds - 3) < 0.01)
        #expect(mine.count == theirs.count && mine.count == Int(seconds * 16_000))
        #expect(abs(level(mine, at: 1.5) - 0.25) < 0.01 && abs(level(theirs, at: 1.5) - 0.5) < 0.01)
        let status = await recorder.status
        #expect(status.microphoneHeard && status.callHeard)
        #expect(desk.device.closed)
    }

    @Test("A file can be opened while it is still being written, as after a crash")
    func unfinished() async throws {
        let recorder = try recorder()
        try await recorder.begin()
        await hear(recorder, 5)
        #expect(try samples(MeetingRecorder.call).count > 4 * 16_000)
        let seconds = try await AVURLAsset(url: folder.appending(path: MeetingRecorder.call)).load(.duration).seconds
        #expect(abs(seconds - 5) < 0.3)
        // Cut off in the middle of a sample.
        let copy = folder.appending(path: "cut.caf")
        try Data(contentsOf: folder.appending(path: MeetingRecorder.call)).dropLast(1).write(to: copy)
        #expect(try AVAudioFile(forReading: copy).length > 4 * 16_000)
        await recorder.stop()
    }

    @Test("New headphones with another rate: the recording goes on and every word keeps its place")
    func deviceChange() async throws {
        let recorder = try recorder()
        try await recorder.begin()
        await hear(recorder, 2)
        desk.device.isCurrent = false
        desk.rate = 24_000
        await recorder.step()
        #expect(desk.opened.count == 2 && desk.opened[0].closed)
        #expect(await recorder.status.isInterrupted)
        desk.time += 1.5  // the new device needs a moment
        await hear(recorder, 2, call: 0.75)
        #expect(await !recorder.status.isInterrupted)
        #expect(abs(await recorder.stop() - 5.5) < 0.02)
        let theirs = try samples(MeetingRecorder.call)
        #expect(try samples(MeetingRecorder.microphone).count == theirs.count)
        #expect(abs(level(theirs, at: 1) - 0.5) < 0.01 && level(theirs, at: 2.7) == 0 && abs(level(theirs, at: 4.5) - 0.75) < 0.01)
    }

    @Test("Sound that stops coming is noticed, and tried again until it is back")
    func stall() async throws {
        let recorder = try recorder()
        try await recorder.begin()
        await hear(recorder, 1)
        desk.works = false
        for _ in 0..<50 { desk.time += 0.2; await recorder.step() }
        #expect(await recorder.status.isInterrupted)
        #expect(desk.opened.count == 1 && desk.device.closed)
        desk.works = true
        for _ in 0..<6 { desk.time += 0.2; await recorder.step() }
        #expect(desk.opened.count == 2)
        let back = desk.time - 100
        await hear(recorder, 1)
        #expect(abs(await recorder.stop() - back - 1) < 0.02)
        #expect(abs(level(try samples(MeetingRecorder.call), at: back + 0.5) - 0.5) < 0.01)
    }

    @Test("Stopping while no device is there keeps what was recorded")
    func stopInterrupted() async throws {
        let recorder = try recorder()
        try await recorder.begin()
        await hear(recorder, 1)
        desk.works = false
        desk.device.isCurrent = false
        await recorder.step()
        #expect(abs(await recorder.stop() - 1) < 0.01)
        #expect(try samples(MeetingRecorder.call).count == 16_000)
    }

    @Test("A pause lets go of the devices and is left out of both files")
    func pause() async throws {
        let recorder = try recorder()
        try await recorder.begin()
        await hear(recorder, 1)
        #expect(await recorder.levels.count == 10)
        await recorder.pause()
        #expect(desk.device.closed)
        for _ in 0..<50 { desk.time += 0.2; await recorder.step() }
        #expect(desk.opened.count == 1)
        let status = await recorder.status
        #expect(status.isPaused && !status.isInterrupted)
        // Other headphones since, and they come a moment late.
        desk.rate = 24_000
        desk.works = false
        await recorder.resume()
        #expect(await recorder.status.isInterrupted)
        desk.works = true
        for _ in 0..<6 { desk.time += 0.2; await recorder.step() }
        await hear(recorder, 1, call: 0.75)
        await recorder.pause()
        #expect(abs(await recorder.stop() - 2) < 0.02)
        let theirs = try samples(MeetingRecorder.call)
        #expect(try samples(MeetingRecorder.microphone).count == theirs.count)
        #expect(abs(level(theirs, at: 0.5) - 0.5) < 0.01 && abs(level(theirs, at: 1.5) - 0.75) < 0.01)
    }

    @Test("Without permission macOS gives silence; the recorder says so")
    func silent() async throws {
        let recorder = try recorder()
        try await recorder.begin()
        await hear(recorder, 1, call: 0)
        #expect(await recorder.status.microphoneHeard)
        #expect(await !recorder.status.callHeard)
        await recorder.stop()
    }

    /// Three hours were run once in the same way (2026-12-28): exact as well, but 100 seconds long.
    @Test("Two minutes at an odd rate: both files end together and on time")
    func long() async throws {
        desk.rate = 44_100
        let recorder = try recorder()
        try await recorder.begin()
        await hear(recorder, 120)
        #expect(abs(await recorder.stop() - 120) < 0.0002)
        let sizes = try [MeetingRecorder.microphone, MeetingRecorder.call].map { try FileManager.default.attributesOfItem(atPath: folder.appending(path: $0).path)[.size] as! Int }
        #expect(sizes[0] == sizes[1])
        try FileManager.default.removeItem(at: folder)
    }

    @Test("The ring: skipped callbacks and a late reader become silence, never a shift")
    func ring() {
        let ring = SoundRing(capacity: 100)
        func write(_ sample: Double, _ count: Int, _ value: Float) { ring.write(sample: sample, seconds: 7, count: count) { _ in SIMD2(value, value) } }
        #expect(ring.start == nil)
        write(1_000, 10, 1)
        write(1_020, 10, 2)  // one callback of 10 was skipped
        #expect(ring.start == 7)
        #expect(ring.read().map(\.x) == [Float](repeating: 1, count: 10) + [Float](repeating: 0, count: 10) + [Float](repeating: 2, count: 10))
        write(1_030, 90, 3)
        write(1_120, 20, 4)  // no room
        #expect(ring.read().count == 90)
        write(1_140, 10, 5)
        #expect(ring.read().map(\.x) == [Float](repeating: 0, count: 20) + [Float](repeating: 5, count: 10))
        write(10_000, 10, 6)  // longer than the whole ring
        #expect(ring.read().count == 100)
        write(3, 10, 7)  // the device counts from the start again
        #expect(ring.read().map(\.x) == [Float](repeating: 7, count: 10))
    }

    @Test("The ring between two threads loses and mixes up nothing")
    func threads() async {
        let ring = SoundRing(capacity: 4_096), total = 2_000_000
        let done = Flag()
        await withTaskGroup(of: Void.self) { group in
            group.addTask {
                var at = 0
                while at < total {
                    let from = at
                    ring.write(sample: Double(at), seconds: 1, count: 100) { SIMD2(Float(from + $0), Float(from + $0)) }
                    at += 100
                }
                done.value.store(true, ordering: .releasing)
            }
            group.addTask {
                var at = 0, wrong = 0, last = false
                while !last {
                    last = done.value.load(ordering: .acquiring)
                    for frame in ring.read() { if frame.x != 0, frame.x != Float(at) || frame.y != frame.x { wrong += 1 }; at += 1 }
                }
                #expect(wrong == 0)
            }
        }
    }

    @Test("A meeting is on disk from the first moment, and one that was cut off is completed")
    func session() async throws {
        let root = folder.appending(path: "meetings"), store = MeetingStore(root: root)
        let make: (URL) throws -> MeetingRecorder = { try MeetingRecorder(folder: $0, now: desk.now, open: desk.open) }
        let session = try await MeetingSession.start(title: "Planning", in: store, recorder: make)
        await hear(session.recorder, 2)
        #expect(await store.list().map(\.title) == ["Planning"])
        // Running: not touched. The lock is per open file, so this holds inside one process too.
        #expect(await MeetingSession.recover(in: store).isEmpty)
        let document = try await session.stop()
        #expect(abs(document.seconds - 2) < 0.01)
        #expect(await MeetingSession.recover(in: store).isEmpty)

        let entry = try #require(await store.list().first)
        #expect(try FileManager.default.contentsOfDirectory(atPath: entry.folder.path).sorted() == [".unwritten", "Meeting.md", "call.caf", "meeting.json", "microphone.caf"])
        // As a crash leaves it: length unknown, the mark still there, nobody holding it.
        var cut = document
        cut.seconds = 0
        try await store.save(cut)
        try Data().write(to: entry.folder.appending(path: ".recording"))
        #expect(await MeetingSession.recover(in: store) == [document.id])
        #expect(abs(try await store.open(document.id).seconds - 2) < 0.01)
        #expect(await MeetingSession.recover(in: store).isEmpty)
    }

    @Test("If recording cannot start, no empty meeting stays behind")
    func noDevice() async throws {
        let root = folder.appending(path: "meetings"), store = MeetingStore(root: root)
        desk.works = false
        await #expect(throws: MeetingRecorderError.self) {
            try await MeetingSession.start(title: "Planning", in: store) { try MeetingRecorder(folder: $0, now: desk.now, open: desk.open) }
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: root.path).isEmpty)
    }

    /// By hand: CLEMII_CRASH_TEST=<folder> records until the process is killed; run again to recover.
    @Test("Killed in the middle", .enabled(if: ProcessInfo.processInfo.environment["CLEMII_CRASH_TEST"] != nil))
    func killed() async throws {
        let store = MeetingStore(root: URL(filePath: ProcessInfo.processInfo.environment["CLEMII_CRASH_TEST"]!))
        if let entry = await store.list().first {
            #expect(await MeetingSession.recover(in: store) == [entry.id])
            let length = try AVAudioFile(forReading: entry.folder.appending(path: MeetingRecorder.call)).length
            print("RECOVERED \(try await store.open(entry.id).seconds) s, readable \(Double(length) / 16_000) s")
            return
        }
        desk.time = MacInput.now()
        let session = try await MeetingSession.start(title: "Crash", in: store) { try MeetingRecorder(folder: $0, now: MacInput.now, open: desk.open) }
        let device = desk.device, begin = MacInput.now()
        while true {
            device.ring.write(sample: device.sample, seconds: MacInput.now(), count: 480) { _ in SIMD2(0.1, 0.2) }
            device.sample += 480
            print("SPOKEN \(MacInput.now() - begin)")
            try await Task.sleep(for: .milliseconds(10))
            _ = session
        }
    }
}
