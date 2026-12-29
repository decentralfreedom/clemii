# Onboarding user journey

This document defines the first-run contract for clemii.

## Product intent

Like setting up an iPhone: one thing on each screen, one button, and as little to read as possible. The one thing a new user must understand is that they speak and their Mac writes, in every app. So the first run ends only when they have held the real key and seen their own words appear in a message. Everything else clemii can do (Live Write, personas, Verified Messages, Meetings) is found later, in the app, when it is useful.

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
- `--replay-onboarding` shows the first run on a Mac that is already set up. It changes no setting and no login item.

## Journeys

### OB-001 - Hello

Given clemii has not completed onboarding, when it launches, then the user sees the two brothers, `Hello.`, the one promise `Speak, and your Mac writes it. In every app.` and **Continue**. There is no permission prompt.

### OB-002 - The microphone

Given the user goes on, then `Let clemii hear you.` offers **Allow Microphone**, which opens the macOS dialog. If the user had refused, the button opens the right page of System Settings.

### OB-003 - Typing in other apps

Given the microphone is allowed, then `Let clemii type for you.` shows the row to look for in System Settings with its switch turning on. **Allow Typing** opens the macOS dialog for Accessibility. As soon as it is granted, the shortcut works in every app without a restart.

### OB-004 - The first try

Given the user reaches the first try, then a message from Anna waits for an answer, with the cursor in the field and the user's own shortcut drawn as a key. When they hold it, the key goes down with it and the HUD listens; when they let go, their words appear in the field and **Continue** appears. They can speak again, or change the text. If nothing was heard, the screen says so and they try again. While the speech model is loading, a bar shows how far it is.

### OB-005 - Later

Given a screen that asks for something, when the user chooses **Later**, then clemii goes on. Without the microphone the first try is left out.

### OB-006 - All set

Given the last screen, then it repeats the one thing to remember, the shortcut, and says that clemii is in the menu bar. **Start Using clemii** marks onboarding as complete and opens the Dashboard.

### OB-007 - Open clemii at login

Given the last screen, then the **Open clemii at login** box is on by default. Changing it or going back changes nothing. With it on, **Start Using clemii** registers clemii as a login item with `SMAppService.mainApp`; with it off, it does not (LOGIN-001).

## Test ownership

| Journey | Automated coverage |
| --- | --- |
| OB-001 | `OnboardingComponentTests.hello`, `OnboardingJourneyTests.testFirstRun`, `ModelStorageTests.usesApplicationSupport`, `ModelStorageTests.bundledModelIsOfflineComplete` |
| OB-002, OB-003 | `OnboardingComponentTests.permissions`, `OnboardingJourneyTests.testFirstRun` |
| OB-004 | `OnboardingComponentTests.firstTry`; by hand with `--replay-onboarding`, because only a person can hold a key and speak |
| OB-005 | `OnboardingComponentTests.later`, `OnboardingJourneyTests.testLater` |
| OB-006 | `OnboardingComponentTests.finish`, both `OnboardingJourneyTests` |
| OB-007 | `LoginItemTests.onboardingFinish` and `LoginItemTests.onboardingDecision` |
