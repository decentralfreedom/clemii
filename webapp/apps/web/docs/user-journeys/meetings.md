# Recordings on the web

A visitor comes back to what they recorded: read it, correct it, listen, take it along. No account.

`/recordings` and `/de/aufnahmen` open by themselves after a recording or a file on `/audio-to-text`
(AUDIO-002, AUDIO-004). They look like Meetings in clemii for Mac on purpose: the list at the left,
Share in the left corner of the page, title, date, people, the voice line in the people's colours,
and the text in turns with a bar in the colour of whoever speaks. A meeting is the same document in
both (`webapp/packages/transcript`). The Mac has the summary in the middle and the transcript beside
it; the web has no summaries, so the transcript is the page.

MEET-001: text, corrections, names and sound are kept in the visitor's browser (IndexedDB, `src/meetings/store.ts`)
until they delete them, and are there after a reload. "Privacy" under the list opens a small window: where the audio goes and that
text and sound are kept only there, and the way to have it all on a Mac. Before the first recording the page says it without a click.
The open meeting stands after the # of the address, so no server learns it. Text is changed where it
stands; a corrected word keeps its time. An emptied turn is removed when it is left. Share copies the
text or saves text, times, Markdown, subtitles or the recording; it never deletes. Delete stands in the
list and asks first. A phone shows the list or a meeting, not both.

MEET-002: a time plays from there, the word being heard is marked, and the voice line works by
keyboard. Two names for one person can be made one. Voices are told apart only when asked
(AUDIO-008 in audio-to-text.md).

MEET-003: when the browser refuses to keep a meeting, the page says so, keeps it open and the browser
asks before the page is closed. When only the sound finds no room, the text is kept.

MEET-004: the pages are not indexed. The line about the Mac app stands on top as on
`/audio-to-text`; closed, it is back after six hours. It speaks of
recording meetings, so neither page must go live with it before the released Mac app can do that. The download also stands under the list.

Safari deletes what a site keeps after seven days of browsing without using the site. The page asks for
lasting storage after a recording, but nothing we found promises that this lifts the limit, so Safari
gets a sentence about it. Not measured yet: a week in a real Safari.

MEET-005: one field above the list finds a meeting by anything in it: title, names, date, every word
that was said. Each word typed must be there, also inside longer words; capitals and accents do not
matter (`src/meetings/find.ts`, the same rule as in clemii for Mac). The row shows the passage. The words are
marked in the open meeting while one types, without moving it; a click or Return goes to the passage.
Escape clears. What is searched for never leaves the browser and does not stand in the address.

## Later

Notes between turns, meetings of the Mac app, accounts and sync.

MEET-006: the web writes down 10 minutes of one recording or file. Of a longer file the first 10 are
kept, the page says so and the Mac app is offered under the text. "Keep recording" goes on only until
the 10 minutes are full; in the last minute the seconds left are shown.

MEET-007: "AI summary" stands beside "Tell people apart". It opens a small window that says the
Mac app writes the summary, and the download. The website itself writes none and sends no text anywhere.
