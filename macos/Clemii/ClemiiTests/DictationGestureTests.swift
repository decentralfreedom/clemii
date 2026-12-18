// SPDX-License-Identifier: AGPL-3.0-only

import Testing
@testable import Clemii

/// DR-003 and DR-004: the dictation keys in both recording modes, hands-free and Escape.
/// `recording` stands in for the recorder, as the coordinator reports it.
@Suite("Dictation gesture")
struct DictationGestureTests {
    /// Feeds inputs like the coordinator does: a start or hands-free switch begins a
    /// recording, a finish or cancel ends it.
    private struct Driver {
        var gesture = DictationGesture()
        var mode: DictationGesture.Mode
        var recording = false

        mutating func send(_ input: DictationGesture.Input) -> DictationGesture.Command {
            let command = gesture.handle(input, mode: mode, isRecording: recording)
            switch command {
            case .start: recording = true
            case .finish, .cancel: recording = false
            case .makeHandsFree, .none: break
            }
            return command
        }
    }

    @Test("Hold to talk: press starts, release finishes")
    func holdToTalk() {
        var driver = Driver(mode: .holdToTalk)
        #expect(driver.send(.dictationKeyDown) == .start(handsFree: false))
        #expect(driver.gesture.state == .holding)
        #expect(driver.send(.dictationKeyUp) == .finish)
        #expect(driver.gesture.state == .idle)
    }

    @Test("Press to start, press to stop: each press toggles, releases do nothing")
    func pressToToggle() {
        var driver = Driver(mode: .pressToToggle)
        #expect(driver.send(.dictationKeyDown) == .start(handsFree: false))
        #expect(driver.send(.dictationKeyUp) == .none)
        #expect(driver.recording)
        #expect(driver.send(.dictationKeyDown) == .finish)
        #expect(driver.send(.dictationKeyUp) == .none)
        #expect(driver.gesture.state == .idle)
        #expect(driver.send(.dictationKeyDown) == .start(handsFree: false), "The next press starts again")
    }

    @Test("fn-Space while holding fn keeps the recording and makes it hands-free", arguments: [
        DictationGesture.Mode.holdToTalk, .pressToToggle,
    ])
    func handsFreeFromHeldKey(mode: DictationGesture.Mode) {
        var driver = Driver(mode: mode)
        #expect(driver.send(.dictationKeyDown) == .start(handsFree: false))
        #expect(driver.send(.handsFreeKeyDown) == .makeHandsFree, "The audio said so far is kept")
        #expect(driver.gesture.isHandsFree)
        #expect(driver.send(.dictationKeyUp) == .none, "Releasing fn does not stop a hands-free recording")
        #expect(driver.recording)
    }

    @Test("The next fn press finishes, and its Space starts nothing", arguments: [
        DictationGesture.Mode.holdToTalk, .pressToToggle,
    ])
    func handsFreeFinishesOnNextPress(mode: DictationGesture.Mode) {
        var driver = Driver(mode: mode)
        _ = driver.send(.dictationKeyDown)
        _ = driver.send(.handsFreeKeyDown)
        _ = driver.send(.dictationKeyUp)
        // fn-Space again: fn arrives first and finishes, then the hot key's Space.
        #expect(driver.send(.dictationKeyDown) == .finish)
        #expect(driver.send(.handsFreeKeyDown) == .none, "Space after the finishing fn must not start a recording")
        #expect(driver.send(.dictationKeyUp) == .none)
        #expect(driver.gesture.state == .idle)
        #expect(!driver.recording)
    }

    @Test("A hands-free shortcut without the dictation key starts and finishes on its own")
    func separateHandsFreeShortcut() {
        var driver = Driver(mode: .holdToTalk)
        #expect(driver.send(.handsFreeKeyDown) == .start(handsFree: true))
        #expect(driver.gesture.isHandsFree)
        #expect(driver.send(.handsFreeKeyDown) == .finish)
        #expect(driver.gesture.state == .idle)
    }

    @Test("The dictation key finishes a recording the hands-free shortcut started")
    func dictationKeyFinishesHandsFree() {
        var driver = Driver(mode: .holdToTalk)
        _ = driver.send(.handsFreeKeyDown)
        #expect(driver.send(.dictationKeyDown) == .finish)
        #expect(driver.send(.dictationKeyUp) == .none, "Its release does not start or finish anything")
        #expect(driver.gesture.state == .idle)
    }

    @Test("Escape cancels in every recording state", arguments: [
        DictationGesture.Mode.holdToTalk, .pressToToggle,
    ])
    func escapeCancels(mode: DictationGesture.Mode) {
        var holding = Driver(mode: mode)
        _ = holding.send(.dictationKeyDown)
        #expect(holding.send(.cancelKey) == .cancel)
        #expect(holding.send(.dictationKeyUp) == .none, "The release after a cancel inserts nothing")

        var handsFree = Driver(mode: mode)
        _ = handsFree.send(.handsFreeKeyDown)
        #expect(handsFree.send(.cancelKey) == .cancel)
        #expect(handsFree.gesture.state == .idle)

        var idle = Driver(mode: mode)
        #expect(idle.send(.cancelKey) == .none, "Without a recording Escape does nothing")
    }

    @Test("The assistant chord takes over: no dictation starts or finishes from its keys")
    func assistantChordNeverDictates() {
        var driver = Driver(mode: .holdToTalk)
        _ = driver.send(.dictationKeyDown)  // fn arrives before Control
        #expect(driver.send(.assistantChord) == .none)
        // The coordinator discards that partial recording and the assistant records.
        driver.recording = false
        #expect(driver.gesture.state == .idle)
        #expect(driver.send(.dictationKeyUp) == .none, "Releasing the chord never pastes a dictation")
    }

    @Test("A recording that ended elsewhere, at the cap, resets the gesture")
    func endedElsewhere() {
        var driver = Driver(mode: .holdToTalk)
        _ = driver.send(.handsFreeKeyDown)
        driver.recording = false  // the hands-free cap finished it
        #expect(driver.send(.dictationKeyDown) == .start(handsFree: false), "The next press starts a new dictation")
    }

    @Test("A missed release does not leave the keys stuck")
    func missedRelease() {
        var driver = Driver(mode: .pressToToggle)
        _ = driver.send(.dictationKeyDown)
        #expect(driver.send(.dictationKeyDown) == .finish)
        // The release never arrived; the next press still starts.
        #expect(driver.send(.dictationKeyDown) == .start(handsFree: false))
    }

    @Test("Stored recording modes map to the gesture modes")
    func storedModes() {
        #expect(Settings.HotkeyMode(rawValue: "pushToTalk")?.gestureMode == .holdToTalk)
        #expect(Settings.HotkeyMode(rawValue: "toggle")?.gestureMode == .pressToToggle)
        #expect(Settings.HotkeyMode.pushToTalk.title == "Hold to talk")
        #expect(Settings.HotkeyMode.toggle.title == "Press to start, press to stop")
    }
}
