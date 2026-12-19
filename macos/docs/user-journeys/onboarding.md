# Onboarding user journey

This document defines the first-run contract for clemii.

## Product intent

The onboarding is a native four-step product demo, not a settings checklist. It mirrors clemii's visual language and lets a new user experience the complete value chain in under a minute: private local transcription, optional Live Write, and optional signed creation proof. Each step has one obvious forward action. System access appears only in context after the user taps the microphone.

## Invariants

- A fresh launch never reads or writes the user's Documents folder. Transcription and language models live under clemii's Application Support directory.
- The welcome step appears before any system permission dialog.
- The welcome step shows the website's hero as a film: the globe swells into place, clemii and his big brother come out of it and greet, then fly their rounds. The film is bundled, has no sound, and gives way to a still of the brothers when Reduce Motion is on. Colours are the clemii mark's: ember to rose, sky to violet, and the globe's indigo.
- The window uses the focused 1280 by 860 onboarding canvas, native macOS controls, clemii aurora surfaces, a centered clemii title, and a four-part progress rail.
- Microphone and Accessibility access are requested only after the user taps the voice-test microphone. Both are required to complete the guided practice so the first real dictation can listen and type successfully.
- The bundled transcription model is self-contained, including its tokenizer. It prepares exactly once in the background, never requires a first-run download, and remains loaded for immediate dictation.
- The voice test uses the landing-page microphone orb as its main control and shows the real floating clemii HUD while listening and processing, so the tutorial matches everyday dictation.
- Practice audio is transcribed through the normal local speech pipeline, is never inserted, and is never written to activity history.
- The transcript is shown only after local processing completes. The screen does not imply live word recognition while recording.
- Local personas are optional. The persona step presents one recommended Apple Intelligence switch and a visual persona ring without forcing profile configuration.
- Verified Messages is optional. Enabling it creates or restores a signing identity protected by Secure Enclave or Keychain.
- Secrets (the signing key, the ChatGPT connection) live in the data protection keychain under clemii's own access group, on this Mac only (Apple TN3137): macOS never asks for the login password or shows "clemii wants to use your confidential information". Released builds must carry the keychain-access-groups entitlement (`scripts/check_distribution.py`).
- Verified Messages records a signed trail for microphone capture, clemii composition, and refinement history. This is meaningful evidence of origin and history, not an absolute biological-identity guarantee or an AI-audio detector.
- clemii never asks the user to invent, copy, or store a signing password. The signing private key never leaves the Mac.
- Failure to enable Verified Messages never prevents onboarding completion, and no verification claim is shown after a failure.
- clemii opens at login only with the user's consent: the last step offers **Open clemii at login**, on by default, and applies it only when the user chooses `Set up clemii` ([Open at login](open-at-login.md)).

## Journeys

### OB-001 - Value-first welcome

Given clemii has not completed onboarding, when it launches, then the user sees `Talk and your Mac` with the rotating value phrase, local privacy promise, four-step progress rail, and no permission prompt.

### OB-002 - Contextual voice setup

Given the user reaches `Test your voice`, when they tap the microphone, then clemii presents the in-app permission sheet. The sheet explains Microphone and Accessibility in plain language. clemii invokes each system request only after its corresponding row is selected, and Continue unlocks after both are ready.

### OB-003 - Hands-on local transcription

Given permissions and the local model are ready, when the user continues from the permission sheet, then the microphone orb moves through listening and local-processing states while the real floating HUD shows `Listening` and then `Processing`. clemii records the suggested sentence, finishes automatically or when the user taps again, hides the HUD, and presents the persistent `Heard clearly` result. Nothing is inserted or saved.

### OB-004 - Optional Live Write

Given the voice test succeeded, when the user continues, then clemii presents `Enable your Live Write` with the Apple Intelligence switch and persona ring. Enabling it turns on Live Write with Apple's on-device model and no persona. Leaving it off changes the forward action to Skip and does not block setup.

### OB-005 - Optional private proof

Given the user continues from personas, when they reach `Proof it's really you`, then clemii presents one Attach proof switch and a visual creation-history card. Enabling proof prepares the local signing identity and reveals microphone capture, local cleanup, and signed-encrypted history. The status says `Voice-origin verified` and does not claim biological identity or AI-audio detection.

### OB-006 - Finish setup and learn where clemii lives

Given proof is off, ready, or failed, when the user chooses `Set up clemii`, then clemii briefly gathers Voice, Personas, Proof, and Shortcuts into the clemii mark. The handoff confirms that the private workspace and Dashboard are ready on this Mac, teaches that clemii remains available from the menu bar, and then opens the Dashboard. Onboarding is marked complete, while Persona and Proof choices remain editable in clemii settings. The animation communicates local setup state and never implies that an online profile or cloud account is being generated.

### OB-007 - Open clemii at login

Given the user reaches `Proof it's really you`, then the footer shows the **Open clemii at login** switch, on by default, beside Back and `Set up clemii`. Changing it or going back changes nothing. When the user chooses `Set up clemii` with the switch on, clemii registers itself as a login item with `SMAppService.mainApp`; with it off, it does not (LOGIN-001).

## Test ownership

| Journey | Automated coverage |
| --- | --- |
| OB-001 | `OnboardingJourneyTests.testFreshInstallCompletesImmersivePrivateJourney`, `OnboardingComponentTests.welcomePage`, `ModelStorageTests.usesApplicationSupport`, and `ModelStorageTests.bundledModelIsOfflineComplete` |
| OB-002 | `OnboardingJourneyTests.testFreshInstallCompletesImmersivePrivateJourney` and `OnboardingComponentTests.contextualVoiceSetup` |
| OB-003 | `OnboardingJourneyTests.testFreshInstallCompletesImmersivePrivateJourney` |
| OB-004 | Both `OnboardingJourneyTests` journeys and `OnboardingComponentTests.optionalCapabilities` |
| OB-005 | Both `OnboardingJourneyTests` journeys and `OnboardingComponentTests.optionalCapabilities` |
| OB-006 | Both `OnboardingJourneyTests` journeys and `OnboardingComponentTests.completionHandoff` |
| OB-007 | `LoginItemTests.onboardingFinish` and `LoginItemTests.onboardingDecision` |
