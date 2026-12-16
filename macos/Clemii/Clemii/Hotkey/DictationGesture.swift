// SPDX-License-Identifier: AGPL-3.0-only

import Foundation

/// Turns the dictation keys into recording commands (DR-003, DR-004). Pure logic: the
/// coordinator feeds it key events and whether a dictation is recording, then runs the
/// command it returns.
///
/// - Hold to talk: the dictation key records while it is held.
/// - Press to start, press to stop: each press of the dictation key starts or finishes.
/// - Hands-free, in either mode: the hands-free shortcut (fn-Space by default) starts a
///   recording that needs no key held. Pressed while the dictation key is held, it keeps
///   the recording that key started, so nothing said so far is lost. The next press of
///   the dictation key or of the hands-free shortcut finishes it.
/// - Escape cancels any of them; nothing is inserted.
///
/// With fn as the dictation key, fn-Space arrives as fn down, then the hands-free key.
/// Finishing with fn-Space therefore stops on fn down, and the hands-free key that follows
/// is ignored until fn is released, so it cannot start a second recording.
struct DictationGesture: Equatable, Sendable {
    enum Mode: Equatable, Sendable { case holdToTalk, pressToToggle }

    enum Input: Equatable, Sendable {
        case dictationKeyDown
        case dictationKeyUp
        case handsFreeKeyDown
        case cancelKey
        /// The assistant chord took the keys over; it ends any dictation itself.
        case assistantChord
    }

    enum Command: Equatable, Sendable {
        case none
        case start(handsFree: Bool)
        /// Keep the running recording, now hands-free.
        case makeHandsFree
        case finish
        case cancel
    }

    enum State: Equatable, Sendable {
        case idle
        /// Hold to talk: recording while the dictation key is held.
        case holding
        /// Press to stop: recording after a press of the dictation key.
        case toggled
        case handsFree
        /// Finished by a key press; that key's release, and a hands-free key pressed with
        /// it, end nothing more.
        case finishedAwaitingRelease

        var isRecording: Bool { self == .holding || self == .toggled || self == .handsFree }
    }

    private(set) var state: State = .idle

    var isHandsFree: Bool { state == .handsFree }

    /// `isRecording` is whether a dictation is recording right now. A recording that ended
    /// elsewhere, at the limit or by a failed start, resets the gesture.
    mutating func handle(_ input: Input, mode: Mode, isRecording: Bool) -> Command {
        if state.isRecording, !isRecording { state = .idle }
        switch (state, input) {
        case (_, .assistantChord):
            state = .idle
            return .none

        case (_, .cancelKey):
            guard state.isRecording else { return .none }
            state = .idle
            return .cancel

        case (.idle, .dictationKeyDown):
            // A press while something else records, such as the composer's voice input,
            // finishes that recording in press mode, as before.
            if isRecording {
                guard mode == .pressToToggle else { return .none }
                state = .finishedAwaitingRelease
                return .finish
            }
            state = mode == .holdToTalk ? .holding : .toggled
            return .start(handsFree: false)
        case (.idle, .handsFreeKeyDown):
            guard !isRecording else { return .none }
            state = .handsFree
            return .start(handsFree: true)
        case (.idle, .dictationKeyUp):
            return .none

        case (.holding, .dictationKeyUp):
            state = .idle
            return .finish
        case (.holding, .handsFreeKeyDown), (.toggled, .handsFreeKeyDown):
            state = .handsFree
            return .makeHandsFree
        case (.holding, .dictationKeyDown):
            return .none

        case (.toggled, .dictationKeyDown), (.handsFree, .dictationKeyDown):
            state = .finishedAwaitingRelease
            return .finish
        case (.toggled, .dictationKeyUp), (.handsFree, .dictationKeyUp):
            return .none
        case (.handsFree, .handsFreeKeyDown):
            state = .idle
            return .finish

        case (.finishedAwaitingRelease, .dictationKeyUp):
            state = .idle
            return .none
        case (.finishedAwaitingRelease, .handsFreeKeyDown):
            return .none
        case (.finishedAwaitingRelease, .dictationKeyDown):
            // A second press means the release was missed: treat it as a fresh press.
            state = .idle
            return handle(input, mode: mode, isRecording: isRecording)
        }
    }
}

extension Settings.HotkeyMode {
    var gestureMode: DictationGesture.Mode {
        switch self {
        case .pushToTalk: return .holdToTalk
        case .toggle: return .pressToToggle
        }
    }
}
