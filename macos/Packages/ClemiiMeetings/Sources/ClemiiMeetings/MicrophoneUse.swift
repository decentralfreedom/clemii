import CoreAudio
import Foundation

/// Who is listening to which microphone right now, as macOS reports it. Needs no permission.
struct MicrophoneUse: Equatable, Sendable {
    let pid: pid_t
    let bundleID: String
    let microphones: [AudioObjectID]

    /// Every other program that listens. clemii's own listening says nothing about a call.
    static func all() -> [MicrophoneUse] {
        Sound.list(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyProcessObjectList).compactMap { process in
            guard Sound.value(process, kAudioProcessPropertyIsRunningInput, UInt32(0)) == 1 else { return nil }
            let pid = Sound.value(process, kAudioProcessPropertyPID, pid_t(-1))
            guard pid != getpid() else { return nil }
            // A program that also plays names its loudspeaker here too, and programs build devices of
            // their own out of others. Neither is a microphone to record from.
            let microphones = Sound.list(process, kAudioProcessPropertyDevices, kAudioObjectPropertyScopeInput).filter {
                let kind = Sound.value($0, kAudioDevicePropertyTransportType, UInt32(0))
                return kind != kAudioDeviceTransportTypeAggregate && kind != kAudioDeviceTransportTypeAutoAggregate
                    && kind != kAudioDeviceTransportTypeVirtual && Sound.inputs($0) > 0
            }
            return MicrophoneUse(pid: pid, bundleID: Sound.string(process, kAudioProcessPropertyBundleID), microphones: microphones)
        }
    }

    /// The microphone to record: the one the call listens to, which need not be the one chosen in
    /// System Settings.
    /// - Parameters:
    ///   - used: what other programs listen to.
    ///   - current: the one being recorded, if it still works.
    ///   - wasStandard: `current` was the one of System Settings when it was opened.
    static func choose(standard: AudioObjectID, used: [AudioObjectID], current: AudioObjectID?, wasStandard: Bool) -> AudioObjectID {
        // A second program, such as dictation, does not pull the recording off the call.
        if let current, used.contains(current) { return current }
        // Calls let go of the microphone when muted: stay. Without a call, follow System Settings.
        if used.isEmpty { return wasStandard ? standard : current ?? standard }
        return used.contains(standard) ? standard : used[0]
    }
}

/// Questions to Core Audio.
enum Sound {
    static func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }

    static func value<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ other: T) -> T {
        var address = address(selector), size = UInt32(MemoryLayout<T>.size), value = other
        let status = withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(object, &address, 0, nil, &size, $0) }
        return status == noErr ? value : other
    }

    static func string(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String {
        var address = address(selector), size = UInt32(MemoryLayout<CFString?>.size), text: Unmanaged<CFString>?
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &text) == noErr else { return "" }
        return text?.takeRetainedValue() as String? ?? ""
    }

    static func list(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> [AudioObjectID] {
        var address = address(selector, scope), size = UInt32(0)
        guard AudioObjectGetPropertyDataSize(object, &address, 0, nil, &size) == noErr, size > 0 else { return [] }
        var items = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &items) == noErr else { return [] }
        // Fewer than announced if one has gone in between.
        return Array(items.prefix(Int(size) / MemoryLayout<AudioObjectID>.size))
    }

    static func device(_ selector: AudioObjectPropertySelector) -> AudioObjectID {
        value(AudioObjectID(kAudioObjectSystemObject), selector, AudioObjectID(kAudioObjectUnknown))
    }

    static func isAlive(_ device: AudioObjectID) -> Bool { value(device, kAudioDevicePropertyDeviceIsAlive, UInt32(0)) == 1 }

    static func process(_ pid: pid_t) -> AudioObjectID {
        var address = address(kAudioHardwarePropertyTranslatePIDToProcessObject), pid = pid
        var size = UInt32(MemoryLayout<AudioObjectID>.size), object = AudioObjectID(kAudioObjectUnknown)
        AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, UInt32(MemoryLayout<pid_t>.size), &pid, &size, &object)
        return object
    }

    /// How many channels a device can record.
    static func inputs(_ device: AudioObjectID) -> Int {
        var address = address(kAudioDevicePropertyStreamConfiguration, kAudioObjectPropertyScopeInput), size = UInt32(0)
        guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &size) == noErr, size > 0 else { return 0 }
        let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: 16)
        defer { raw.deallocate() }
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, raw) == noErr else { return 0 }
        return UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self)).reduce(0) { $0 + Int($1.mNumberChannels) }
    }
}
