# Audio to text

A visitor wants a transcript of an audio or video file (a voice memo, an MP3, a
video) without uploading it anywhere, and wants to save it as text or subtitles.

AUDIO-001: `/audio-to-text` (English) and `/de/audio-transkribieren` (German, du
form) and the tool's worker files under `/tools/transcribe/` are the only
responses whose Content-Security-Policy differs from the site's: `script-src`
adds `'wasm-unsafe-eval'`, nothing else changes. They also send
`Cross-Origin-Embedder-Policy: require-corp`, which with the site-wide
`Cross-Origin-Opener-Policy: same-origin` makes the page cross-origin isolated,
so the speech runtime can use several CPU threads. Every other response keeps
the strict policy and no COEP (`server/http/tool-headers.ts`). A dedicated
worker takes its policy from its own script, so the worker files need the same
headers; with the strict policy on the worker the tool fails (AUDIO-006).

AUDIO-002: the page is prerendered and indexable (title, description,
canonical, reciprocal hreflang, sitemap, llms.txt) and fits 320px without
horizontal scrolling, in light and dark appearance. Opening it loads no
runtime, WebAssembly or model: those load only after a person adds a file.
Below the tool, self-contained sections answer first: how to transcribe for
free; a voice memo, an MP3 or a video on a Mac; how accurate it is (our own
FLEURS measurement, with file set, languages, model and Mac named); size and
length limits; a FAQ that answers "Can I transcribe a YouTube video?" truthfully
(YouTube's own Show transcript, captions in YouTube Studio for owners, files you
have the right to use; never downloading from YouTube); and a Mac-only call to
action for clemii.

AUDIO-003: the drop zone's Choose a file button works by keyboard. Before the
first download the tool states its size (660 MB) and waits for Download and
start; Cancel returns to the drop zone. How it works opens a dialog (never an
inline expansion) naming the engine (Parakeet TDT 0.6B v3 by NVIDIA, int8 ONNX by
istupakov, both CC BY 4.0, linked), the runtime (ONNX Runtime Web and parakeet.js,
MIT), that it runs on the device with all but two CPU cores, and the download
size and storage.

AUDIO-004: progress is honest and has a text value: "Getting ready: x of 660 MB"
while the model downloads, "Analyzing your audio" while the file is decoded,
"Writing it down: n%" by chunks done, then "Done". A polite live region
announces each step and progress in quarters. The little brother (`ClemiiAvatar`)
sits beside the status, decorative and `aria-hidden`, pulsing gently while it
works (still with Reduce Motion). Stop ends the run at once (the worker is
closed) and keeps nothing.

AUDIO-005: the file is decoded to 16 kHz mono in the page, split into chunks of
at most 20 s at the quietest moment, raised to a steady level, and transcribed
in a worker; each chunk's lines appear as soon as it is done, with timestamps.
While it transcribes, the page and the worker make no network request; the page
counts them from Resource Timing (its own and the worker's, from the moment the
file is handed over until the transcript is done) and shows "Network requests
while transcribing: 0" with how to check it in the browser's developer tools.
The test cross-checks that number against the browser's own request log. The
start event is sent before that window, the completion event after it, with the
page, a length bucket and the model id only (`POST /events/transcription`,
`server/analytics.ts`; nothing with Do Not Track or Global Privacy Control).
Copy, Download .txt and Download .srt save the transcript through a Blob and an
`<a download>`, which the policy allows. The model is kept in Cache Storage, every
32 MiB part checked against its SHA-256 (`shared/transcription.ts`), so the next
visit asks nothing and downloads nothing.

AUDIO-006: with the site's strict policy on the worker, WebAssembly cannot
compile and the tool says the model could not be loaded: the path-scoped policy
is needed and sufficient.

## Model delivery

The page may connect only to its own origin, so the model is served by this
server at `/models/<id>/<revision>/<file>.<nn>.bin` in parts of 32 MiB
(`server/http/model-files.ts`): from `CLEMII_MODEL_DIR` when that directory has
the file, otherwise as a byte range of the file at the pinned upstream commit
(`CLEMII_MODEL_UPSTREAM`, `https://huggingface.co` unless set). The server checks
each part's SHA-256 before sending it, keeps verified parts under
`<data directory>/models` so upstream is asked once per server (660 MB on the
data volume), answers `public, max-age=31536000, immutable` and never caches a
failure. Parts stay under Cloudflare's 512 MB
per-file cache limit, and `.bin` is an extension Cloudflare caches by default,
so the edge keeps them; visitors' browsers only ever talk to clemii.com.

## Measurements (24 December 2026)

MacBook Pro, Apple M5, 16 GB, macOS 27.2.1, while the owner was using it.
Chromium 151 (Playwright's headless shell), the tool page from the test server
with the model from a local directory.

| What | Result |
| --- | --- |
| Word error rate, first 20 FLEURS test clips, the tool | English 4.10%, German 4.67% |
| Same clips, same model natively (parakeet-mlx) | English 4.78%, German 4.00% |
| 10-minute file (63 FLEURS clips), 5 runs | total 59.5 to 66.3 s (median 61.3 s, 9.8x real time); first text after 4.2 to 5.3 s (median 4.5 s) |
| Model ready, cold from localhost / warm from Cache Storage | 2.3 to 3.4 s / 2.3 to 2.8 s, plus the 660 MB download on a real connection |
| Browser memory (all processes) with the 10-minute file | 1.7 to 2.2 GB warm, 3.3 GB on the run that downloaded |
| Long tasks on the page during a 10-minute transcription | none (no task over 50 ms) |
| Lighthouse 13.8 (mobile, simulated), `/audio-to-text` | Performance 100, Accessibility 100, LCP 1.4 s, CLS 0, TBT 0 ms (German page: 99, CLS 0.072 from the site-wide language hint) |
| Formats through the page | Chromium: MP3, MP4, MOV, WebM, Ogg Opus, M4A, FLAC, WAV all transcribed. Playwright's WebKit: MP3, MP4, WebM, Ogg Opus, FLAC, WAV; it cannot decode AAC in M4A or MOV (a limit of that build; Safari was not measured) |

Safari itself was not measured: WebDriver needs "Allow remote automation", which
only the owner can turn on. Playwright's WebKit runs the whole pipeline
(cross-origin isolated, threads), but its contexts are ephemeral, so it keeps no
model between visits.

Normalisation: NFKC, lower case, punctuation removed (apostrophes kept), scored
with jiwer, as `benchmarks/speech-models`. FLEURS is clean read speech and 40
clips are a small sample; noisy recordings score worse.

Tests: `tests/audio-to-text.spec.ts` (AUDIO-005 and AUDIO-006 need
`CLEMII_MODEL_DIR` with the model and are skipped otherwise), `server/http/tool-headers.test.ts`,
`server/http/model-files.test.ts`, `server/analytics.test.ts`, `server/config.test.ts`.
