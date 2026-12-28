# Meetings

## Promise

What was said becomes a page that can be read, corrected and taken along. It
stays on this Mac, in files other programs can open.

Status: the pages live in `Packages/ClemiiMeetings` and are not in the app yet.
They get their place in the sidebar when clemii can record a meeting. Until
then, look at them with `swift run MeetingsPreview <folder of meetings>`.

## Journey IDs

### MEETING-01 - Find a meeting

1. The page lists all meetings, newest first, under Today, Yesterday or the date.
2. A row shows the title, who spoke, the time and the length. One click opens it.
3. The context menu shows the folder in Finder or moves it to the Trash.
4. Without meetings the page says that they will appear here and stay on this Mac.

### MEETING-02 - Correct what was written

1. Everything on the page is text: click and type. There is no edit mode, no
   toolbar and no Save button. It is saved at a pause and when the page closes.
2. Names, times and checkboxes stand in the margin. They cannot be selected or
   deleted with the text; VoiceOver reaches each as a button.
3. Return inside a turn makes two turns of the same person, each with its own
   time. Backspace joins them. Joining two people keeps every word.
4. Return at the end of a turn starts a note below it. `/` on an empty line
   offers Text, Heading, List and Task; `# `, `- ` and `[] ` do the same.
5. Undo leads back to the start, including who said what.

### MEETING-03 - Say who is who

1. A click on a name in the margin asks for the right one.
2. The new name stands everywhere at once. Taking the name of somebody else in
   the meeting makes the two one person.

### MEETING-04 - Listen again

1. The line at the bottom shows who spoke when. A click or drag goes there.
2. A click on a time plays from there; the word being heard has an orange mark.
3. Without sound there is no Play button.

### MEETING-05 - Take it along

1. The share button copies the text or saves it as Markdown or with times.
2. Each meeting is one folder with `meeting.json`, a Markdown copy and its sound.

### MEETING-06 - Record

Status: the recorder and the pill are built, the recorder tested with artificial
sound. Nothing in the app starts them yet.

1. The meeting has its folder from the first moment, with two sound files: the
   microphone and what the Mac plays. They begin together and stay together.
2. Other headphones or a lost device do not end it. The time in between is
   silence, so what follows keeps its time.
3. The microphone is the one the call listens to, even if System Settings names
   another. Muting in the call does not change it. Without a call it is the one
   of System Settings.
4. If clemii or the Mac fails, the sound up to that moment can be opened. The
   next start completes the meeting.
5. The Mac does not fall asleep by itself while a meeting is recorded.
5. A small pill at the edge of the screen shows a red dot, the time and Stop. It
   can be dragged, remembers its place and never takes the keyboard. It shows no
   names and no text. "No sound" and "Call ended" are the only things it adds.
6. The question before it has Record and Not now, a reminder to tell the others,
   and a menu to never be asked for this app again.

### MEETING-07 - Only my own words under my name

Status: built and tested on recordings; nothing in the app starts it yet.

1. With loudspeakers the microphone hears the call too. After the meeting that
   sound is taken out, into a file of its own. The recording stays as it was.
2. Words the call left behind are dropped, a short "yes" of the person stays.
3. A meeting in which the call made no sound is left alone.
4. A line that only hisses before the call, or first words that arrive late,
   do not spoil the rest of the meeting.

## Trust invariants

- Nothing is recorded without a click, and a recording that cannot start leaves
  no empty meeting behind.
- The call sounds as before: its sound is only listened to, never changed.

- The page uses no network and logs neither words, names nor titles.
- Saving replaces a file as a whole or not at all.
- A folder that cannot be read is left untouched, and a file of a newer version
  of clemii is refused instead of being cut down to what this one understands.
- An id from a file never leads out of the meetings folder, and a new meeting
  never uses a folder that exists.

## Checks

`swift test` in `macos/Packages/ClemiiMeetings`, which includes random editing
with undo and a two-hour meeting. For a real crash, set `CLEMII_CRASH_TEST` to an
empty folder, run `swift test --filter killed`, kill it and run it again.
