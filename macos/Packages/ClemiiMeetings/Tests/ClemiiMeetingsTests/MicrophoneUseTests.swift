import CoreAudio
import Testing
@testable import ClemiiMeetings

@Suite struct MicrophoneUseTests {
    private func choose(_ used: [AudioObjectID], current: AudioObjectID? = nil, wasStandard: Bool = true) -> AudioObjectID {
        MicrophoneUse.choose(standard: 1, used: used, current: current, wasStandard: wasStandard)
    }

    @Test func recordsWhatTheCallListensTo() {
        #expect(choose([]) == 1)
        #expect(choose([1]) == 1)
        #expect(choose([2]) == 2, "the call has a microphone of its own")
        #expect(choose([2], current: 1) == 2, "chosen in the call, in the middle of it")
        #expect(choose([1], current: 2, wasStandard: false) == 1, "and back")
    }

    @Test func staysWhileTheCallIsMutedOrAnotherProgramListens() {
        #expect(choose([], current: 2, wasStandard: false) == 2)
        #expect(choose([1, 2], current: 2, wasStandard: false) == 2)
    }

    @Test func followsSystemSettingsWithoutACall() {
        #expect(choose([], current: 3, wasStandard: true) == 1)
    }

    @Test func followsWhenTheDeviceIsGone() {
        #expect(choose([], current: nil, wasStandard: false) == 1)
    }

    /// Reads this computer's real list, which must work without any permission and be quick.
    @Test func asksTheSystem() {
        let clock = ContinuousClock()
        let time = clock.measure { _ = MicrophoneUse.all() }
        print("asked in \(time): \(MicrophoneUse.all())")
        #expect(time < .seconds(1))
        #expect(MicrophoneUse.all().allSatisfy { $0.pid != getpid() })
    }
}
