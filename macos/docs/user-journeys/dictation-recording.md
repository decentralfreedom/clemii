# Dictation recording journey

This document defines the user-visible contract for recording a dictation: how the keys start and finish it, how long it may run, and what happens at the limit. See PRD R1: no dictation is ever lost.

## Invariants

- The recording mode is an explicit choice in General: **Hold to talk** (hold the dictation shortcut, release to insert) or **Press to start, press to stop**. The stored values `pushToTalk` and `toggle` are unchanged.
- The hands-free shortcut (fn Space by default, recordable in General) works in either mode. It starts a recording that needs no key held. The next press of the dictation shortcut, or of the hands-free shortcut, finishes it.
- Pressed while the dictation shortcut is held, the hands-free shortcut keeps the recording that the held key started: nothing said so far is lost, and releasing the key no longer stops it.
- Both shortcuts are Carbon hot keys (`RegisterEventHotKey`), the same no-permission mechanism as the Compose and persona shortcuts. A registered hot key is consumed, so the Space of fn Space never reaches the focused app.
- Escape cancels a running dictation: the audio, its copy on disk and its text are thrown away and nothing is inserted. clemii registers Escape (and fn Escape, for hold to talk on fn) only while a dictation records, so Escape reaches other apps at every other time.
- The assistant chord (fn ⌃) never starts, finishes or inserts a dictation, in either press order.
- A held or pressed dictation records for at most 2 minutes, so a stuck key or a lost key release cannot record forever. A hands-free dictation records for at most 10 minutes.
- Reaching the limit never throws audio away. clemii stops listening, transcribes everything said until then and inserts it, exactly as if the key had been released.
- A key release that arrives after the limit does nothing more.
- The HUD clock reads minutes and seconds. In the last 30 seconds before the limit it shows the time left in red.
- While recording, the audio is written to `~/Library/Application Support/Clemii/Recordings/` as it arrives. It stays there only until the text is inserted, handed to the editor or Assistant, or found to hold no speech; a failed transcription keeps it. At most ten recordings are kept.

## Journeys

### DR-001 - Talk past the recording limit

Given the user holds the hotkey and keeps talking for more than 2 minutes, when the limit is reached, then the HUD goes from Listening to Processing without waiting for the release. The text of the first 2 minutes is inserted, and the HUD shows the neutral notice "Stopped at 2 minutes. Everything until then was kept." When the text could not be inserted and was only copied, the same sentence appears in the error style, so the user notices. Before this contract the recording was discarded and the HUD asked the user to hold the hotkey while speaking. A hands-free dictation behaves the same at 10 minutes and says "Stopped at 10 minutes."

### DR-002 - Get back a dictation interrupted by a crash or sleep

Given clemii stopped while a dictation was recorded or transcribed (a crash, a force quit, a sleep), when clemii starts again and its speech model is ready, then the recording is transcribed and kept in History as "Recovered", and the HUD says "Recovered an interrupted dictation. It is in History." With History off, the text is copied to the clipboard instead. Recovered text is never inserted, because the app it was meant for is unknown.

### DR-003 - Dictate hands-free

Given the default keys, when the user presses fn Space in any app, then the HUD shows **Hands-free** with the clock and the keys that end it: **fn** insert, **esc** cancel. No space is typed into the app. The user talks without holding a key for up to 10 minutes; pressing fn (or fn Space again) inserts the text. Holding fn to talk and then adding Space turns that recording hands-free without losing its start. With a recorded hands-free shortcut such as ⌃⌥H, that shortcut starts and finishes the recording the same way.

### DR-004 - Cancel a dictation

Given a dictation records (held, pressed or hands-free), when the user presses Escape, then listening stops, the HUD says "Dictation cancelled", nothing is inserted, nothing is kept in History and the recording is removed from disk. Escape pressed when nothing records goes to the focused app as usual.

### DR-005 - Choose how the shortcut records

Given General is open, the Recording mode pop-up offers "Hold to talk" and "Press to start, press to stop". The row explains the chosen mode in one sentence, and the Hands-free shortcut row below names the limit and the keys that finish or cancel.

## Test ownership

| Journey | Coverage |
| --- | --- |
| DR-001 | `RecordingLimitTests` (audio kept at the cap, later audio dropped, one report, hands-free cap of 10 minutes, raising the cap mid-recording keeps every sample, the cap never shrinks, 9.6 million samples stay bounded), `HUDTimecodeTests`, opt-in `FluidAudioTranscriberIntegrationTests.tenMinuteRecording` (10 minutes through Parakeet Ultra in one pass: 1.7 s, no memory growth); manual journey with `-clemii.debug.recording.maxSeconds 5` or `-clemii.debug.recording.handsFreeMaxSeconds 20` in a debug build |
| DR-002 | `RecordingJournalTests` (round trip, crash-cut file, active recording excluded, discard, limit, test isolation); manual journey: a partial recording in `Recordings/` appears in History as Recovered after launch |
| DR-003 | `DictationGestureTests` (fn Space while holding fn in both modes, the finishing fn ignores its Space, a separate hands-free shortcut starts and finishes, the dictation key finishes hands-free, a recording ended at the cap resets), `KeyboardShortcutRegistryTests.carbonFunctionMask`; Carbon swallowing of fn Space verified with a posted fn Space into TextEdit (see the PR); manual journey with a real keyboard; HUD screenshot via `--preview-native-hud-glass --hud-hands-free` |
| DR-004 | `DictationGestureTests.escapeCancels`, `DictationGestureTests.assistantChordNeverDictates`; manual journey: Escape during a dictation inserts nothing and leaves no file in `Recordings/` |
| DR-005 | `KeyboardShortcutsJourneyTests.testRecordingModeIsAnExplicitChoice`, `DictationGestureTests.storedModes` |
