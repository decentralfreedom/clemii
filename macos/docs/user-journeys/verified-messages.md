# Verified Messages user journey

This document is the product contract for Verified Messages. It explains intent, observable behavior, and test ownership so humans and coding agents can reason about the complete flow.

## Goal

A user can opt in to append a private `-typed with clemii` proof link to dictated text or text completed inside the clemii editor. A recipient can verify that the linked message record was signed by the enrolled Mac and accepted by clemii. Original audio is not uploaded in the MVP.

## State flow

```text
Off
  -> user enables Verified Messages
Registering Mac
  -> enrollment challenge signed by the local installation key
Ready
  -> user records and clemii transcribes or refines locally
Securing proof
  -> encrypted proof reserved, uploaded, and completed
Verified link added
  -> final text and first-party private proof signature inserted together
```

If publication fails, clemii inserts the message without a proof link and shows `Inserted without Typed with clemii link`. It must never display a verified success state without a matching service receipt.

## Trust and privacy invariants

- Hey clemii assistant requests are a separate local workflow. Voice captured through Control + Fn is bound to that assistant turn UUID and bypasses persona rewriting, message insertion, activity history, and proof publication. Draft insertion from the assistant does not imply a Verified Message. See [Hey clemii](hey-hush.md), HH-001 and HH-003, with `AssistantFoundationTests.voiceContextBinding` and the assistant UI journeys.

- Verified Messages is opt in.
- The installation private key never leaves the Mac.
- Message contents are encrypted before upload.
- The decryption key exists only in the URL fragment and is not sent to the server.
- The alias service stores no decryption key and can redirect only to an immutable clemii proof.
- Original audio remains on the Mac. Only a versioned SHA-256 audio commitment is included for voice-origin messages.
- Every proof truthfully distinguishes microphone capture, text typed in clemii, and a retained clemii message reopened for editing.
- A completed edit is a new immutable proof. When the source proof is known, the revision signs its previous proof ID and commitment without copying the previous private key.
- Every proof carries a privacy-minimized signed chronology. A voice proof begins with its original recording timestamp, duration, transcription model, and local cleanup. Later revisions preserve those events and append composer voice sections, local AI refinement, manual typing, and the immutable re-sign event without copying old message text or decryption keys.
- Complete chronology is part of signed manifest version 2. Once published, a manifest version is immutable.
- Voice recorded while a clemii composer is focused is stored as ordered signed evidence sections. Raw audio remains discarded after its versioned hash is created.
- The appended link is created only after the encrypted payload and signed receipt match.
- A destination excluded by Smart mode is evaluated before signing or publication. clemii creates no proof ID, commitment, encrypted payload, receipt, or verification claim for that message.
- Secure text fields and browser address or search fields never publish a proof, even in Everywhere mode.
- Website matching uses only the current host exposed by macOS Accessibility. clemii does not read or retain browser history, paths, queries, fragments, or page contents for destination matching. When a user explicitly adds a website exception, clemii may request that website's public favicon or root HTML without cookies to show its icon. The icon is cached locally and no third-party icon service receives the domain.
- Registration, signing, publication, or verification ambiguity fails closed.

## Scenarios

### VM-001 - Enable Verified Messages

Given Verified Messages is off, when the user enables it and confirms the disclosure, then clemii creates or loads the local signing identity, enrolls the Mac, and turns the setting on only after successful registration. A cached registration belongs to exactly one proof-service origin. Switching between local development and production enrolls independently. If the configured service no longer recognizes a cached installation, clemii re-enrolls once with the existing local signing identity and retries publication without repeating onboarding.

The optional display name saves as it is typed, without Return, and survives other setting changes and relaunch. An empty name stays anonymous; a name is always labeled self-declared.

### VM-002 - Dictate and append a proof link

Given Verified Messages is on, when a dictation finishes in an allowed destination, then clemii checks the destination policy before publication, signs the original recording and transcription chronology, completes proof publication, and inserts the signed text. The HUD shows `Securing proof` only when publication takes longer than 350 milliseconds, avoiding a flash during the normal fast path while still explaining genuine waits. Its lock, signature, and seal progress rail uses the same shell, badge, typography, and motion language as the listening and processing states. The signing badge remains graphite with a white lock and restrained blue-lilac accents. Green is reserved for completed insertion.

```text
<final message>

-typed with clemii: <private proof URL>
```

The success HUD stays neutral and shows the inserted word count and destination app. The destination remains on one line and truncates at the tail when it exceeds the available width.

The returned URL uses exactly 6 Base64URL characters on the configured first-party clemii short domain. Its fragment remains the private decryption capability and is preserved by the browser during the redirect to the canonical proof page.

In Automatic mode, clemii uses the linked `typed with clemii` text only for destinations verified to preserve pasted hyperlinks. The leading hyphen remains unlinked. Browsers and unknown editors receive the visible private short URL because some web editors accept HTML while silently removing its anchor. The user can select `Linked signature` to force rich text or `Always show URL` to force plain text.

### VM-003 - Publication is unavailable

Given Verified Messages is on, when proof publication fails, then clemii inserts the final message without any verification claim and displays a warning.

### VM-004 - Recipient verifies the proof

Given a recipient opens the complete private URL, then the browser preserves the private key fragment so the proof survives reload, bookmark, copy, and forwarding. The browser verifies the clemii receipt and Mac signature, decrypts locally, and shows the exact final message. The fragment is never sent to the clemii server.

### VM-005 - Edit an explicit text selection

Given the user chooses `Services > Edit Selection with clemii`, then clemii applies the same contextual resolver as the Compose shortcut. A selection inside retained clemii output reopens the complete message. An unrelated selection opens a blank draft and is never preloaded or claimed as Clemii-authored source.

The macOS Service remains an explicit-selection fallback. The menu-bar panel does not duplicate this action.

### VM-006 - Open the contextual clemii editor

Given another app has keyboard focus, when the user presses the configurable Compose shortcut, then clemii resolves context in this order:

1. when text is selected, a retained clemii output in the same app that is at least 95% similar and encloses that selection;
2. a blank private clemii draft.

The resolver never guesses from caret proximity. With no selection, clemii always opens a clean composer. It has no short-lived timeout: a selected message can be reopened 30 minutes later or any time within the selected history-retention period. Automatic recovery requires at least 20 characters so a common short phrase cannot be mistaken for a previous message. An arbitrary pasted or selected passage is never loaded into the editor. clemii reads focused text only long enough to resolve context and retains no surrounding document content. A partial selection inside a known clemii message expands to the complete message and every adjacent stale clemii signature, so completion creates one updated message and one proof. When the user completes the edit, clemii re-reads the exact destination range and requires a 100% match with the snapshot captured when the editor opened. If the source changed, clemii copies the completed message instead of overwriting the document.

The editor is one sheet with one action. The message is the screen: the complete current text in large type, edited directly. Above it a quiet line names the destination. Below it clemii's one-line note, a single `Tell clemii what to change` line with the active AI model and a microphone, and one control that inserts the message (`Insert` for a new draft, `Replace` for a reopened message) with Command-Return. Escape stops a running request, ends a peek at the original, or cancels and discards the draft. Clicking elsewhere puts the sheet away like Spotlight but keeps the draft, its versions and its voice sections; the next Compose shortcut in the same app, with nothing new selected or the same selection still there, brings it back exactly as it was, with its destination shown at the top. In another app, or with a new selection, the shortcut means that app and that selection: the hidden draft is discarded and a new sheet opens, so a selected clemii message always opens in the composer. The message takes only what the user types or dictates: paste and drag and drop into it are refused with a note that points to the request line, so a proof never calls pasted text typed in clemii. The request line accepts paste. Cut, copy, select all, undo, and redo work by keyboard in both, even though the sheet alone shows no Edit menu (clemii shows its menus only with a full window, see `menu-bar-presence.md`). The sheet uses flat surfaces in the website's stone neutrals and SF Pro, with brand ember as the only signal colour, in both macOS Light and Dark appearances; layer-backed surfaces re-resolve their colours when the effective appearance changes. It is 600 points wide and grows with its message up to a capped height, after which the message scrolls.

Return in the request line asks the active model. While it works, the message is read-only and quietly breathes (static under Reduce Motion), and the note moves through safe observable stages such as `Reviewing context` and `Planning response`, then shows clemii's own short explanation. A request that creates, rewrites, translates, or directly changes usable text replaces the message in place, and the note says what changed with an `Undo` action. Undo steps back through the editor's versions, never through keystrokes, so the accepted text claims local AI only when it is an AI revision. Questions, critique, and advice leave the message unchanged and appear only in the note. The note shows two lines; a longer answer offers `More`, which opens the whole answer in place as a quiet stone panel, selectable and scrolling past a cap, and `Less`, Escape, or typing closes it. A failed, empty, malformed, or truncated answer fails closed: the note reports the error and the message stays as it was. Qwen uses a validated native `create_artifact` tool call instead of inferring artifacts from assistant prose, and a broken turn never enters the retained history. When the message is an AI revision, the half-circle control shows the text as it was before clemii changed it, read-only: holding it shows that text until release, a short click keeps it shown until the next click, and VoiceOver toggles it. Peeking never changes the message.

The request line grows with what is typed or dictated up to about five lines, then scrolls; Return sends and Shift-Return adds a line. The active model is always visible next to it by name, for example `Qwen 3.5 4B`, `Apple Intelligence`, or `ChatGPT`, and the menu behind it switches between ready engines when no request is running. There is no persona picker: when the request names a persona, for example "as Casual", that persona applies to the request; otherwise none does. When no AI engine is enabled, the request line is hidden. Apple Foundation Models retains its transcript and MLX retains its `ChatSession` and KV cache until the editor closes, after which the conversation is discarded. clemii records provider, persona, refinement input, and refinement time only for the version the user ultimately accepts.

The Verified status light inside the insert control shows only when Verified Messages is enabled and the destination policy allows a proof, so it never promises a proof that would not be published. Green means the inserted message carries its proof link. Clicking it turns the proof off for this one message: clemii then signs, reserves, uploads, and publishes nothing for it and inserts only the final text.

Holding fn while the sheet is focused, or clicking the microphone, starts listening with the same visible state: an ember rule along the top edge, a blinking `LISTENING` label, and a level meter whose loud bars turn ember. Local transcription changes the label to `TRANSCRIBING` and the meter to a quiet sweep. Recording, level feedback, transcription, and errors stay inside the sheet and never open the global HUD. Where the transcript lands is fixed when listening starts: the microphone and fn with the request line focused fill the request line, which is sent only when the user presses Return and is never recorded as a signed voice section; fn anywhere else inserts at the message cursor, moved to the end of the word it sits in so dictation never splits a word.

Text completed in this editor is retained only when local history retention is enabled. It is excluded from voice activity, spoken-word, and time-saved metrics.

### VM-007 - Publish a truthful editor proof

Given Verified Messages is enabled, when the user completes a clemii editor message, then clemii publishes and inserts the same private proof signature used by dictation. The signed manifest identifies whether the text was typed in clemii or reopened from retained local clemii history. A reopened message carries forward the original signed recording chronology, records each later composer voice section and manual edit independently, and creates a new immutable proof that references the previous proof commitment. The old URL continues to verify the old wording and the new URL verifies the revision.

The recipient story describes human actions instead of application mechanics. A composer proof can show `Message started in clemii`, each voice section with its capture time, duration, and local model, optional local AI refinement, and final signing. A later revision carries that signed chronology forward and adds `Edited and re-signed` with its timestamp and prior-proof link.

### VM-008 - Dictate multiple sections inside one composer

Given a clemii composer is the focused window, when the user records a section into the message, then the recording binds to that editor session UUID at capture start. clemii transcribes and cleans the section locally, inserts it at the current composer selection, and appends one ordered voice evidence record containing the transcript, model, duration, sample rate, capture time, and audio hash. The section is not independently published and no proof link appears inside the draft. When the recording started from the microphone or with the request line focused, the transcript is inserted into the request line instead and does not become signed message content unless the resulting version is accepted.

The next recording cannot start while the prior section is still transcribing, so an earlier result is never cancelled by a later capture. If the bound composer session closes before transcription completes, clemii copies the transcript instead of inserting into another editor or app. Completing the composer publishes one proof containing all typed edits, ordered voice sections, optional profile refinement, and prior proof reference.

### VM-009 - Exclude apps and websites from proof publication

Given Verified Messages is enabled, Smart destination mode is the default. It automatically hides signatures in known terminal apps and lets the user add personal app and website exceptions from the compact `Where signatures appear` section. The native app picker accepts multiple applications in one action and explains the standard Command-click and Shift-click selection controls. A website rule applies to the exact host and its subdomains, but never to lookalike hosts. This allows a proof on `x.com` while excluding `chatgpt.com` in the same browser.

When dictation or editor completion targets an excluded destination, clemii inserts only the final message. It does not sign, reserve, upload, or complete a proof. The first exclusion in a destination shows a quiet `Signature hidden` HUD notice; later insertions remain quiet. The normal inserted state never implies that an excluded message was verified.

Everywhere mode bypasses terminal, personal app, and website rules. Secure text fields and browser address or search fields remain excluded in every mode. The current website host is resolved ephemerally through macOS Accessibility and only user-created exception hosts are stored. Website exception rows show the site's public favicon when available. clemii requests it directly without cookies and caches it locally for up to 30 days. A generic globe remains the fail-closed visual fallback.

## Test mapping

| Journey | Automated evidence |
| --- | --- |
| VM-001 | `ProvenanceAPITests.enrollsAndPublishesWithHonoService` covers real Swift-to-Hono enrollment. `missingPublicationInstallation` covers the fail-closed stale-registration signal used for one-time automatic re-enrollment. `VerifiedMessageDestinationJourneyTests.testDisplayNameIsKeptWithoutPressingReturn` covers saving the display name without Return, across a settings refresh and relaunch. The enable switch is verified manually. |
| VM-002 | `ProvenanceAPITests.enrollsAndPublishesWithHonoService`, `appendsSignatureLink`, `createsRichSignatureLink`, `avoidsRichLinksInUnverifiedDestinations`, `rejectsInvalidProofAliasLength`, and `signsOpenAPIExpiryAtRoundingBoundary` cover publication, plain and rich formatting, sanitized-link fallback, the exact alias contract, and exact signed wire timestamps. The sibling web app tests the real 6-character short-link redirect. The Release app build covers pasteboard integration. |
| VM-003 | Swift unit coverage verifies unavailable registration. The visible warning is verified manually. |
| VM-004 | Owned by the sibling web app Playwright proof journey and backend tests. |
| VM-005 | The Release build validates the native Services declaration and provider selector. Cross-app contextual-menu behavior is verified manually. |
| VM-006 | `TextContextMatcherTests` covers exact matching, strict 95% recovery, partial-selection expansion, duplicate-signature removal, unrelated-selection rejection, app isolation, clipboard exclusion, no age cutoff, proof-parent, pre-AI source, chronology propagation, and 100% fail-closed replacement validation. `ClemiiSelectionEditorStateTests` and `ConversationalEditPromptTests` cover explicit versions, version undo that stops claiming AI, truthful manual-edit provenance, word-boundary dictation, personas named in a request, the model line, protocol-tag removal, truncated-response rejection, and native Qwen artifact tool calls. `SelectionEditorJourneyTests` covers the one sheet without modes, putting the sheet away by clicking elsewhere with the draft kept and Escape discarding it, the before-clemii peek, the visible model, in-place changes with Undo, answers that leave the message unchanged, long answers opening with More, the growing request line, fail-closed incomplete answers, paste refused in the message and accepted in the request line, the per-message Verified light, a visible Insert label on an empty message, the shared listening and transcribing state, and Light and Dark screenshots. `hiddenDraftGivesWayToANewSelection` covers when the Compose shortcut resumes a hidden draft, including the same selection still selected, and when it opens a new sheet. The opt-in real Qwen conversation journey covers advice, polite edit requests, acknowledgements, and follow-up revisions against the cached MLX model. Selecting a clemii message in another app and opening it with the Compose shortcut needs Accessibility in a signed build and is verified manually on release builds (TextEdit, 2026-12-03). |
| VM-007 | `ProvenanceAPITests.completeVoiceRevisionChronology` covers the complete initial recording, cleanup, composer voice, manual edit, and revision event order. The remaining provenance tests cover manifest signing, immutable revision encoding, and publication. The sibling web app Playwright journey verifies typed-origin and revision recipient copy. |
| VM-008 | `ProvenanceAPITests.revisionAndVoiceSections` covers ordered, signed voice evidence and parent proof round trips. The Release app build covers editor session routing, while the native smoke journey checks focused-session insertion and closed-session clipboard fallback. |
| VM-009 | `VerifiedMessageDestinationPolicyTests` covers terminal defaults, personal app exceptions, secure fields, exact and subdomain website matching, lookalike-domain rejection, URL normalization, Everywhere behavior, and browser address or search fields. `WebsiteIconLoaderTests` covers safe favicon discovery and offers an opt-in live fetch-and-decode integration check through `CLEMII_FAVICON_E2E_HOST`. `VerifiedMessageDestinationJourneyTests` verifies the compact settings flow, automatic exclusions, discoverable multi-app selection, website rule creation, favicon presentation, removal, and visible layout in the real app. |

## Change rule

Every bug fix starts by reproducing the closest journey above. Add the smallest regression test at the layer where the defect occurred, then run all lower layers and the complete affected journey.
