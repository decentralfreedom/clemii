# Meetings

## Promise

What was said becomes a page that can be read, corrected and taken along. It
stays on this Mac, in files other programs can open.

Status: in the app, under Meetings in the sidebar. The parts live in
`Packages/ClemiiMeetings`; `Clemii/Meetings` connects them. Calls in Zoom, Teams,
Meet and the others are recognised by what macOS reports about their sound;
which of them were tried for real is listed under Checks.

## Journey IDs

### MEETING-01 - Find a meeting

1. Meetings takes the place of the sidebar: the way back to clemii, a
   plus, search and all meetings, newest first. The newest opens by itself. Back leads
   to the page that was open before.
2. A row shows the title, when it was and how long. One click opens it beside the
   list; what was typed in the one before is saved.
2a. Search above the list finds a meeting by anything in it: title, people, day, notes and
   every word that was said. Each word typed must be there, also inside longer words;
   capitals and accents do not matter. The row shows the passage. While one types, the
   words are marked in the open meeting and nothing moves. A click or Return opens the
   result at the passage, and the transcript comes for it if it is away; the choice to
   see it stays as it was. Escape or the cross clears. The website finds the same way.
3. A right click offers what Share offers on the page, a new summary and Delete.
   That or the Delete key deletes it. Command or Shift and a click select
   several, which are deleted together; selecting opens none. It lies in the Trash of the Mac
   until that is emptied.
3a. Behind the plus: Add File, Record Now, an example.
3b. Going into Meetings the page before comes closer and dissolves while the new one
   rises into focus; going back is the reverse. With Reduce Motion it only fades.
4. A meeting without text says "Writing it down" or "Not written down yet".
5. Without meetings the page offers Record, Add File and an example.

### MEETING-02 - Correct what was written

0. The page in the middle holds the notes: summary, tasks, decisions and whatever
   a person adds. The transcript stands at its right as a sidebar. One
   button, always in the same spot, slides it out and in; the choice holds for every
   meeting and after a restart. In a narrow window it stands over the page and only
   when asked for. Both can be edited.
1. Everything on the page is text: click and type. There is no edit mode, no
   toolbar and no Save button. It is saved at a pause and when the page closes.
2. Names, times and checkboxes are drawn beside the text. They cannot be selected or
   deleted with the text; VoiceOver reaches each as a button.
3. Return inside a turn makes two turns of the same person, each with its own
   time. Backspace joins them. Joining two people keeps every word.
4. Return at the end of a turn starts a note below it. `/` at the beginning or after
   a space offers Text, Heading, List, Task and Highlight and filters while one types;
   Return takes one, Escape or going on writing leaves the text as it is. `# `, `- `,
   `[] ` and `> ` do the same in any block. "+" and a grip beside a block add, move,
   turn, double or delete it, or all that are selected. Escape ends dragging.
4a. The last line is a block like any other. Return on an empty point ends the list,
   Return at the beginning puts an empty line above and leaves tick, time and words
   alone, Shift and Return breaks the line inside the block. A click below everything
   starts one new line.
4b. Copied blocks are pasted as blocks, and as Markdown or HTML elsewhere. Pasted
   Markdown becomes blocks; a time comes along only within the same meeting.
4c. The caret is the system's own, as tall as the letters beside it.
   Command-F finds within the notes or the transcript; the other keys stand in the list of keyboard shortcuts.
5. Undo leads back to the start, including who said what.
6. Selected notes show a "Change" button under them; Command-J does the same, also for
   the line the caret is in. A bar opens right there: describe the change, or take
   Shorter, Simpler, Professional, Fix Mistakes or As a List with the arrows and Return.
   While clemii writes, light passes over the words. The answer then stands in the page,
   tinted: Return keeps it, Try Again writes another one, Escape brings the old words
   back, and a further wish goes on from the answer. Clicking or typing elsewhere keeps
   it; leaving the meeting before that does not. Nothing is saved before it is kept, and Undo takes it back in one step. The model
   on this Mac writes it. What nobody said is refused, not made up. Tasks stay tasks.
7. All notes share one line height and one left edge. A note's time
   appears behind its last word while the pointer is on it, and is gone otherwise.

### MEETING-03 - Say who is who

1. A click on a name, above a turn or under the title, asks for the right one.
2. The new name stands everywhere at once, in the notes too. Taking the name of somebody else in
   the meeting makes the two one person. The same box lists the other voices: a tick
   says "same person", taking the tick away separates them again, also later: every turn
   and the notes whose name had changed. A note that named both keeps the new name.

### MEETING-04 - Listen again

1. One line under the people: play or pause, the voices in the colour of who spoke,
   the time. A click or drag goes there. Nothing changes its size or place when it
   plays. Out of sight, a pause button stands beside Share. Share and the
   summary button share one piece of glass at the left edge and never move; the right corner has
   only the button of the transcript, filled while the transcript is open.
2. A click on a time plays from there; the word being heard has an orange mark.
   In tasks and decisions a few words are underlined: when, how much, or what it is
   about. A click on them plays the moment too. Nothing else is marked, and there is
   nothing to switch on or off. Without a recording the transcript opens there.
   They can be selected and edited like all other words.
3. Without sound there is no such line.
4. Every recording plays about equally loud (-19 LUFS, ITU-R BS.1770). The files
   stay as they were recorded.

### MEETING-05 - Take it along

1. Share sends the page where macOS can send it (Mail, Messages, Notes, AirDrop),
   copies the notes or the transcript, or saves it as Markdown or with times. A right click
   on the meeting in the list offers the same. Nothing
   leaves the Mac before somebody chooses where to. A new summary is asked for with a
   right click on the meeting in the list.
2. Each meeting is one folder with `meeting.json`, a Markdown copy and its sound.

### MEETING-06 - Record

0. **Record** on the Meetings page, **Record Meeting** in the menu bar, or the
   question from MEETING-08 starts it. The first time macOS asks for the
   microphone and for system audio.
1. The meeting has its folder from the first moment, with two sound files: the
   microphone and what the Mac plays. They begin together and stay together.
2. Other headphones or a lost device do not end it. The time in between is
   silence, so what follows keeps its time.
3. The microphone is the one the call listens to, even if System Settings names
   another. Muting in the call does not change it. Without a call it is the one
   of System Settings.
4. If clemii or the Mac fails, the sound up to that moment can be opened. The
   next start completes the meeting.
5. The Mac does not fall asleep by itself while a meeting is recorded. Closed or put to
   sleep, the recording pauses and stays paused after waking, and clemii says so: nobody
   expects it to listen when the Mac is opened hours later.
6. A small pill of clear glass at the right edge of the screen shows the meeting
   symbol, a red dot, the time and Stop. Nothing in it blinks; a red line
   grows evenly round its edge for a minute and runs out in the next, without
   steps or jumps, and stands still in a pause. It can be dragged anywhere,
   remembers its place and never takes the keyboard. "Paused", "No sound" and
   "Call ended" are the only things it adds. It shows no names and no words, since
   the screen may be shared.
7. A click opens it, never anything else. It then shows whether "You" or "Others"
   speak, the sound, Mark moment, Pause and Stop. Without a call it says
   "Speaking". It opens away from the edge it stands at.
8. Pause lets go of the microphone and the call. The time until Go on is left out,
   so sound, times and text agree.
9. Mark moment is kept at once, also through a crash. In the text it is a heading,
   "Marked at 12:34", above what was being said; it can be renamed or deleted.
10. After Stop nothing comes to the front. The pill says "Saved" with Open for a
   few seconds, and that the call was silent if it was. Only if clemii is the
   active app does the meeting open by itself. Quitting clemii completes the
   recording first, and an update waits for its end.
11. A call can take the built-in microphone for itself; macOS then hands everybody
   else a far quieter one. The person is lifted back to a usual loudness before
   the file is written, without making pauses louder.

### MEETING-07 - Only my own words under my name

1. With loudspeakers the microphone hears the call too. After the meeting that
   sound is taken out, into a file of its own. The recording stays as it was.
2. Words the call left behind are dropped, a short "yes" of the person stays.
3. A meeting in which the call made no sound is left alone.
4. A line that only hisses before the call, or first words that arrive late,
   do not spoil the rest of the meeting.

### MEETING-08 - Be asked when a call starts

1. A program from a fixed list that both listens and plays for about five
   seconds is in a call. A voice message only listens, a film only plays.
2. A small panel asks "Record this meeting?" with Record and Not now, a reminder
   to tell the others, and a menu to never be asked for this program again.
3. Not now holds until that call is over. The question goes away with the call.
4. When neither sound nor microphone was used for ten seconds, the pill says
   "Call ended". The recording goes on until somebody stops it.
5. General in the settings switches the question off, or on again for the programs
   that are never asked about.

### MEETING-09 - Read it

1. After Stop the page shows "Writing it down" and then the text. It can be
   closed meanwhile.
2. The person at this Mac is "Me", the others are "Speaker 1", "Speaker 2" in
   the order they first speak.
3. With no meeting yet and the models missing, Meetings is set up like an iPhone: one
   thing on each screen. "Set Up" fetches all that is missing: words and voices (25
   European languages, about 790 MB) and, only if nothing here can sum up, Qwen 3.5 4B
   (about 3 GB). The page shows what clemii learns: to listen, who is who, to sum up. A
   small meeting gets its words, names and summary as each part arrives, with the percent
   and, after a few seconds, about how long it still takes. Then "You're All Set".
   Nothing has to be chosen; leaving the page does not stop it, and without a network
   "Try Again" goes on where it stopped. Whoever records before that gets the models
   during the recording. The page shows how far that is. Without a network the recording
   waits, and "Write It Down" tries again.
4. If clemii ends while writing, the next start goes on. After three failed
   tries only a person starts another one.
5. If the voices cannot be told apart, the text comes with "Others".

### MEETING-10 - Get the summary

1. After the text clemii writes the notes by itself: a few sentences, who does
   what, what was decided, what was talked about. The transcript can be read
   meanwhile; the page says "Writing the summary". A meeting that has none gets it
   when it is opened. Only after a failure there is a button, Try Again.
2. It is written on this Mac, unless the user chose ChatGPT for meetings. That
   dictation or Assistant uses ChatGPT is no such choice (MEETING-12). Without a
   model the page offers to choose one; the text is there all the same.
3. Each task and decision must quote words that are in the transcript, or it is
   left out. The time behind it plays that moment. A task nobody clearly took on
   has no name. Things can be missing: it is a draft to correct.
4. What a person wrote stays; the summary is added below and one undo removes it.
   Summarise Again for everything replaces only what clemii wrote, with changes made to it.
   Sentences name no people; tasks do.
5. What was being said at a marked moment stands word for word, with name and time,
   under "Marked by you", first after the summary. The lines
   from ten seconds before to ten seconds after it are given to the model as important.
   The title changes only if it is still the one clemii gave.
6. Dictation goes first. It interrupts the summary, which then starts that part again.
7. Summarise Again asks what matters most: everything, open questions, numbers, or
   somebody's own words. With a wish the summary stays as it is, ticks and corrections too;
   what was said about the wish is added as a section of its own, or a line that nobody said
   anything about it. The same wish asked again replaces its section.
8. Choosing a model on this Mac, or deleting the meeting, ends the sending to ChatGPT before
   the next part. A model on this Mac then writes the summary.

### MEETING-11 - Add a file from somewhere else

0. A recording or a video that macOS can play (m4a, mp3, wav, ogg, mp4, mov) is written
   down like a meeting recorded here, with who speaks, sound to listen to and a summary.
   It stays on this Mac. "Open With" in Finder and the Dock icon take such files too. A file without sound says so and leaves nothing behind.
1. A transcript: Add File, or a file dropped on the window: Teams, Zoom and Meet exports,
   subtitles, Word, RTF, text, Markdown and clemii's own files, up to 10 MB. The
   page opens at once and gets its summary like a recording.
2. Names and times are taken where the file has them. Without times the page shows
   none, and there is nothing to play. A line with a colon alone makes nobody.
3. The file stays as it is. Adding it twice makes two meetings.
4. A file that cannot be read says so and leaves nothing behind.
5. An example meeting can be added from the empty page or the options.

## Trust invariants

- Quitting completes a recording first, from the menu bar too. While a file is still being
  added clemii asks before it quits. An update waits for all of it.
- A meeting put back from the Trash in Finder is in the list again.
- Looking for calls asks macOS which programs use sound. Nothing is listened to
  before Record, and no program or time of a call is stored.

- Nothing is recorded without a click, and a recording that cannot start leaves
  no empty meeting behind.
- The call sounds as before: its sound is only listened to, never changed.

- The page uses no network, apart from the first download of the models, and logs neither words, names nor titles.
- Saving replaces a file as a whole or not at all.
- A folder that cannot be read is left untouched, and a file of a newer version
  of clemii is refused instead of being cut down to what this one understands.
- An id from a file never leads out of the meetings folder, and a new meeting
  never uses a folder that exists.

## Checks

`swift test` in `macos/Packages/ClemiiMeetings`, which includes random editing
with undo and a two-hour meeting. For a real crash, set `CLEMII_CRASH_TEST` to an
empty folder, run `swift test --filter killed`, kill it and run it again.

`ClemiiTests/MeetingsTests` with `CLEMII_MEETING_E2E=1` takes a call with three
voices the whole way to its page with the real models. `CLEMII_PICTURES` set to a
folder draws the pages, light and dark. `CLEMII_SUMMARIES` set to a folder of
meetings prints what the model on this Mac makes of them.

Tried for real: recording by hand and a Google Meet in Safari, alone. Not yet:
a call with others, Teams, Zoom, other browsers, AirPods.

### MEETING-12 Who writes the notes

1. Nobody has to choose: Qwen writes if it is downloaded, otherwise Apple Intelligence.
2. The choice belongs to Meetings, but the page never says who wrote: what counts is
   whether the summary is good. The sparkle button beside Share has "Summarise Again..."
   and "Summary Settings...", as a right click on the meeting has. The settings are a
   small window: whether every new meeting is summed up, who writes (Qwen 3.5 4B, Apple
   Intelligence, Qwen 3.5 2B or the user's ChatGPT plan) and how long the notes are.
3. With nothing there to write, the meeting says "Choose who writes your meeting notes."
   and "Choose…" opens the same list over it. Once a model is ready, the summary that
   waited is written by itself.
4. ChatGPT gets the transcript with the names, and the notes somebody wants changed, only
   after a consent for meetings. Recordings are never sent. When it does not answer, a
   model on this Mac writes and clemii says so.

Tests: `MeetingNotesTests` (who writes, who steps in, consent, forms for Apple's model),
`MeetingsTests.sumsUp` with `CLEMII_ENGINE=apple`. A summary by ChatGPT is checked by hand.

## Speed

Every change of page, the dashboard with its subpages and a two-hour meeting included,
holds the window up for well under a second; most take about 50 ms (`SpeedTests`).
