# Onboarding user journey

This document defines the first-run contract for clemii.

## Product intent

Like setting up an iPhone: one thing on each screen, one button, and as little to read as possible. The one thing a new user must understand is that they speak and their Mac writes, in every app. So the first thing that happens is that they hold the real key and see their own words sent as a message. Only then does clemii ask to type in other apps, shows what else a voice can do (Live Write, Meetings, clemii AI) and ends with Verified Messages and its own name. Nothing of it is set up here.

## Invariants

- A fresh launch never reads or writes the user's Documents folder. Transcription and language models live under clemii's Application Support directory.
- The first screen comes before any system permission dialog, and each permission is asked for on its own screen, after its button is pressed.
- When a permission is granted the next screen comes by itself, and clemii comes back to the front.
- Nobody is held up: **Later** goes on without a permission or without trying. clemii asks again when it needs it.
- The first try uses the real shortcut the user has set, the real recorder, speech model and HUD. Nothing is simulated and nothing stops the recording early.
- The words of the first try go to the first-run window alone. They are never inserted into another app, kept in the history, rewritten, proven or recovered after a crash. In any other window the shortcut does what it always does.
- The bundled transcription model is self-contained, including its tokenizer. It prepares exactly once in the background, never requires a first-run download, and remains loaded for immediate dictation.
- Secrets (the signing key, the ChatGPT connection) live in the data protection keychain under clemii's own access group, on this Mac only (Apple TN3137): macOS never asks for the login password or shows "clemii wants to use your confidential information". Released builds must carry the keychain-access-groups entitlement (`scripts/check_distribution.py`).
- clemii never asks the user to invent, copy, or store a signing password. The signing private key never leaves the Mac.
- Live Write, personas and Verified Messages stay off until the user turns them on in the app.
- clemii opens at login only with the user's consent: the last screen offers **Open clemii at login**, on by default, and applies it only when the user chooses **Start Using clemii** ([Open at login](open-at-login.md)).
- The window follows the Mac's light or dark appearance. With Reduce Motion the film is a still and nothing floats.
- The two brothers are on every screen and fly from one to the next. Everything timed only decides how something appears: the state changes at once, and the timing belongs to the screen (`.task`), so it ends when the screen is left.
- `--replay-onboarding` shows the first run on a Mac that is already set up. It changes no setting and no login item.

## Journeys

### OB-001 - Hello

Given clemii has not completed onboarding, when it launches, then the user sees the two brothers, `Hello.`, the one promise `The easiest way to write is to say it.` and **Continue**. There is no permission prompt.

### OB-002 - The microphone

Given the user goes on, then `Let clemii hear you.` offers **Allow Microphone**, which opens the macOS dialog. If the user had refused, the button opens the right page of System Settings.

### OB-003 - The first words

Given the microphone is allowed, then `You've got a message.`: Anna writes, and her dots open into `Hey! I heard you can talk to your Mac now?` Then `Hold fn and speak.` with the user's own shortcut drawn as a key that shows by itself how it is held. While they hold the real one, the key is down and their voice moves in a blue bubble; when they let go, dots stand there until their words are sent as a message. The brothers jump for joy, **Continue** appears and Anna answers. They can speak again. If nothing was heard, the screen says so and they try again. While the speech model is loading, a bar shows how far it is.

### OB-004 - In every app

Given the first words, then `Now in every app.` asks for Accessibility and shows the row to look for in System Settings with its switch turning on. **Allow Typing** opens the macOS dialog. As soon as it is granted, the shortcut works in every app without a restart. Until then a very short tap on fn can open the macOS emoji picker (DR-006); holding it never does.

### OB-005 - Later

Given a screen that asks for something, when the user chooses **Later**, then clemii goes on. Without the microphone the first try is left out.

### OB-006 - Your voice can do even more

Given clemii can type in every app, or the user chose Later, then three small scenes come to life one after the other: rough speech becomes a finished text (Live Write), a conversation becomes notes (Meetings), and clemii uses an app (clemii AI, marked Beta). They promise only what the app does.

### OB-007 - Open clemii at login

Given `Your voice can do even more.`, then the **Open clemii at login** box is on by default. Changing it or going back changes nothing. With it on, **Start Using clemii** registers clemii as a login item with `SMAppService.mainApp`; with it off, it does not (LOGIN-001).

### OB-008 - One more thing

Given the user continues, then `One more thing.` stands alone for two seconds. Then `Straight from your voice.` shows a large example message getting its seal and its `-typed with clemii` link. It says that Verified Messages has to be switched on; nothing is switched on, enrolled or signed here, and the user's own words never carry the seal (see [Verified Messages](verified-messages.md)). It promises that a message can be checked, not who wrote it.

### OB-009 - Welcome

Given **Start Using clemii**, then clemii writes its name by hand in one line and the Dashboard opens by itself. Onboarding is complete then, also when the window is closed while the name is being written. With Reduce Motion the name is simply there for a moment.

## Test ownership

| Journey | Automated coverage |
| --- | --- |
| OB-001 | `OnboardingComponentTests.hello`, `OnboardingJourneyTests.testFirstRun`, `ModelStorageTests.usesApplicationSupport`, `ModelStorageTests.bundledModelIsOfflineComplete` |
| OB-002, OB-004, OB-008 | `OnboardingComponentTests.order`, `OnboardingJourneyTests.testFirstRun` |
| OB-003 | `OnboardingComponentTests.order`, `OnboardingComponentTests.anna`; by hand with `--replay-onboarding`, because only a person can hold a key and speak |
| OB-005 | `OnboardingComponentTests.later`, `OnboardingJourneyTests.testLater` |
| OB-006 | `OnboardingComponentTests.order`, both `OnboardingJourneyTests` |
| OB-009 | `OnboardingComponentTests.finish`, `OnboardingComponentTests.welcome`, `OnboardingJourneyTests.testFirstRun` |
| OB-007 | `LoginItemTests.onboardingFinish` and `LoginItemTests.onboardingDecision` |
