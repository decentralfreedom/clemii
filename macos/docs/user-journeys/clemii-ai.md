# clemii AI journey

This document defines the user-visible contract for clemii AI. It is a place of its own, like Meetings, with two rooms: **Orbit** does things on the Mac (formerly Assistant), **Updraft** writes what you mean (formerly Live Write). Older code and settings keys keep the names assistant and liveWrite. Summaries of meetings belong to Meetings (MEETING-12). What happens after you press the keys for Orbit is in `hey-clemii.md`.

## Invariants

- clemii AI fills the window and brings its own menu: a way back, the two rooms, below them only what can be set for the room you are in. Orbit: Voice, Model, Permissions. Updraft: Personas, Model, Quiet Apps. Each opens in a popover beside its line; nothing expands inside the page.
- There is one setup, once: welcome, permissions, voice, learning, Orbit. Whoever already uses one of the two features never sees the welcome. The setup continues where it stopped, also after macOS restarts clemii for Screen Recording.
- Leaving the setup does not stop a download. A download that stops says so and offers `Try Again`. The percentage never goes back and never says 100 before everything is there.
- The scenes show only what clemii can do today.
- What is said about privacy is true for what was chosen: `Everything stays on this Mac.`, or what goes to OpenAI with a ChatGPT plan. Consent is asked per feature.
- Updraft is off for new installs until clemii AI is set up. Turning it on uses the best ready engine. Without one, dictation works as usual and the room offers the one next step. Turning it off leaves the engine loaded for Orbit.
- With Updraft on and no persona, a request becomes the requested text and anything else is cleaned up. A chosen persona applies on top.
- Orbit off: its shortcut shows `Orbit is off. Turn it on in clemii AI.` Models and permissions stay.
- Quiet Apps lists only apps on this Mac, and websites. Standard: terminals, code editors, AI chats and password managers.
- Movement is calm and cheap: endless movement is carried by Core Animation, nothing moves while the window cannot be seen, and Reduce Motion shows still pictures.

## Journeys

### AI-001 - Go in, look round, come back

Given clemii AI is set up, when the user opens it, then a circle opens at the line `clemii AI` in the sidebar and shows the room they were in last, which is already complete. Only the circle moves; the page before stays still. Going back closes it into the same line. With Reduce Motion both are a short fade. Going into Meetings keeps its own, quieter movement. The menu switches between Orbit and Updraft, and the way back (also Command-[) leads to the page they came from.

### AI-002 - Set up once

Given nothing is set up, the first page shows what clemii AI does and one button, with the size of the download and the chosen model below it. Permissions are asked one after the other and clemii goes on by itself; `Not Now` skips them. Once Screen Recording is allowed, one tiny picture is taken and thrown away, so that the second question macOS asks at the first picture comes here and not in the middle of a task. macOS may ask it again later. A voice is chosen by ear, or `No Voice`. Then clemii learns, with one honest percentage, and flies into Orbit.

### AI-003 - Write without a persona

Given Updraft is on without a persona, when the user dictates "write Tom that I'm running ten minutes late", then clemii inserts the finished message; a plain dictation is inserted cleaned up.

### AI-004 - Turn Orbit on and off

The switch in the room changes the feature in place. A missing part shows `Finish Setup`, which leads to exactly that part.

### AI-005 - Write with a ChatGPT plan

`Model` in Updraft lists the engines on this Mac first, ChatGPT last. Choosing ChatGPT explains what is sent, and the browser handles sign-in. At a limit the dictation is written on this Mac and a note says so.

### AI-006 - Orbit with a ChatGPT plan

Orbit has its own model and its own consent, which names the request, text from the current app and a picture of that window. Updraft's consent never covers this. Apple Intelligence is not offered here. When ChatGPT cannot answer, the model on this Mac does and says so. Disconnecting withdraws both.

### AI-007 - Updraft stays quiet where text is a command, code, a prompt or a secret

Given Updraft is on, dictation into a quiet app or website goes in as spoken. In `Quiet Apps` the user adds apps with `Add App`, adds websites by name and removes any entry.

### AI-008 - It says it is AI

Orbit's pill always shows `AI`; its button reads "Talk to clemii's AI assistant" to sight and VoiceOver. It is written, never spoken: the place is called clemii AI and is set up under that name before the first conversation, so a sentence before the answer was only in the way. This is how clemii meets EU AI Act Art. 50(1); see `docs/operations/ai-act.md`.

## Test ownership

| Journey | Automated coverage |
| --- | --- |
| AI-001 | `PermissionJourneyTests.testPlaceHasTwoRoomsAndAWayBack`, `testEverySettingOpensBesideItsLine` |
| AI-002 | `AIPlaceTests.isSetUpOnce`, `PermissionJourneyTests.testSetupIsOneWayIntoOrbit`; real permission dialogs are manual |
| AI-003 | `LiveWriteSettingsTests.personaIsOptional`, `DictationPromptTests`, opt-in `PersonaLiveTests` |
| AI-004 | `LiveWriteSettingsTests.assistantSwitch`, `AssistantSetupTests` |
| AI-005 | `ChatGPTConnectionTests`; live sign-in is manual |
| AI-006 | `AssistantChatGPTTests`, `AIPlaceTests` (privacy line); live sign-in is manual |
| AI-007 | `LiveWriteAppsTests`, `PermissionJourneyTests.testPersonasCanBeEditedAndQuietAppsAdded` |
| AI-008 | `CoworkerTests` (the first spoken words are the answer); the label in the pill is manual |
| Smoothness | opt-in `AIPlaceSmoothTests` (`CLEMII_SMOOTH=1`), run alone |
