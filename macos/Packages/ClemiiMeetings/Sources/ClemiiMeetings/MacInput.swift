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
    private let microphone: AudioObjectID, speaker: AudioObjectID, isStandard: Bool
    private var lastLook = now()
    /// How many channels the microphone had when it was opened.
    private var channels = 0
    /// Only the built-in microphone does this: one channel becomes the three raw ones.
    var isQuiet: Bool { channels == 3 && Sound.value(microphone, kAudioDevicePropertyTransportType, UInt32(0)) == kAudioDeviceTransportTypeBuiltIn }
    private var tap = AudioObjectID(kAudioObjectUnknown), device = AudioObjectID(kAudioObjectUnknown), callback: AudioDeviceIOProcID?

    static let now: @Sendable () -> Double = { seconds(mach_absolute_time()) }
    private static func seconds(_ host: UInt64) -> Double { Double(AudioConvertHostTimeToNanos(host)) / 1e9 }

    init() throws {
        let standard = Sound.device(kAudioHardwarePropertyDefaultInputDevice)
        microphone = MicrophoneUse.choose(standard: standard, used: MicrophoneUse.all().flatMap(\.microphones), current: nil, wasStandard: true)
        isStandard = microphone == standard
        speaker = Sound.device(kAudioHardwarePropertyDefaultOutputDevice)
        // Eight seconds at the highest usual rate: enough for a busy Mac.
        ring = SoundRing(capacity: 8 * 96_000)
        do { try begin() } catch { close(); throw error }
    }
    deinit { close() }

    var start: Double? { ring.start }
    func read() -> [SIMD2<Float>] { ring.read() }

    var isCurrent: Bool {
        // A call that begins or ends changes the channels of the built-in microphone.
        guard speaker == Sound.device(kAudioHardwarePropertyDefaultOutputDevice),
              microphone == kAudioObjectUnknown || Sound.inputs(microphone) == channels,
              Sound.value(device, kAudioDevicePropertyNominalSampleRate, 0.0) == rate, Sound.isAlive(device) else { return false }
        // Asking about every program takes a few milliseconds: every two seconds is enough.
        guard Self.now() - lastLook > 2 else { return true }
        lastLook = Self.now()
        return microphone == MicrophoneUse.choose(
            standard: Sound.device(kAudioHardwarePropertyDefaultInputDevice), used: MicrophoneUse.all().flatMap(\.microphones),
            current: Sound.isAlive(microphone) ? microphone : nil, wasStandard: isStandard)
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
        let own = Sound.process(getpid())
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
        if microphone != kAudioObjectUnknown {
            let uid = Sound.value(microphone, kAudioDevicePropertyDeviceUID, "" as CFString) as String
            parts[kAudioAggregateDeviceMainSubDeviceKey] = uid
            parts[kAudioAggregateDeviceSubDeviceListKey] = [[kAudioSubDeviceUIDKey: uid]]
            channels = Sound.inputs(microphone)
        }
        try check("device", AudioHardwareCreateAggregateDevice(parts as CFDictionary, &device))
        rate = Sound.value(device, kAudioDevicePropertyNominalSampleRate, 0.0)
        guard rate > 0 else { throw MeetingRecorderError.sound("rate", kAudioHardwareUnspecifiedError) }

        // The channels of the microphone come first, the tap last.
        try check("callback", AudioDeviceCreateIOProcIDWithBlock(&callback, device, nil) { [ring, channels] _, input, time, _, _ in
            let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
            var total = 0, count = Int.max
            for buffer in buffers where buffer.mNumberChannels > 0 {
                total += Int(buffer.mNumberChannels)
                count = min(count, Int(buffer.mDataByteSize) / 4 / Int(buffer.mNumberChannels))
            }
            // The tap has two. Anything else means that the devices changed: until they are opened again,
            // a microphone must not be taken for the call.
            guard total == channels + 2, count < Int.max else { return }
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
}
