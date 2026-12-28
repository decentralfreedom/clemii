# Visual landing journey

## Goal

A visitor understands clemii as a local voice interface for familiar Mac apps and can download the notarized alpha. The original 3D object and app constellation carry the first impression. Product limits are available without making the hero dense.

## Invariants

- Downloads retain the immutable release URL and matching release-note flow documented in `private-alpha-download.md`.
- A decorative scene must never block navigation, scrolling or downloading.
- Both Vite development and the production server render the same 3D hero and rose. The lighting loader accepts raw KTX2, the gzip archive, or the two gzip layers observed through the production edge in WebKit. Decoding is bounded to two layers and the KTX2 format is then strictly validated. The versioned archive response uses `no-transform` to prevent further proxy recompression; its renamed URL avoids stale edge entries while preserving identical artwork bytes. The real Vite-server journey in `tests/studio-lighting.spec.ts` covers both scenes in Chromium, mobile Chromium and WebKit; the production scene and missing-asset journeys cover static-file delivery and fallback.
- The hero and rose share one locally hosted, prefiltered studio-lighting download. They do not run PMREM convolution in the visitor's browser. The KTX2 asset retains six reflection levels and independently disposable GPU textures. A failed lighting request keeps the static artwork and controls usable; leaving the page during loading cannot mount an abandoned scene. Regenerate the asset with `node scripts/bake-studio-environment.mjs` when upgrading Three.js's PMREM format. The loading-failure journey is covered in `tests/entrance.spec.ts`.
- WebGL or module failure retains the CSS clemii illustration and all app icons.
- Reduced-motion visitors see the complete composition without entrance or pointer animation.
- The entrance is finite and ends on wheel, keyboard or touch input. No visible skip or replay controls are shown, as requested.
- The hero shows two small superhero brothers flying round a globe; they are alive for as long as the hero is on screen, and still for visitors who ask for less motion. The scene suspends when hidden or offscreen.
- The entrance turns the logo into the brothers: the header's mark stands in the hero from the first paint, and the 3D scene takes over from it in place, face-on and in its own colours. Its globe swells into the globe of water and its ring leans back into the orbit; each ribbon runs off from its tip as a stream of drops, the drops flow round the globe and gather into one drop per brother, and each brother forms inside his drop, clemii first, while its water runs back into his cape and splashes. Then the greeting: open eyes, then glad and waving, while a heart rises. With reduced motion the finished scene shows at once, without logo or water. Nothing of them is cut off by the hero's edge. The page does not request microphone access.
- The button fades in during entrance; hover and press preserve the background, text colour and position of the header and both landing download actions. Keyboard focus retains a visible outline.
- The beta assistant, macOS 15 / Apple silicon requirements, optional 16 GB recommendation and online-task exceptions remain clear in FAQ disclosures.
- The local-intelligence chapter and the footer say clemii is local by default, never that everything always stays local: the user's own ChatGPT plan is an opt-in engine for Live Write and the assistant. The homepage story names it neutrally ("your own cloud AI plan"); the FAQ names ChatGPT and OpenAI and says per feature what is sent, matching the app's consent dialogs and section 7 of the privacy policy.
- Optional verification links to the complete proof explanation and limits. No new tracking is introduced.
- Below the hero, public-domain art tells a story about voice, human expression, ownership and personal creativity. No generated images or product feature showcase is used. Visible source credits link to the original rights statements.
- Artwork is hosted locally, lazy-loaded with responsive sizes, and has intrinsic dimensions and descriptive alternative text. Decorative duplicates are hidden from assistive technology. Image failure does not hide the narrative or download.
- From the hero, a voice-signal transition unfolds into a continuous art composition. Typography overlaps artwork, Liberty bleeds into the local-intelligence composition, and the printing-press scene resolves into the same canvas as the FAQ and download. Semantic sections remain for navigation. Source credits belong to their figures; no image request depends on Wikimedia or museum servers.
- A small clemii cameo peeks from the marble collage, with its face visible and lower body occluded by a foreground strip. Its fingers sit in front of that same strip. It stays attached to the artwork during scrolling. The thinking companion is a small still avatar within the Vermeer workspace's toolbar, not a floating overlay. The illustrations are not app controls or live microphone states. Online actions and optional publishing remain explicit exceptions. At the user's request, open-source copy is written for release, linked to the existing repository; this does not publish the repository.
- A locally hosted CC0 pearl/lilac Three.js rose extends between the freedom and local-intelligence compositions. Its 18 separate petal meshes remain closed until the bud is comfortably visible, then open gradually over approximately half a viewport of native scrolling and close when scrolling back. Elapsed-time damping smooths the petal movement even when rendering is slow, with its clock reset after idle or hidden intervals; entering view alone does not play the animation. It loads near the viewport and renders only during changes. Its CSS size is independent of its capped drawing buffer; it cannot expand the layout through ResizeObserver. Static artwork remains when the module, model asset or WebGL fails. Reduced motion shows the fully open rose with no pointer response, and offscreen or hidden scenes do not render.
- Colour treatments, the command symbol and portrait distortion are CSS/SVG. Collage strips respond to fine-pointer hover only when reduced motion is not requested; there is no repeating story animation.
- Story companions are still pictures of the hero's own clemii figure (posed and photographed by `scripts/generate-mascot.ts`), with no extra WebGL context, scroll listener or animation loop. All visible brand names use lowercase “clemii”.
- After the local-intelligence chapter, a blue-ink printing-press collage on the continuous light canvas closes the narrative with optional Verified Messages. A public-domain woodcut becomes fragmented digital voices; one continuous line leads to signed message history. It never presents its illustrative typography as a real proof, human-origin detector or identity guarantee. No flashing or continuous glitch animation is used.

## Scenarios and tests

All automated scenarios live in `tests/landing.spec.ts` and run on desktop Chromium, mobile Chromium and WebKit, except the hover check which is desktop only.

| Journey | User outcome |
| --- | --- |
| LANDING-001 | Read the headline, see app imagery and download without icon/button overlap or horizontal scrolling. |
| LANDING-002 | Read the promise in the hero ("Think out loud, and your Mac keeps up."), then open hardware, offline, cloud-engine ("Does anything leave my Mac?") and beta disclosures using keyboard or pointer. |
| LANDING-003 | Continue to see the illustration and download if WebGL is unavailable or the scene module cannot load. |
| LANDING-004 | Reduced motion shows content immediately and keeps collage fragments still on hover; Escape ends entrance without blocking content. |
| LANDING-005 | Hover and press preserve the background, text colour and position of the header, hero and closing downloads. Keyboard focus remains visible. |
| LANDING-006 | Read the continuous composition, load four locally hosted source images, inspect their credits, and see a listening character in the portrait and a pictured companion in the personal workspace. The open-source link points to the app repository. Headlines and figures stay within responsive bounds. The removed Steve Jobs chapter is absent. Test: `LANDING-006 keeps each locally hosted artwork with its story and credit`. |
| LANDING-007 | The story remains readable and downloads remain available if its artwork cannot load. Test: `LANDING-007 keeps the narrative and download usable when artwork fails`. |
| LANDING-008 | The small mascot cameo remains attached to the marble collage while scrolling and stays within its artwork on mobile and desktop. Test: `keeps the mascot cameo within the artwork as the page scrolls`. |
| LANDING-009 | Scroll repeatedly through the flower and resize the window without canvas/layout growth, browser errors or horizontal overflow. The scene stops rendering at rest and offscreen; WebGL failure retains a visible static bloom. Tests: `flower stays bounded during scrolling and resizing`, `flower keeps its static artwork without WebGL`, and `flower stops drawing when idle and offscreen`. |
| LANDING-010 | See a closed bud before scrolling, then a visibly wider half-open and open rose. Scrolling back closes it; reduced motion remains open. Tests: `rose opens with native scroll and closes when scrolling back` checks rendered pixel widths, and `rose stays open with reduced motion and survives a missing model` covers the static alternatives. |
| LANDING-VM-001 | Follow the privacy section's optional verification link to the complete explanation, including proof limits. |
| LANDING-VM-002 | Read the closing printing-press-to-AI collage and follow its keyboard-accessible verification link. Optionality and proof limits remain clear. Test: `LANDING-VM-002 closes the story with message history without promising human identity`. |

Inspect screenshots for material quality, readable copy, the app constellation, button spacing and mobile proportions. Check pointer distortion and the finite entrance in the running browser.

## Shared public navigation

LANDING-NAV-001: home, Verified Messages, releases and legal pages use one full-width Header component. Right-aligned links include the public app GitHub repository, Verified Messages, Community (clemii's Discord server, opened in a new tab like GitHub) and the existing download. Privacy and releases remain in the footer. On mobile the compact header shows the brand, an Apple-marked “Get started on macOS” action immediately left of the menu toggle. The expanded menu fills the viewport, hides the compact header action, and shows large links with a single Apple-marked download action at its bottom. The hero remains below the header in document flow. Escape or the close toggle closes the menu; keyboard focus returns to the toggle. At 320px the logo mark remains while its wordmark yields space to the controls.

LANDING-NAV-002: headers scroll away normally. On the main landing page only, a thin reading-progress line stays fixed at the top, without dots or section markers. It follows native scrolling in both directions and recalculates on content-size changes. Reduced motion removes easing.

LANDING-NAV-003: an open mobile menu locks the page against background scrolling
and keeps keyboard focus within the header. Closing restores the original page
position and normal scrolling. Navigating away or resizing to desktop releases
the lock. On short viewports, only the menu can scroll so every link stays
reachable. The nested mobile download dialog retains its own keyboard handling;
closing it returns to the still-locked menu, then closing the menu unlocks the page.

These journeys are covered in tests/navigation.spec.ts and the nested dialog
case in tests/mobile-download.spec.ts across desktop Chromium, mobile Chromium
and WebKit. Real-device Safari touch and browser-toolbar behaviour remain a
manual check beyond the automated WebKit coverage.

## Entrance recovery

LANDING-FOOTER-001: on a phone, the brand and description sit above two columns:
Product, and beside it Free tools (Kostenlose Tools) over Legal. From 640px the
three groups are columns below the brand; from 1024px brand and groups share one
row. Groups and their links are left-aligned, and labels
stay on one line except German's longest at 320px. Links remain
readable without horizontal overflow at 320px, in English and German. Covered in
`tests/footer.spec.ts` across Chromium, mobile Chromium and WebKit.

LANDING-TOOLS-001: below the closing download, one quiet line names the two free
browser tools, the microphone test and audio to text, and links to them in the
page's language. Covered with the footer by SEARCH-007 in `tests/footer.spec.ts`.

LANDING-ENTRY-001: the whole entrance is CSS and starts with the first paint on every device and network: it never waits for the scene, hydration or a loader. The headline fades in from 20% opacity for 0.9 seconds from the first paint: it is never fully transparent, so Chrome counts it as the largest contentful paint with the first paint instead of seconds later; the header fades for 1.05 seconds after 0.12 seconds; the download for 0.7 seconds after 1.1 seconds. Movement does not shift layout or blur the header. The logo stands in its place from the first paint, without an entrance of its own. On the same calendar icons arrive for 1.15 seconds after 1 second plus their 0.08-second stagger; paths for 1.5 seconds after 0.85 seconds; the background texture for 2.4 seconds; and the halo for 1.4 seconds after 0.3 seconds. The 3D scene is an enhancement: when it is ready it takes over from the flat logo in 0.15 seconds, in place, since its first frame is that logo at rest, and turns it at once into water and into the brothers. It plays when the hero is in view at the top of a visible page and the visitor has not asked for less motion; otherwise the finished scene takes over. The scene never replays or moves the text. `tests/entrance.spec.ts` holds the scene and checks this one calendar from the first paint, the flat logo standing in, and the takeover and opening once the scene is released.

LANDING-ENTRY-002: 3D artwork is a separate dynamic import, requested at hydration together with its lighting, each downloaded once. The lighting is not preloaded in the head: Safari never hands a `<link rel="preload" as="fetch">` to the later `fetch()` and downloaded it twice (measured: 303 KB twice per cold load). There is no deadline and no late path: the hero is whole with the flat logo from the first paint, however late the scene arrives. Save-Data or 2G keep the flat logo and download no 3D. Reduced motion shows the finished scene without the opening. The scene retains bounded rendering, visibility suspension and resource cleanup. User Timing marks (`clemii:scene-code`, `clemii:lighting`, `clemii:compiled`, `clemii:first-frame`, `clemii:opened`) show each step in any browser's performance tools.

LANDING-ENTRY-003: with every application JavaScript request held back, the production page plays the whole entrance, flat logo included, as soon as its CSS applies. The browser test requires the text and the flat logo to be fully visible within 2.5 seconds of observing the production CSS, allowing scheduling margin.

LANDING-ENTRY-004: failed application JavaScript leaves the prerendered page readable, and ordinary links still navigate. Interactive enhancements require JavaScript; the public content does not. Tests: `tests/entrance.spec.ts`, plus failure, reduced-motion and keyboard journeys in `tests/landing.spec.ts`.

LANDING-ENTRY-005: trusted SSR hydration scripts are externalized using an HTML parser, so interactive controls work under the existing `script-src 'self'` policy for mixed case, whitespace and malformed closing-tag syntax accepted by browsers. Source positions preserve script order and exact hydration data, including escaped NULs. Comments, inert templates, JSON-LD and attributed scripts retain their original bytes; an unclosed hydration script fails the build. `tests/prerender-scripts.spec.ts` exercises the actual build and browser interaction under CSP. `scripts/prerender/externalize-scripts.test.ts` covers exact preservation and repeated scripts in CI. This build transform is not an HTML sanitizer and never handles private proof contents.

LANDING-ENTRY-007: the router's hydration data ($_TSR) is loaded as deferred scripts in the head, in front of the app module. Deferred and module scripts run in document order after parsing, so the module always finds the data and the first paint never waits for it. Left at the end of the body, WebKit could start the module first, hydration failed and React removed the whole page (seen on the German redirect). If the data still never arrives, the app renders fresh instead of hydrating, so the page stays. Covered in `tests/entrance.spec.ts`.

LANDING-ENTRY-008: each page loads its own code on demand, and its own stylesheets are linked in its prerendered head, so the first paint is already styled (no full-screen logo before the landing's styles arrive). Its code chunks are announced with `modulepreload`. `tests/entrance.spec.ts` checks that every stylesheet a page uses was linked in its first HTML; `tests/prerender-scripts.spec.ts` checks the prerender links a page's chunk CSS.

LANDING-ENTRY-009: when the landing's stylesheet arrives after its JavaScript (a slow connection), the entrance still plays: it is CSS, so it starts with the first paint, which waits for the stylesheet. `tests/entrance.spec.ts` delays only the landing's stylesheet and expects the header's entrance.

Implementation follows [Vite's async chunk loading](https://vite.dev/guide/features#async-chunk-loading-optimization): retain dynamic scene imports, extracted CSS and automatic dependency preloads. No additional loading framework or global animation loop is introduced.

LANDING-010: the rose opens and closes with actual wheel scrolling; reduced motion presents its open pose, and a missing local model keeps the vector fallback. Covered in tests/flower.spec.ts.

## Mobile-to-Mac handoff

LANDING-DOWNLOAD-002: phone and iPad visitors get an Apple-marked “Get clemii for Mac” action, or the compact “Get started on macOS” header action. It opens a native dialog with device sharing when supported, an email link that opens the visitor's mail app, and copyable public URL. No address is collected, no mail is sent automatically, and no DMG or release-notes popup opens on a phone, even when it taps before the page's script has loaded: `/download` sends a phone (by its User-Agent, `shared/devices.ts`) back to the page it came from, where the button then offers the handoff, and counts nothing. The download link carries no `download` attribute, which would save that page as a file; the DMG arrives as an attachment. The shared URL is always `https://clemii.com/`, never a private proof URL, key, or message. A narrow desktop window retains the real download; iPad desktop browsing receives the handoff. Escape and Close restore focus and normal scrolling. Share cancellation is silent; unavailable sharing and denied clipboard access leave email and a selectable URL available.

Tests: `tests/mobile-download.spec.ts`, the download scenario in `tests/landing.spec.ts`, and the mobile invitation branch of `tests/proof.spec.ts`. Native OS share targets and mail delivery require a real device check; browser tests verify the payload and client-side interaction without sending messages.

The final invitation omits the extra slogan. Its headline has relaxed tracking and a 40px gap before the primary action. “Less input. More instinct.” shares the adjacent ribbon's rotation, and the “Independent by nature” stamp is removed.

LANDING-CACHE-001 / LANDING-CACHE-002: public artwork and app icons use Vite content-hashed URLs with immutable caching. Prerendered and hydrated pages reference the same assets; HTML is revalidated. Responsive WebP candidates, intrinsic dimensions, lazy loading and public attribution remain available. Covered in `tests/public-assets.spec.ts`; see [asset delivery](../operations/asset-delivery.md).

LANDING-CACHE-003: a missing asset answers 404 with `cache-control: no-store`, so neither Cloudflare nor the browser keeps the miss. During a rolling update a page from the new instance can ask the old one for an asset only the new one has; the next request heals instead of leaving the page unstyled for Cloudflare's default browser TTL. Covered in `tests/public-assets.spec.ts`.

LANDING-PAINT-001: the landing and Verified Messages pages apply no CSS or SVG filters at runtime. Editorial colour treatments and the hero icons' soft shadow are baked into WebP files by `scripts/bake-artwork.mjs`, which keeps the untreated sources. Safari renders filters on the CPU in its GPU process; filtered artwork painted near the viewport delayed WebGL frame delivery and froze the hero entrance for about 300 ms. Covered in `tests/public-assets.spec.ts`.

LANDING-LIGHTING-002: the hero and rose both render from the legacy edge-compressed lighting response observed in production WebKit. The normal asset response retains immutable caching with `no-transform`; invalid lighting still falls back without blocking content. Covered in `tests/studio-delivery.spec.ts`.

## Hero preparation

LANDING-ENTRY-006: the hero prepares its final shader variants before drawing the
3D entrance and starts its three-second motion clock on the first prepared
animation frame. Pending preparation retains usable content and the flat logo.
Late readiness never replays the page entrance. Navigating away
releases pending GPU resources; a renderer without parallel shader compilation
still works. Geometry/material construction has its own module, separate from
mounting and lifecycle. `tests/hero-performance.spec.ts` covers pending shaders,
navigation cancellation, extension absence, capped drawing buffers, continued
drawing while the living hero is on screen, offscreen suspension and injected
visibility changes across all browser projects. Unchanged dimensions do not reallocate the drawing buffer.
These deterministic checks do not replace frame-time measurements on Safari.

The hidden-first-frame GPU-fence experiment did not remove the user's Safari
hitch and is not part of the implementation. Its results remain in the
[performance investigation](../design/safari-hero-performance-prd.md).
