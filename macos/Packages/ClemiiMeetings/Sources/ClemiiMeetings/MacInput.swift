import CoreAudio
import Foundation

public enum MeetingRecorderError: Error, Equatable {
    /// Which step Core Audio refused, and its number.
    case sound(String, OSStatus)
}

/// The microphone and everything the Mac plays, as one device made for the recording. Both arrive
/// in the same callback on the same clock, so they cannot drift apart in a long meeting. The call
/// stays as loud as it was: Apple's voice processing is left out because it turns it down.
final class MacInput: MeetingInput, @unchecked Sendable {
    private(set) var rate = 0.0
    private let ring: SoundRing
    private let microphone: AudioObjectID, speaker: AudioObjectID
    private var tap = AudioObjectID(kAudioObjectUnknown), device = AudioObjectID(kAudioObjectUnknown), callback: AudioDeviceIOProcID?

    static let now: @Sendable () -> Double = { seconds(mach_absolute_time()) }
    private static func seconds(_ host: UInt64) -> Double { Double(AudioConvertHostTimeToNanos(host)) / 1e9 }

    init() throws {
        microphone = Self.device(kAudioHardwarePropertyDefaultInputDevice)
        speaker = Self.device(kAudioHardwarePropertyDefaultOutputDevice)
        // Eight seconds at the highest usual rate: enough for a busy Mac.
        ring = SoundRing(capacity: 8 * 96_000)
        do { try begin() } catch { close(); throw error }
    }
    deinit { close() }

    var start: Double? { ring.start }
    func read() -> [SIMD2<Float>] { ring.read() }

    var isCurrent: Bool {
        microphone == Self.device(kAudioHardwarePropertyDefaultInputDevice)
            && speaker == Self.device(kAudioHardwarePropertyDefaultOutputDevice)
            && Self.value(device, kAudioDevicePropertyNominalSampleRate, 0.0) == rate
            && Self.value(device, kAudioDevicePropertyDeviceIsAlive, UInt32(0)) == 1
    }

    func close() {
        if let callback {
            AudioDeviceStop(device, callback)
            AudioDeviceDestroyIOProcID(device, callback)
        }
        callback = nil
        if device != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(device) }
        if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap) }
        (device, tap) = (AudioObjectID(kAudioObjectUnknown), AudioObjectID(kAudioObjectUnknown))
    }

    private func begin() throws {
        // clemii's own sounds do not belong into the meeting.
        let own = Self.process(getpid())
        let what = CATapDescription(stereoGlobalTapButExcludeProcesses: own == kAudioObjectUnknown ? [] : [own])
        what.isPrivate = true
        what.muteBehavior = .unmuted
        try check("tap", AudioHardwareCreateProcessTap(what, &tap))

        var parts: [String: Any] = [
            kAudioAggregateDeviceNameKey: "clemii meeting", kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceIsPrivateKey: true, kAudioAggregateDeviceTapAutoStartKey: false,
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: what.uuid.uuidString, kAudioSubTapDriftCompensationKey: true]],
        ]
        // A Mac without a microphone still records the call.
        var channels = 0
        if microphone != kAudioObjectUnknown {
            let uid = Self.value(microphone, kAudioDevicePropertyDeviceUID, "" as CFString) as String
            parts[kAudioAggregateDeviceMainSubDeviceKey] = uid
            parts[kAudioAggregateDeviceSubDeviceListKey] = [[kAudioSubDeviceUIDKey: uid]]
            channels = Self.inputs(microphone)
        }
        try check("device", AudioHardwareCreateAggregateDevice(parts as CFDictionary, &device))
        rate = Self.value(device, kAudioDevicePropertyNominalSampleRate, 0.0)
        guard rate > 0 else { throw MeetingRecorderError.sound("rate", kAudioHardwareUnspecifiedError) }

        // The channels of the microphone come first, the tap last.
        try check("callback", AudioDeviceCreateIOProcIDWithBlock(&callback, device, nil) { [ring] _, input, time, _, _ in
            let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
            var total = 0, count = Int.max
            for buffer in buffers where buffer.mNumberChannels > 0 {
                total += Int(buffer.mNumberChannels)
                count = min(count, Int(buffer.mDataByteSize) / 4 / Int(buffer.mNumberChannels))
            }
            guard total > channels, count < Int.max else { return }
            // One voice on one input of many must not vanish in an average.
            let microphoneShare = 1 / Float(max(1, min(2, channels))), callShare = 1 / Float(total - channels)
            ring.write(sample: time.pointee.mSampleTime, seconds: Self.seconds(time.pointee.mHostTime), count: count) { frame in
                var mine: Float = 0, theirs: Float = 0, channel = 0
                for buffer in buffers {
                    let width = Int(buffer.mNumberChannels)
                    if let data = buffer.mData?.assumingMemoryBound(to: Float.self) {
                        for part in 0..<width {
                            let value = data[frame * width + part]
                            if channel + part < channels { mine += value } else { theirs += value }
                        }
                    }
                    channel += width
                }
                return SIMD2(mine * microphoneShare, theirs * callShare)
            }
        })
        try check("start", AudioDeviceStart(device, callback))
    }

    private func check(_ step: String, _ status: OSStatus) throws {
        if status != noErr { throw MeetingRecorderError.sound(step, status) }
    }

    // MARK: Questions to Core Audio

    private static func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }
    private static func value<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ other: T) -> T {
        var address = address(selector), size = UInt32(MemoryLayout<T>.size), value = other
        let status = withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(object, &address, 0, nil, &size, $0) }
        return status == noErr ? value : other
    }
    private static func device(_ selector: AudioObjectPropertySelector) -> AudioObjectID {
        value(AudioObjectID(kAudioObjectSystemObject), selector, AudioObjectID(kAudioObjectUnknown))
    }
    private static func process(_ pid: pid_t) -> AudioObjectID {
        var address = address(kAudioHardwarePropertyTranslatePIDToProcessObject), pid = pid
        var size = UInt32(MemoryLayout<AudioObjectID>.size), object = AudioObjectID(kAudioObjectUnknown)
        AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, UInt32(MemoryLayout<pid_t>.size), &pid, &size, &object)
        return object
    }
    private static func inputs(_ device: AudioObjectID) -> Int {
        var address = address(kAudioDevicePropertyStreamConfiguration, kAudioObjectPropertyScopeInput), size = UInt32(0)
        guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &size) == noErr, size > 0 else { return 0 }
        let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: 16)
        defer { raw.deallocate() }
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, raw) == noErr else { return 0 }
        return UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self)).reduce(0) { $0 + Int($1.mNumberChannels) }
    }
}
