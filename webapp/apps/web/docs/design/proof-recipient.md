# A message with a visible history

## Brief and direction

The recipient arrives to inspect someone else's words. Tell them first whether the record holds, then show the real message, make its signed history understandable at a glance, say plainly what the proof cannot tell, and only then invite them to try clemii. The page lives in the landing page's world (the about and release-notes pages share it): porcelain sky, warm and cool halos with the dotted texture, navy display type, the brand's ribbon, and the brothers as baked WebP art. Never manufacture a waveform, an identity, missing events, or intermediate message text.

Palette: porcelain #FAFBFC, ink #24272B, navy #273463 for display type and the message, muted #5D6470, indigo #4A3FDC for links and focus. State colours: verified green #1F7A4F (heading #1A6B44), failure red #C4321F (heading #B42318), amber #B45309 (heading #8A4B00), neutral slate. Evidence colours: recording blue #2C5F80, AI plum #66478E, manual brown #84552B, revision indigo #3D4FA8. The site's native system sans throughout, tabular numerals for recorded times. Light only, like the rest of the site.

Layout:

```
shared header                                        Download

┌ ribbon (verified only) ──────────────────────────────────────┐
│ (seal) Verified clemii message                 [Private proof] │  verdict band
│        The signed capture and edit record matches.             │
│        [✓ Mac signature] [✓ Unchanged] [✓ clemii receipt]       │
├───────────────────────────────────────────────────────────────┤
│ (A) Alex  self-declared · Signed 1 Aug 2026, 14:00             │
│ The actual signed words, large, navy                           │
│ [voice] [local AI] [manual]                 Explore its history │
└───────────────────────────────────────────────────────────────┘
 (i) Verifies the signed history, not the author's identity or the truth. How verification works

(clemii) How this message was made        Follow the wording.
         "The complete history ..."        original / changes card
 rail of coloured event tiles + times      AI share meter, audio note
 green signature tile                      private comparison

 technical details / signed activity

┌ lilac to peach panel ────────────────────────────────────────┐
│ brothers before the globe   MADE WITH CLEMII                  │
│                             Give your words a story, too.     │
│                             Download for Mac   Learn more     │
└───────────────────────────────────────────────────────────────┘
privacy note                     Privacy  Legal notice  [English|Deutsch]
```

The verdict is attached to the message it judges: the band is the top of the card, its colour, seal symbol and heading colour change together, and the state never depends on colour alone (tick, cross, clock, withdrawn, link, search, cloud). Failure states keep the card and band but have no message, history or invitation, a grey sky instead of the brand halos, and a plain "What you can do". The sad mascot keeps a reader company on benign failures (expired, revoked, incomplete link, no proof); a record that does not match gets no mascot.

clemii's avatar is a guide for the history only, speaking its introduction in a bubble. It never stands beside the author or the verdict, where it would read as clemii vouching for a person or their words. An anonymous author is a neutral person symbol.

## Review against the brief

The signed message is the headline, not another marketing slogan. Event types and truthful language do more work than decoration. A typed-origin record never inherits microphone claims. Local AI is explicitly labelled even when a persona has a name. Version 1 events do not receive invented timestamps. Self-declared author names remain visibly self-declared. The limits callout sits directly under the message; the audio note and the technical disclaimer stay. The checks list names only what verification actually covered.

All content is derived locally from the already verified manifest. No new API, tracking, external images, model, or WebGL scene; the art is local WebP and loads lazily below the evidence. Responsive history remains in chronological DOM order and keyboard accessible. Motion is limited to the seal's stamp, the loading spinner and skeleton, all off under Reduce Motion.

## Verification

Use signed browser fixtures for voice plus AI, voice without AI, anonymous, long names and messages, typed origin, mixed voice/typing revisions, and legacy proofs. Capture desktop (1440) and phones (390, 320) in English and German. Check exact, formatting-only and mismatching received text, valid download destinations, private fragment preservation, and every failure state: loading, missing key, expired, revoked, mismatch, not found and unavailable. Run the required type, server, API contract, and browser checks.
