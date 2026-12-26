# Audio to text

A visitor wants spoken words as text: they speak and read along, or add a voice
memo, an MP3 or a video. No account, no download, one button.

The page (`/audio-to-text`, `/de/audio-transkribieren`) records in the browser and
sends the sound still open, at most 12 seconds, to this site's server about once
a second (`POST /speech/transcribe`, 16 kHz mono 16-bit). The server passes it to
the speech service (`webapp/apps/speech`) and returns the words. Nothing is stored
on the way. `src/tools/audio-to-text/live-session.ts` decides which words are settled.

AUDIO-001: before anything is recorded the page says that the sound goes to
clemii's server in Germany and is not stored; the button's description says it
too. Opening the page sends no sound and loads no model. It is prerendered and
indexable, and fits 320px without horizontal scrolling, in light and dark.

AUDIO-002: the first screen has two ways in, File and Record, under three
lines, one for each person in a meeting, where sound runs into an orange needle
and leaves it as words. Above it stands one low line with the logo, a note about the Mac app, its download and an X. Closing it is remembered (`localStorage` `clemii.mac-bar`); the tool then has the whole screen, also on later visits, and the line never flashes up. Orange marks "now" and
nothing else. Record asks for the microphone and records at once, without a
percentage, in a dark full-screen room (a modal dialog; Escape does not end it).
The sentence being said is large, earlier ones step back. Words are pale while
they may change and settled words never change. Stop and read writes the last
words, releases the microphone and shows the text. Keep recording adds to the same
text and the same tape. A recording ends by itself after 30 minutes or when the
microphone is unplugged, and keeps its text.

AUDIO-003: when the service is busy or away, recording goes on, the page says that
nothing is lost, and the text catches up. If the service stays away for a minute
after Stop, the page says so and offers Try again with the recording it still has.

AUDIO-004: a file is added with File, by keyboard, or by dropping it there. The browser reads its sound and sends only that, in pieces of at most
20 seconds, three at a time (`POST /speech/transcribe-file`); the page shows the percentage written. Files can be 60 minutes and 2 GB at most.

AUDIO-005: a blocked, missing or busy microphone and an unreadable file are named,
and the other way in still works. How it works opens a dialog
that fits the screen without scrolling.

AUDIO-006: with the real service, the spoken test recording is written down
correctly. Run it locally (`tests/audio-to-text.spec.ts` says how).

AUDIO-007: the finished text stands with its times above a tape of its sound.
Selecting a word or a time plays from there; the needle and an underline show the
word being heard. The tape works by keyboard (arrows 5 seconds, Home, End). The
text can be copied or saved as text, subtitles or WAV (16 kHz). New asks first
when the text was neither copied nor saved. The sound stays in the tab.

The speech routes answer only this site's own pages and take at most 30 seconds of
sound per request. A visitor can send 120 live pieces, 240 file pieces and 480 pieces
to find voices in per minute (`server/speech.ts`). In the service live speech goes
first and files take the workers nobody needs. A live piece waits up to 2 seconds
for its turn and a file's up to 8, then the answer is 503 and the page asks again.
`webapp/apps/speech/load.ts` measures the wait when several people speak at once.

## Safari on a Mac

Safari delivers the first five seconds or so of every recording about 20 dB too
quiet (`src/mic-test/capture-settling.ts`). The page records anyway and raises
that part before it is sent. Sound that Safari drops while its audio clock stands
still cannot be brought back.

## Measurements (26 December 2026)

Service with 2 threads and 1 worker on a MacBook Pro M5; read speech from MLS
(German, 195 s) and LibriSpeech (English, 79 s), 12 clips each. A small sample of
audiobooks, not a general accuracy claim.

| What | German | English |
| --- | --- | --- |
| Word error rate, live / in long pieces | 14.7% / 15.8% | 1.1% / 1.1% |
| Same, first 5 s 20 dB quieter, live | 15.0% | 1.1% |

| German, spoken in real time (45 s) | One speaker | Two at once |
| --- | --- | --- |
| First word on the page | 1.1 s | 2.8 s |
| Newest word behind the voice, median / longest | 0.5 s / 2.6 s | 0.6 s / 1.9 s |
| Text complete after Stop | 0.1 s | 0.1 s |

The English speaker of the two waited 11.7 s at worst. The production server is
slower than this Mac; its live capacity is not measured yet.

## Before this goes live

- Deploy the service on a private address and measure how many can speak at once.
- Change the privacy policy, section 10: it still says audio stays in the browser.
- Remove the in-browser engine this replaces (`TranscriberTool.tsx`, `transcriber.ts`,
  `transcribe.worker.ts`, `VoiceRecorder.tsx`, their texts, the headers in
  `server/http/tool-headers.ts` and the model origin).

AUDIO-008: Tell people apart asks the server, only then, to listen once more for
voices. The text then stands person by person, numbered in the order they first
speak, with a line saying the result can be wrong. One voice shows no names. A
name opens a dialog to rename that person everywhere or to make two people one.
Copied text, text with times and subtitles carry the names. After Keep recording
the voices are found again in the whole recording. Neither the server nor the
browser stores what a voice sounds like. The grouping is tested in
`src/tools/audio-to-text/voices.test.ts`.

Below the tool each use has a picture, a title and a sentence;
a question opens in place to
its full answer, and the answers are in the page's HTML. The first screen is the
deck alone: nothing below it shows until the visitor scrolls.
