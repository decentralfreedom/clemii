import AVFoundation

/// Where the sound comes from: the Mac, or a test.
protocol MeetingInput: AnyObject, Sendable {
    var rate: Double { get }
    /// When the first frame was heard, on the clock of the recorder; nil before it.
    var start: Double? { get }
    /// False once the devices are no longer the ones in use, such as after putting in AirPods.
    var isCurrent: Bool { get }
    /// A call has taken the microphone for itself and what arrives here is far too quiet.
    var isQuiet: Bool { get }
    /// Microphone and call, frame by frame, everything since the last time.
    func read() -> [SIMD2<Float>]
    func close()
}
extension MeetingInput {
    var isQuiet: Bool { false }
}

/// Records a meeting into its folder: what the microphone hears and what the Mac plays, as two
/// files that begin together and stay together. It goes on through changed or lost devices; the
/// time in between is silence, so every later word keeps its place.
public actor MeetingRecorder {
    public static let microphone = "microphone.caf", call = "call.caf"

    public struct Status: Equatable, Sendable {
        public var seconds = 0.0
        /// Whether anything but complete silence ever came. macOS gives silence, not an error, when
        /// the permission is missing.
        public var microphoneHeard = false, callHeard = false
        /// No device delivers sound right now; it is being tried again.
        public var isInterrupted = false
        /// Nothing more can be written, most likely because the disk is full. What was recorded is kept.
        public var isFull = false
        /// Stopped for a while by the person: no device is open, and the time in between is left out.
        public var isPaused = false
    }

    public private(set) var status = Status()
    private var voice = QuietVoice()
    private let files: [TrackFile], open: @Sendable () throws -> any MeetingInput, now: @Sendable () -> Double
    private let queue = DispatchSerialQueue(label: "com.clemii.meeting-recorder", qos: .userInitiated)
    public nonisolated var unownedExecutor: UnownedSerialExecutor { queue.asUnownedSerialExecutor() }

    private var input: (any MeetingInput)?, converter: AVAudioConverter?
    private var origin: Double?, placed = false, joins = false
    /// How loud each tenth of a second was, for the last few seconds: the microphone and the call.
    public private(set) var levels: [SIMD2<Float>] = []
    /// How many there have been in all, so a picture of them can glide.
    public private(set) var levelCount = 0
    private var tenth = SIMD2<Float>.zero, tenthCount = 0
    private var lastSound = 0.0, lastTry = 0.0, lastFlush = 0.0
    private var loop: Task<Void, Never>?, activity: (any NSObjectProtocol)?

    /// `folder` must exist. Nothing is recorded before `start`.
    public init(folder: URL) throws {
        try self.init(folder: folder, now: MacInput.now) { try MacInput() }
    }

    init(folder: URL, now: @escaping @Sendable () -> Double, open: @escaping @Sendable () throws -> any MeetingInput) throws {
        files = try [Self.microphone, Self.call].map { try TrackFile(folder.appending(path: $0)) }
        self.open = open
        self.now = now
    }

    /// Throws if there is no sound to be had at all; later failures only interrupt.
    public func start() throws {
        guard loop == nil else { return }
        try begin()
        activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleSystemSleepDisabled], reason: "Recording a meeting")
        loop = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                await self?.step()
            }
        }
    }

    /// Lets go of the microphone and the call. What comes later follows without a gap in both files.
    public func pause() {
        guard !status.isPaused, !status.isFull else { return }
        if input != nil { take(); end() }
        (status.isPaused, status.isInterrupted) = (true, false)
        (tenth, tenthCount) = (.zero, 0)
        for file in files { try? file.flush() }
    }

    public func resume() {
        guard status.isPaused else { return }
        (status.isPaused, joins) = (false, true)
        // Without a device it is tried again every second, as after a lost one.
        do { try begin() } catch { status.isInterrupted = true }
    }

    /// Writes what is still on its way, closes both files and gives the length in seconds.
    @discardableResult
    public func stop() -> Double {
        loop?.cancel()
        loop = nil
        if input != nil { take(); end() }
        for file in files { try? file.flush(); file.close() }
        if let activity { ProcessInfo.processInfo.endActivity(activity) }
        activity = nil
        return status.seconds
    }

    func begin() throws {
        let time = now()
        (lastTry, lastSound, placed) = (time, time, false)
        let input = try open()
        let from = AVAudioFormat(standardFormatWithSampleRate: input.rate, channels: 2)!
        // One converter for both tracks: they cannot come out with different lengths.
        converter = AVAudioConverter(from: from, to: AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: TrackFile.rate, channels: 2, interleaved: true)!)
        self.input = input
    }

    func step() {
        guard !status.isFull, !status.isPaused else { return }
        let time = now()
        if let input {
            take()
            if !input.isCurrent || time - lastSound > 2 { end() }
        }
        if input == nil, !status.isFull, time - lastTry >= 1 || !status.isInterrupted {
            status.isInterrupted = true
            try? begin()
        }
        if time - lastFlush > 4 {
            lastFlush = time
            for file in files { try? file.flush() }
        }
    }

    private func take() {
        guard let input else { return }
        var frames = input.read()
        guard !frames.isEmpty, let start = input.start else { return }
        lastSound = now()
        status.isInterrupted = false
        if !placed {
            // After a change of devices the sound goes where it belongs in time.
            placed = true
            if origin == nil || joins { origin = start - Double(files[0].frames) / TrackFile.rate }
            joins = false
            silence(until: Int((start - origin!) * TrackFile.rate))
        }
        if !status.microphoneHeard { status.microphoneHeard = frames.contains { $0.x != 0 } }
        if !status.callHeard { status.callHeard = frames.contains { $0.y != 0 } }
        if input.isQuiet { voice.lift(&frames, rate: input.rate) }
        measure(frames, rate: input.rate)
        convert(frames)
    }

    private func measure(_ frames: [SIMD2<Float>], rate: Double) {
        for frame in frames {
            tenth += frame * frame
            tenthCount += 1
            if tenthCount >= Int(rate / 10) {
                levels.append((tenth / Float(tenthCount)).squareRoot())
                levelCount += 1
                (tenth, tenthCount) = (.zero, 0)
            }
        }
        if levels.count > 60 { levels.removeFirst(levels.count - 60) }
    }

    private func end() {
        if placed { convert(nil) }
        input?.close()
        input = nil
    }

    /// `nil` gets the last few frames out of the converter.
    private func convert(_ frames: [SIMD2<Float>]?) {
        guard let converter else { return }
        var source: AVAudioPCMBuffer?
        if let frames, let buffer = AVAudioPCMBuffer(pcmFormat: converter.inputFormat, frameCapacity: AVAudioFrameCount(frames.count)) {
            for (index, frame) in frames.enumerated() {
                buffer.floatChannelData![0][index] = frame.x
                buffer.floatChannelData![1][index] = frame.y
            }
            buffer.frameLength = AVAudioFrameCount(frames.count)
            source = buffer
        }
        let last = frames == nil
        while true {
            guard let out = AVAudioPCMBuffer(pcmFormat: converter.outputFormat, frameCapacity: 16_000) else { return }
            nonisolated(unsafe) var next = source
            source = nil
            let result = converter.convert(to: out, error: nil) { _, state in
                defer { next = nil }
                state.pointee = next != nil ? .haveData : last ? .endOfStream : .noDataNow
                return next
            }
            let count = Int(out.frameLength), data = out.int16ChannelData![0]
            write([0, 1].map { track in (0..<count).map { data[2 * $0 + track] } })
            source = next
            if result != .haveData || count == 0 { return }
        }
    }

    private func silence(until frame: Int) {
        while files[0].frames < frame, !status.isFull {
            let part = [Int16](repeating: 0, count: min(160_000, frame - files[0].frames))
            write([part, part])
        }
    }

    private func write(_ tracks: [[Int16]]) {
        guard !status.isFull else { return }
        do { for (file, samples) in zip(files, tracks) { try file.write(samples) } } catch {
            status.isFull = true
            input?.close()
            input = nil
        }
        status.seconds = Double(files[0].frames) / TrackFile.rate
    }
}
