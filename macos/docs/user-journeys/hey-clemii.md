# Hey clemii user journey

**Status, 2026-11-01:** local coworker prototype, not release-qualified. The normal entry is now a voice-controlled clemii cursor with a short state label and an Esc control. The old Mail form is retained only as a legacy fixture. No typed conversation field, Preview, Copy, Apply, or Insert button belongs in the coworker experience. See the [PRD](../PRD-hey-hush.md) and [vision audit](../research/2026-11-01-mac-vision-selection.md) for capabilities that still need implementation and qualification.

## HH-001 - Talk where the user is working

Hold **Control + Fn**, speak, and release to submit. Hold again to interrupt a spoken reply and give the next instruction. The cursor's microphone affordance is an accessible click-to-start/stop alternative. There is no wake-word listener or continuous microphone recording. The source app keeps focus and its caret. Neither Mail nor a focused clemii window is required.

Capture reuses the installed Parakeet engine and existing recorder. Each assistant recording has its own UUID; stale or cancelled transcripts cannot reach another conversation or become ordinary dictation. Assistant requests bypass persona rewriting, clipboard insertion, activity history, and Verified Messages publication. They never become proof-bearing user messages.

Context currently consists of bounded Accessibility text, selected text, app/window identity, and exposed control metadata. Visual requests now capture a bounded source-window screenshot through ScreenCaptureKit and pass the image to native MLXVLM. The same installed Qwen 3.5 checkpoint supplies both text and image inference through one container. Screen Recording permission is required, and missing permission is reported explicitly. A still screenshot does not establish video understanding or reliable arbitrary pixel targeting. Qwen 3.5 2B/4B is selected independently of ordinary dictation's optional rewriting preference. No 9B or cloud fallback is used.

clemii AI > Orbit holds its voice, its model and all three permissions. General Permissions covers Microphone and Accessibility for dictation; Screen Recording belongs only to Assistant setup. Assistant setup cannot report Ready while a required component or screen access is missing. Dictation itself does not require screen access. An immediately successful screen permission request is honored. Page controls take priority over browser chrome in bounded AX context. Opening an observed video link does not by itself require a screenshot; explaining its visual content still does.

After navigation, a URL alone is insufficient to advance. The native executor waits within a bounded verification window for one populated page and honors its exposed loading state before recapturing context. Web fields use the shared native paste transaction after confirming focus and the complete replacement selection; an AX value setter may report success without updating a controlled HTML input. Browser address-field setters use bounded read-back. Neither path retries an uncertain mutation. Long navigation landmarks are traversed after main page content within the same bounded context budget. `CoworkerSequenceTests.browserDocumentReadiness` covers premature navigation verification; actual Safari checks remain required for field behavior.

Single-page web apps may expose a new URL and `AXLoaded=true` while their old content remains. Native navigation therefore also requires a changed semantic content sample for a changed URL, stable across observations for 350ms. Page headers, search inputs and suggestion subtrees do not count as new results. An observed Search button with one populated bound search field shares the Return-key search postcondition; ambiguous buttons remain unverified. The 12-second limit and no-retry rule remain. Coverage: `CoworkerOperationContractTests.pageTransition`, `siteSearchArrival`, and the opt-in `CoworkerSearchEvaluation` recorded-input replay. See [reproduction and validation](../research/2026-11-02-search-result-readiness.md).

## HH-002 - See, interrupt, and refine the work

The surface is one still pill of the Mac's own glass near where the request began. It holds a ring, one line about what happens, below it the sentence clemii understood, and an always available **esc**. The pill does not follow the mouse and can be dragged. The ring follows the voice while clemii listens, has something small going round it while it works, closes with a tick only after the result was checked, stays open with an eye and **Have a look** when it could not be checked, and is broken when it did not work. It never shows a percentage. The only thing that travels is clemii's own blue pointer with its name, which flies to the control clemii is about to touch and never catches a click. The user's own pointer is never moved or hidden.

### Without a model

What is meant exactly as it is said needs no model: opening an app or a well-known website by its name, or a website by its address, in English and German (`Open Notes`, `Einstellungen öffnen`, `Öffne YouTube`, `Open clemii.com`; an app comes before a website of the same name, an address is never guessed), and pressing a control whose name is on the page exactly once (`Click Continue`, `Klick auf Weiter`). Anything with a second step, a negation, no match or several matches goes to the model. An app counts as open only once it is in front. A press through this way is never called done. Moving around needs no model either: scroll (`Scroll down a little`, `Ganz nach unten`, and right after it `Noch ein bisschen`), next and previous tab, zoom, back, forward, reload, and `Type hello` into a field that has the keyboard. Scrolling moves the scroll bar of the window, zoom and reload go through the menu of the app, so neither the pointer nor the keyboard layout matters. The top and the end of a page are said, they are no failure.

Opening and moving start while the key is still held, once the same sentence was heard twice in a row. They use the recognition that already listens during dictation. Nothing is pressed or typed early. What is said after it goes on as a request of its own, for the window that is then in front. Coverage: `OrbitTests`, `OrbitMoveTests`.

### Asking first

Orbit presses what only leads further. Before it presses something that sends, pays, books, deletes, publishes or signs out, it asks once, with the name of the button, the website and what was chosen. On a page about paying, a plain `Continue` or `Weiter` asks too. Where several things have a price, such as trains or fares, which one is the person's choice, unless the request named its time. The rule lives in `CoworkerCaution` and reads the page, never the model's opinion.

- Only a whole yes counts (`Ja, bitte`, `Yes`, or the **Yes** button). `Yes, but the later one` is a new request.
- No answer within 60 seconds means no. Escape and a new request drop the question.
- After the yes the page is read again. Same address, same prices, same button at the same place, or it is asked anew. The button is pressed once.
- Card numbers, security codes, IBANs, PINs and passwords are never filled in.
- A step that was not carried out is told to the model with its reason, at most twice in one request. What may have been sent is never sent again.

### Conditions

`OrbitConditions` reads the day, times, a price, no changes, the number of people and what counts (fastest, cheapest, earliest, latest) from any request by fixed rules. A day or time said in a way it does not know is left to the model, never guessed. When something is compared, the answer names every condition that could not be seen on the page. Coverage: `OrbitTripTests`.

A skill (`OrbitSkill`) adds what is special about one kind of page. Trains are the first: on the list at bahn.de Orbit sets day and time through the page's own address, compares the trains shown by calculating, and answers with day, both times, changes and price. When none fits it says so. Who asked to book is asked about that one train first; for several people it only answers, because it searched for one.

A field that its page replaces while it gets the cursor is tried again until the page stands still. The text is sent only once.

### Everything that was said

When a request sets something in a window with several fields, switches or menus, one small question matches the whole request to all of them (`CoworkerForm`). The steps are looked up by name, judged and checked like any other. A value whose words the person never said is dropped. Setting comes before searching. A menu is opened only to choose from it and always closed again; when no option clearly fits, its options are named and the next look decides. In System Settings a menu needs a yes. Coverage: `CoworkerFormTests`.

At the end Orbit reports what was really done, step by step, never a model's own claim.

### Finding out

When a request leaves open what decides where to look ("somewhere warm", "150 km around Bremen"), Orbit finds that out once, before the first step (`OrbitResearch`). Nothing else waits: fixed commands and requests that name everything start at once. After one second the pill says what is being found out, with a calmer ring and Skip. Skip, or no answer within eight seconds, goes on without it, and the reply says so. What was taken for granted, such as warm meaning at least 15 degrees, is part of the reply. A click on the pill shows the sources.

Only the coordinates of well-known airports leave the Mac, never a word of the request or of a page. The forecast comes from Open-Meteo (CC BY 4.0, free for non-commercial use), airports from OurAirports (public domain). Coverage: `OrbitResearchTests`.

### Remembering what worked

A way that was gone to the end without a detour or a question is kept for the same kind of request in the same place (`OrbitMemory`): the names of the fields and buttons, and the request with blanks where the person's words went into a field. Not kept: what was typed or found, dates and numbers, anything in private apps or System Settings, and anything that pays, sends, books or deletes. Taken again, every step is looked up by name, judged and checked like any other. When a step is not there exactly once, the way is forgotten and the usual way takes over. Orbit's menu shows Remembered once there is something, with Forget for each and for all. It stays on this Mac. Coverage: `OrbitMemoryTests`.

### Commands of the menu bar

Who says the name of a menu command as it stands in the app, like "New Private Window" or "Als PDF exportieren", gets exactly that command, in every app and without a model. The whole request has to be the name, and two different commands with one name, or a grey one, are no answer: the request then goes the usual way. History, bookmarks, windows, services, recent documents and Apple's Writing Tools are left out, so "Summarize" stays with Orbit. What deletes, sends, clears or resets needs a yes, which counts only for the window and the selection it was asked about. A command never starts while the key is still held, never in a private app and not in Show Me. The title and whether it is possible are read again right before it is chosen. When nothing visible came of it, Orbit says so. Coverage: `OrbitMenuTests`.

### With Me and Show Me

The mode is chosen in clemii AI under Orbit.

- With Me, the default: clemii does it. A ring lies around the control before it is used, and the blue pointer goes from step to step without returning in between.
- Show Me: clemii points and the person clicks and types. The next control is lit, the rest of the screen is darker, and the pill says what to do in a few words. Opening apps and pages, scrolling and tabs stay with clemii. A text is shown instead of typed. The person's own click is the yes, so nothing is asked twice.
- Orbit goes on after a click on the lit control, Return or Space on it, or a changed field. A click somewhere else is no step: Orbit looks where the person is now, up to three times. A page that changes by itself counts for nothing. After two minutes without one it ends quietly. Escape ends it at any time.
- The rule that nothing is clicked in Show Me is checked again right before every action, whatever led there.

Named clicks, like "Click Continue and then click Done", are done in that order without a model and end with the last one. When a request names more steps than were done, Orbit looks again, but never clicks the same control again only for that reason. Coverage: `OrbitShowMeTests`.

### What it never reads, and where it asks

- Password managers, Keychain Access, Passwords and the windows in which macOS asks for a password or a permission are private. Orbit reads, pictures and presses nothing in them, with every model, and nobody can switch that off. Commands that need no model, like "open YouTube", still work while one is in front.
- A password, card number or IBAN that stands in a field is left out before any model sees the page. The model learns only that the field is filled in. No picture is taken of such a page. It is known by the name of the field or by the check digits of the number.
- A website that is neither open, well known nor named by the user is opened only after a yes. An address written by a model could otherwise carry away what stands on the page.
- Outside a browser, a web search that contains something from the window which the user did not say, such as a file name, is made only after a yes.
- Every button on a page that is clearly neither English nor German, and every switch in System Settings, needs a yes, unless the user named it.

These rules do not depend on what a model decides. They limit what a misled model can read and do; they do not make it impossible to mislead. A private number in the plain text of a page, outside a field, is still read. Coverage: `OrbitGuardTests`.

### A question ends with its answer

Given the user asks for something to be found, such as the cheapest flight, when the page is open, then Orbit goes on until it can say the answer. "I will search for it" is not accepted as one.

A price is only said when it stands on the page, together with a name from the same line. If the two do not fit twice in a row, Orbit says that it cannot match them and leaves the page open.

Sorting offers by price takes none of them, so it needs no yes. Where a page ignores a press on such a tab, and the tab can be read as unchanged, Orbit moves the keyboard there and uses the space bar.

### A new email

Given the user asks for an email from any app, then Orbit opens one new draft with subject and text in the user's language. It names no recipient and never sends. When Mail is the mail app, "shorter" changes that same draft; elsewhere Orbit says that it cannot read it.

### What the model sees

Always the text and the controls of the window. ChatGPT also gets a picture of that window each time, a model on this Mac only when the text is thin or a step did not work. Without the Screen Recording permission it goes on with the text alone.

All conversational input is voice. clemii asks necessary follow-up questions aloud; the label becomes **Your turn**. Hold Control + Fn to answer or refine the task, for example “make it warmer” or “actually at eleven.” The question cue fades after eight seconds; the bounded conversation remains available for the next spoken turn. No typed input or keyboard button appears. A small read-only speech bubble shows the sentence currently playing and closes with playback. Requested captions, diagrams, and actionable errors can disclose a small secondary surface. Captions are available through the cursor's context menu; settings stay outside the conversation.

Escape stops recording, generation, queued actions, and playback, and ends the conversation. Keyboard Escape, the cursor's Esc button, and Dismiss clemii clear the in-memory turns, previous draft binding, pending proposal, captured context, and sequence checkpoints. The next Control + Fn or microphone invocation captures the current app and starts with no previous conversation. Without Escape, spoken follow-ups retain context, including after the cursor fades. The existing 15-minute inactivity expiry remains an additional limit. Resetting conversation memory does not delete text already written into another app or development trace files.

Pressing Escape again while stopped dismisses the cursor immediately. Its native Esc button accepts the first click even while another application keeps focus. A 350 ms visible cue precedes mutations so a queued edit can be cancelled. If Paste has already been sent, clemii finishes read-back and reports the actual result; it cannot retract an event already delivered to another app. That late result must not restore a cleared conversation or its old edit target. Another recording waits until this verification finishes. An outside key press or click during acting cancels further work without ending the conversation. No cancelled turn may later paste or start speaking. No automatic retry follows an uncertain mutation.

The surface uses Liquid Glass on macOS 26 and the regular material before it, in Light and Dark. Orange means one thing: this is moving, or this is set. Panels are nonactivating and stay on the display. Completed work fades three seconds after clemii has finished speaking; Stopped fades after 1.8 seconds. Reduce Motion stops the ring and the flight.

On a web page Orbit also reads what lies above and below the visible part. The model gets a short list, one line for each control; the numbers stay those of the whole page. What lies further down is scrolled into view, and looked at again, before it is pressed, filled or asked about.

Windows are read off the main thread, and the light in the ring is drawn by macOS itself, so the pill keeps moving while clemii reads, thinks and checks. Right before a press, the window, the control and the wish are checked once more.

### Before giving up

When the first step of a request gets only words back, or nothing usable, Orbit asks the model on this Mac one small question about every control it read: which one does what was said, or none? "Stop these emails" may be the button `Unsubscribe`, also in another language. A control found this way is pressed under the same rules as any other, so sending, paying, deleting and signing out are still asked first. A question gets its answer and is never turned into a press. When nothing fits, the first answer stands. With ChatGPT as the model this second question is not asked.

### Checked sequences and visible waiting

Structured generation uses fixed JSON formatting outside strings. Model-generated draft text retains spaces, Unicode and escaped paragraph breaks. This prevents the observed repeated-whitespace stall from consuming the full generation budget. Context JSON keeps URLs unescaped; the executor still validates every proposed URL. The shared runner's admission gate rejects any continuation after an unverified receipt, independently of the model or adapter. Coverage: `AssistantGrammarTests.nativeTokenMask`, `CoworkerOperationContractTests.promptURLSerialization`, `admissionAfterUncertainResult`.

The 2026-11-02 combined-operation candidate (`openPage` and `searchPage`) is not enabled in normal builds. Its model-interface regression is recorded in the [source and operation evaluation](../research/2026-11-02-source-patterns-and-operation-evaluation.md). Only an explicit Debug launch with `CLEMII_BUNDLED_BROWSER_ACTIONS=1` exposes it. The installed prompt and individual operations remain the default pending model and live execution qualification.

Direct navigation accepts an HTTP(S) destination with `target=0`, including a known homepage for a website named in speech. It does not require that address to appear in the screenshot or user transcript. The model must ask when the address is unknown or ambiguous and must select result links from fresh observed evidence. A nonzero target is still bound to the exact captured link; script/file URLs and embedded credentials are rejected. The current tab is used unless the user requests a new one. External `openLink` still requires supplied or observed evidence because it ends with unverified dispatch. This separates navigation destinations from element references without adding site-specific workflows.

For a nonzero link target, native code resolves the captured address from that ID. The model can leave content empty; any redundant model-written URL is ignored rather than executed or compared. This avoids copying errors in tracking parameters and preserves the captured destination exactly. A missing ID never falls back to the model's URL. Coverage: `CoworkerOperationContractTests.referencedLinkResolution`; the live first-video failure that motivated this is recorded in [search readiness](../research/2026-11-02-search-result-readiness.md).

The Google web-search operation verifies its HTTPS search endpoint and exact decoded `q`, accepting Safari's added client parameters and form-encoded spaces. Other links retain strict destination checks, including video IDs. Coverage: `CoworkerOperationContractTests.directNavigation`, `searchArrival`; opt-in installed-Qwen decision evaluation: `CoworkerNavigationEvaluation`. Research and live outcomes: [navigation contract](../research/2026-11-02-navigation-contract.md).

One spoken goal can continue through up to 16 actions within a 300-second monotonic budget. Time spent waiting for the user's yes does not count. Each action gets one dispatch, native verification, and a fresh context binding before another decision. The original goal and compact checkpoints accompany each observation. Screenshots are requested again when useful, rather than continuously recording video. A repeated proposal against unchanged evidence, an uncertain result, or exhausted budget stops continuation. Outside input during a subsequent decision also stops it. A follow-up is still a voice turn in the same bounded conversation.

One model answer may name up to three further steps, only filling a field or pressing a control that is already on the page. Each of them is looked up again by its name on the page as it is then, for about a second and a half. If there is not exactly one, the rest is dropped and the model looks again. Planned steps pass the same checks and questions as any other. While a list of suggestions is open the plan waits until one is chosen. Coverage: `OrbitTests.aForeseenStepNeedsItsOneControl`, `aSuggestionIsPickedByItsName`, `theWordsAndTheNumberMeanTheSameControl`.

A page counts as loading while it says so (`AXElementBusy`, a busy sign, or a short text such as "Loading"), for at most twelve seconds after a press. Tabs and switches are given to the model with their state, and a tab that is already chosen is not chosen again within a task. Coverage: `OrbitTests.aPageThatStillLoadsIsRecognised`, `whatIsChosenIsNotChosenAgain`.

The model on this Mac keeps the state it has after reading Orbit's fixed instructions, in memory only, and starts each step from a copy. Nothing of the page or the request is in it. Requests with a picture do not use it yet.

The pill reports actual stages in plain words: **Getting ready**, **Looking at this window**, **Thinking**, the action itself, and **Checking the result**. After two seconds, a quiet caption shows elapsed time for the current stage. Continued steps show **Step 2**, etc., without pretending to know the total number of future steps. There is no fabricated percentage, ETA, or generated reasoning transcript. Success appears only after native verification; a model's proposed message is not proof that an action happened.

Model adapters share `CoworkerGenerating`, the validated request/reply contract, and the native result boundary. Audio remains independently replaceable. This does not imply arbitrary MLX architectures are supported: each replacement must pass its own runtime, accuracy, latency, and memory qualification.

Grammar masking constrains JSON structure and the currently available action names. Character-count limits are checked natively before dispatch, including the 300-character subject limit and per-request shortening limits. They are not expanded into token grammar states: the former subject-length grammar caused a reproduced 58-65 second preparation stall on the development M5. Cancelled requests check cancellation before loading, after acquiring the shared model container, and before preparing a grammar. A cancelled turn cannot consume another full preparation pass when it reaches the front of the queue.

## HH-003 - Write and revise directly in the editor

An explicit request to write or revise authorizes the bound edit. clemii applies it directly, without a preview or execution button. It never sends mail. A draft is rendered into native plain text, RTF, and escaped HTML, with deterministic paragraph formatting. Arbitrary HTML, inline styles, nested lists, and rich signatures still need destination-specific qualification.

Before insertion, native code binds and rechecks the process, window, field, complete current text, and UTF-16 selected range. Secure fields, terminals, browser chrome, unreadable editors, and changed destinations are excluded. Native activation is followed by another context check; Paste is targeted to that process. A read-back of the complete expected value is required before claiming success.

An omitted native `AXValue` is not automatically an unsupported editor or an empty document. If the read succeeds without a value (or returns `noValue`), clemii accepts an empty string only when `AXNumberOfCharacters` independently reports a numeric zero. Failed reads, missing/nonzero counts, invalid value types, and invalid selections remain blocked. This shared native-editor behavior is covered by `CoworkerTests.emptyNativeEditor`. Debug-only `--inspect-notes-editor` checks the live binding without editing; `--test-notes-editor` creates a separate note and checks insertion, Unicode, revision without duplication, and stale-snapshot rejection. Actual Notes insertion remains unqualified until that live check passes; see the [refusal diagnosis](../research/benchmarks/2026-11-02-notes-editor-refusal.md).

After verified insertion, clemii retains the exact inserted range and complete resulting field value in memory. A follow-up revision replaces that range, preserving surrounding text and the signature. It requires the same app/window/editor, unchanged full value, and a caret or selection within that draft. If the user edits the document, moves elsewhere, or changes the target, clemii stops with an explanation instead of appending another draft or overwriting unrelated text.

The clipboard lease preserves original item boundaries and types and restores them only after verification and only if clemii still owns the clipboard. A newer user copy wins. An unverified paste asks the user to check the field and is never silently repeated. Conversation history is bounded to four turns and expires after 15 minutes of inactivity. Native state, not model prose, determines whether an edit happened.

### Document-aware follow-ups

Mail compose windows bind a document with separate body and native Subject fields. The structured response has a separate subject value. Both write and revise replace that one bounded body, so a model misclassification cannot append a second email. Headers and invented address/name placeholders are rejected before insertion. Recipients and Send remain untouched. Each voice turn reads a fresh snapshot; changes during generation stop the transaction. Complex HTML and long threads are not yet qualified.

Other native editors retain the generic exact-range adapter. A follow-up on the same unchanged verified range replaces that range even when the model returns write instead of revise, preserving surrounding text. Document adapters share `CoworkerDocumentDestination`; native and WebKit text transports share `CoworkerTextAccess` and `CoworkerPaste`. See the [scalable editing foundation](../research/2026-11-01-contextual-editing-foundation.md).

Regression mapping: `testFollowUpMisclassifiedAsWriteStillReplacesOnlyTheVerifiedText`, `unavailableEditor`, `unicodeEditorRanges`, and `mailDocumentContract`. Installed-model evidence: `CoworkerLiveTests.mailDocumentFollowup`. Actual Mail checks use Debug-only `--inspect-mail-editor` and `--test-mail-editor`; blocked permissions and unverified writes must not be recorded as passes.

## Other requested journeys

| Journey | Current implementation and remaining work |
| --- | --- |
| HH-004: Finder organization | Not implemented. Requires folder binding, collision handling, a move journal, and undo. |
| HH-005: Browser work | The checked loop and native operations for New Tab, grounded current-tab navigation, observed search-field fill/submit, and observed-link activation are implemented. Verification requires a tab-count increase, exact field read-back, or the expected page URL. Missing AX evidence stops the run. “Click here” remains user-pointed and cannot automatically continue. External search/open-link dispatch is also unverified and cannot chain. Actual Safari/YouTube execution, consent dialogs, multiple windows, result classification, and playback still require live qualification. |
| HH-006: Explanations | Local spoken answers from Accessibility context and optional window screenshots; simple label-based flow diagrams. Paired synthetic-image tests confirm the installed Qwen checkpoint uses image pixels through MLXVLM. They do not qualify real desktop understanding, generated 3D scenes, or diagram factual quality. |
| HH-007: Arrange a meeting | Resolves a proposed event into an escaped local ICS draft with timezone. Opening it is not a booking or an invitation. Contact resolution and verified calendar execution remain unimplemented. |
| HH-008: Find a Premiere Pro setting | Screenshots and native exposed-control presses are connected. Arbitrary model-chosen pixel coordinates and multi-step Premiere navigation remain unimplemented. User-pointed “click here” is separate from model grounding. |
| HH-009: Research and summarize news | Summarizes exposed text and opens searches. The shared navigation loop is implemented; multi-page evidence gathering, source attribution, and real-site execution remain unqualified. |
| HH-010: Multiple email drafts | Single bound draft and follow-up revisions are implemented. Batch orchestration, thread switching, recipient binding, and per-message verification remain unimplemented. |

## Test mapping and evidence boundaries

Developer builds have an explicit, per-launch diagnostic recorder under `#if DEBUG`; Release builds exclude it and its controls entirely. It stores local bounded per-turn inputs, model output, validation stages, and errors for reproduction, without audio or uploads. See [development diagnostics](../research/2026-11-01-development-diagnostics.md). The real controller's missing-target failure trace is covered by `testDevelopmentTraceExplainsFailedInsertion`; recorder limits, disable behavior, permissions and replay input fidelity are covered by `CoworkerDiagnosticsTests`.

| Behavior | Automated coverage |
| --- | --- |
| Cursor-only default, no Mail gate or typed controls | `AssistantJourneyTests.testCursorIsTheDefaultSurface`, `testGlobalEntryDoesNotRequireMail` |
| Spoken turn, immediate native paste, spoken revision replaces original, preserved signature, Dark appearance | `AssistantJourneyTests.testSpokenTurnFollowUpAndInsertion` |
| Follow-up question and voice answer without a form | `AssistantJourneyTests.testClarificationContinuesByVoiceWithoutAForm` |
| Inactive-app Esc click, stopped dismissal, a pill that stays still, idle fade, read-only speech bubble | `AssistantJourneyTests.testEscapeDismissesStoppedCursorFromAnotherApp`, `testPillStaysWhereYouAreAndCompletionDisappears`, `testSpeechBubbleIsReadOnlyAndEscapeStopsIt` |
| Escape prevents a late draft insertion | `AssistantJourneyTests.testCoworkerEscapeCancelsLateReply` |
| Escape clears conversation and old edit binding in a reused editor; keyboard and cursor button agree | `CoworkerTests.escapeStartsFresh`, `cancelAfterDispatch`; `AssistantJourneyTests.testEscapeStartsFreshInReusedEditor`, `testEscapeButtonStartsFreshInReusedEditor` |
| Outside-input cancellation retains follow-up context; late errors after Escape cannot restart speech | `CoworkerTests.interruptedActionKeepsConversation`, `cancelledVerificationFailure`; [reset validation](../research/benchmarks/2026-11-02-escape-conversation-reset.md) |
| Stale recording UUID, cancelled generator, chord release, grounded links, escaped calendar content, strict action decoding | `CoworkerTests` |
| One spoken goal continues with fresh evidence; visible elapsed stage and Escape before the next action | `testOneSpokenGoalContinuesAfterFreshObservation`, `testSequenceShowsElapsedWorkAndEscapeStopsNextStep` |
| Goal retention, fresh IDs, uncertain dispatch stops, no-progress rejection, eight-action cap, cancellation, adapter contract | `CoworkerSequenceTests` |
| Short page lines, reading below the visible part, room for what lies further down | `OrbitScanTests` |
| Looking for the right control before giving up, and only offering what is on the page | `OrbitTests.beforeGivingUpItLooksForTheRightControl` |
| Per-step debug inputs preserved within existing storage limits | `CoworkerDiagnosticsTests.stepEvidence` |
| Screen permission is visible separately in native settings | `PermissionJourneyTests.testEverySettingOpensBesideItsLine` |
| Safari sibling-tab semantics, contextual search routing and selective vision | `CoworkerSequenceTests.nativeTabSemantics`, `contextualSearchRouting`, `contextualVision` |
| Real Safari controls versus the real local model/controller | Debug-only `--test-browser-controls` and `--test-browser-agent`; require normal clemii permissions and leave their test tab open. No pass is inferred from a missing permission or a partial run. |
| Installed-model sequence decisions and ambiguous ranking clarification on synthetic AX observations | `CoworkerLiveTests.browserSequence` (opt-in; not live Safari evidence) |
| Unsupported model completion claims cannot override native receipts or pollute retained history | `CoworkerSequenceTests.unsupportedCompletionClaim` |
| Native token masking, Unicode, complete EOS | `AssistantGrammarTests.nativeTokenMask` |
| Text limits and cancellation before preparation | `CoworkerTests.textLimits`, `cancelledBeforePreparation`; `CoworkerSequenceTests.capabilitySchema` |
| Installed-tokenizer preparation latency, separated from model inference | `AssistantGrammarTests.installedTokenizerPreparation` (opt-in through `CLEMII_GRAMMAR_PROFILE=1`); [preparation diagnosis](../research/benchmarks/2026-11-01-grammar-preparation.md) |
| Legacy proposal validation, insertion guards, clipboard ownership, voice context binding | `AssistantFoundationTests` |
| Legacy Mail fixture: rich paste, changed destination, truncated output | `AssistantJourneyTests.testReviewAndFormattedInsertionPreserveSignatureInLightAppearance`, `testStaleDestinationNeverReceivesDraft`, `testEscapeStopsGenerationAndTruncatedOutputCannotBeInserted` |
| Opt-in installed Qwen / Parakeet / Kokoro integration | `CoworkerLiveTests.localConversation`, `nativeVision` |

The final focused run passed 34 checks, including all 11 assistant UI journeys and two installed-model integrations. See the [validation record](../research/benchmarks/2026-11-01-coworker-validation.md) and [per-test results](../research/benchmarks/2026-11-01-coworker-xctest-summary.json).

The coworker UI fixture uses a real NSTextView and native pasteboard but injected model responses, simulated recording/transcripts, and silent voice output that exercises utterance callbacks. It validates UI behavior and insertion continuity, not recognition accuracy, audible quality, cross-process AX compatibility, or M2 speed. The legacy Mail fixture is not the product entry.

Release qualification still requires held-out real-model conversation tasks, real microphone/playback cancellation, Apple Mail and web editor AX testing, permission/focus races, rich formatting validation, full-stack memory/latency on a 16 GB M2, and screenshot-to-action end-to-end tests. The research record contains failed model-quality trials; fixture success does not erase them.

The checked-sequence implementation and its paired model evaluation are recorded in [sequence validation](../research/benchmarks/2026-11-01-sequence-contract-validation.md). This record includes the first revision's regression, the later improvement, cold-start timing, and remaining model errors.


## HH-011 - Work through a task with conditions

One way for every task, in a browser and in a Mac app. There is no code for single websites, apart from the timetable search of bahn.de.

1. **Understand.** Conditions in the request, such as a price limit, a day, a radius or a rating, are kept until the answer. One that could not be checked is named there.
2. **Find out, only when needed.** When something is left open or a deciding fact is missing, Orbit asks an expert question first: what is missing, where someone who knows the subject would look, and which settings matter there. The question names the missing fact and never contains text from the open page. Simple commands never wait for it, and it has a time limit. With Qwen it only returns words to search for, never a website. A website that nobody named is opened after a yes. Prices never come from this step: they are read in the browser, where the user sees them.
3. **Set the conditions** through the controls on the page, by type: text, menu, checkbox, date and time. A field takes one value at a time. When a field does not take what was typed, Orbit says so to itself, looks again, and uses what the page opened. A date or time counts as set only after it was read back.
4. **Compare and answer.** Lists of the whole page are compared in code, not by the model. Every listed item has to be readable, otherwise nothing is claimed. Numbers in the answer have to stand on the page.
5. **Remember the way.** Only checked successes are kept, with blanks instead of personal details. A remembered way never skips a question. Remembered ways can be viewed and deleted under Orbit.

Where a website writes the whole search into its address, the address of the checked result is remembered too, with the same blanks, and the next request of that kind opens the result directly. An address is not kept when a condition is missing in it, or when it holds a date, a number, an account or anything that could be a session key. When the page that opens does not show what was asked for, the address is dropped and the remembered steps are taken instead.

An ordinary button is pressed once and never a second time. A menu or a list box that does not open is tried in other ways, last with a real click: only when nothing covers it, and the pointer goes back to where it was. A menu that still did not open counts as failed and is never reported as opened.

Every app is read as the same list of controls: kind, name, value, state and what it can do. Nothing above that list knows which app or browser it is; differences are handled where the list is made. Apps with the Chromium engine inside show their content only after being asked. Orbit recognizes the engine, not the name of the app, asks once for each start and waits up to about four seconds. Apps that draw everything themselves and name nothing can only be used through their menu bar.

A question about the world that the open window does not answer is looked up in the background when ChatGPT is chosen, and the open page stays. The model decides that it has to search; only the words of the person and the search words are sent, nothing of the window. An answer without a source is not used. With a model on the Mac, after Skip, or without an answer, the search opens in a tab of its own. Tasks and everything with a price are done in the browser, where they can be seen. A search takes the place of another search, never of any other page. When a page changes its own address before a press, Orbit looks again instead of stopping.

"Search for lofi music" on a page with exactly one search field is typed and sent in one step, without a model. With a condition in it ("under 100 euros", "and open the first") it is understood first. Results of the same search that are already open are not searched again. Things on a page are compared once for each look at it.

The weather of this moment in a known city, and the warmest place in Europe, are answered at once from the weather service, without a model; only the coordinates of airports are sent. With a day in the question it is another question.

Ways are remembered, facts are not. "Right now" is asked for anew each time; a forecast is kept for half an hour at most, only while clemii runs. A website the person names is not looked for first. When a page shows its conditions as readable parameters in its address, all of them are set there at once. A form without a search field is sent with the page's own search button. A page that is loaded, still and somewhere new counts as open after two seconds, even when it rewrote its address.

A suggestion in an open list is pressed first. If the list takes no notice, Orbit goes there with the arrow down and takes it with Return, as a person without a mouse would. Return is sent only while the keyboard stands on exactly that entry, and an entry counts as taken only when the list is closed and the field shows it. A page may replace the field while it is typed into; Orbit then goes on with the new one. Entries a browser does not report as pressable are not found: Orbit then says that it filled the field, not that it chose something.

A cookie notice is declined when it has one plain "no" next to its "yes". Nothing is ever accepted; without a plain "no" the notice stays for the person. A question that only needs reading leaves it alone, and so does Show Me.

A panel, a list or a dialog that opened is never the end of a task, unless opening it was the wish. When the request was one single setting and it verifiably stands there, the task ends without another look. A day without a year is the next one. At the end Orbit names what was set and what is open now, not the buttons that led there.

A step that failed on a page is not tried again there; another way is looked for instead. Sliders are moved to the wanted value and never past a limit. A box that takes no text is opened, and the entry is picked from its list.

Folders and plain documents open by name. Apps, scripts, installers, archives and web files ask first, because opening them could run something.

Who answers: known commands need no model. Everything else goes to the model the user chose. When that is ChatGPT and it cannot answer, the Qwen model on the Mac does. When the user chose Qwen, nothing goes to ChatGPT. Sharing small questions out to a loaded Qwen was measured on 2026-12-31 with 41 tasks and dropped: it was no more accurate and slower in 15 of 16 questions.

Stop conditions: paying, booking, sending, publishing, deleting and AutoFill always ask once, and silence means no. Passwords and card data are typed by the user. A page that asks for payment is never passed by a plain "Continue".

| Behavior | Automated coverage |
| --- | --- |
| Conditions, missing facts and the expert question | `OrbitResearchTests`, `OrbitBriefingTests` |
| Fields, menus and values that belong together | `CoworkerFormTests` |
| Days and times as one control | `CoworkerDateFieldTests` |
| Comparing, minimum rating, price limit, numbers further down the page | `CoworkerReaderTests` |
| Links without an address are clicked and judged like a press | `CoworkerReaderTests.aLinkWithoutAnAddressIsClicked` |
| Opening files and folders | `CoworkerItemTests` |
| Sliders | `CoworkerSliderTests` |
| What failed is not tried again | `CoworkerReaderTests.whatFailedHereIsNotTriedAgainHere` |
| A web search with something from this Mac | `OrbitGuardTests.asksBeforeSearchingTheWebForWhatStandsOnThisMac` |
| Remembered ways and result addresses | `OrbitMemoryTests` |
| Going straight to a known result, and back to the steps | `OrbitJumpTests` |
| Answering a question in the background | `OrbitLookupTests` |
| One list of controls for every app | `CoworkerWebAccessTests` |
| Cookie notices | `OrbitBannerTests` |
| When a step or a task is over, and what is said then | `CoworkerWaitingTests` |

These tests use fixed pages. Whether a real website is worked correctly is checked by hand with the scenario list, outside this repository. It buys, books and sends nothing.

## HH-012 - Set up Orbit

Setting up belongs to clemii AI as one place, see `clemii-ai.md` (AI-002). `VoicePreparationProgressTests`, `ModelStorageTests` and `ModelPreparationTests` cover the files and stages behind it.
