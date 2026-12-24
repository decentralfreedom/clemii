# Microphone test

A visitor wants to check that their microphone works, how loud it is and how it sounds, without installing anything.

MIC-001: `/mic-test` in English and `/de/mikrofon-test` in German (du form) offer a microphone test that runs only in the browser with the Web Audio API. Start asks for the microphone in the click (the `AudioContext` is created in the same gesture, as Safari requires). The tool then shows:
- a live level meter (`role="meter"`, average level and the peak of the last two seconds in dBFS, with an accessible text value updated a few times a second) and a hint: too quiet (peak below -30 dBFS), good, or too loud (peak at -1 dBFS or above, clipping);
- a microphone picker listing the inputs by name once access is granted; choosing one restarts the stream on it;
- a background noise reading over three silent seconds (the quieter half of the frames, so a click does not count);
- recording up to 10 seconds through a same-origin AudioWorklet (`/assets/capture-worklet-*.js`) and playback from memory through an `AudioBufferSourceNode`. No `<audio>` element and no blob or data URL: the Content-Security-Policy stays unchanged;
- Hear yourself: live monitoring to the output, off by default, with a headphones warning and a volume control.

Stop, leaving the page (`pagehide`) or a disconnected microphone stops every track and closes the audio context; the recording is discarded. Audio, device names and levels never leave the browser and nothing is stored. When the microphone first goes live, the page sends one `POST /events/mic-test?page=<path>` with no body. The server counts it as the Umami event `mic-test` with the page only, like a download event (Do Not Track and Global Privacy Control honoured, five a minute per client, same-origin requests only, always 204). The privacy policy, section 10, describes it.

MIC-002: a refused permission shows "Microphone access is blocked" with Try again and a "How to allow access" button that opens a dialog (Safari, Chrome and Edge, Firefox, macOS System Settings > Privacy & Security > Microphone, iPhone). Escape closes it and returns focus to the button. Other failures have their own message: no microphone found, the microphone could not start (busy or unreadable), disconnected, insecure context and unsupported browser. Nothing is counted for a failed start.

MIC-003: both addresses are prerendered and indexable, with their own title, description and canonical, reciprocal hreflang links (English as `x-default`) and sitemap entries. The guide below the tool (how to test a microphone, on a Mac, what the readings mean, hearing yourself, a microphone that suddenly stopped working, background noise, a quiet microphone and an FAQ) is real text in the HTML, written as self-contained answers. Links to the blog's dictation guides render only while those articles are published in that build. The download card states the requirements (Apple silicon, macOS 15 or later). The page fits 320px without horizontal scrolling. The site has no dark theme, so the page stays light with the OS in dark mode.

Tests: `tests/mic-test.spec.ts` (Chromium's fake microphone; the live journeys skip WebKit, which has none) and `server/analytics.test.ts` for the event.
