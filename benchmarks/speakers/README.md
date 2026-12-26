# Speakers

Who speaks when: the audio-to-text page, and the two models the Mac app could use through
FluidAudio 0.18.7. Measured on 26 December 2026 on an M-series Mac.

The recordings are the [AMI meetings](https://groups.inf.ed.ac.uk/ami/corpus/) (CC BY 4.0,
English, headset mix) in the [usual split](https://github.com/BUTSpeechFIT/AMI-diarization-setup).
Settings are chosen on the 18 development meetings and results reported on the 16 test meetings.
The score is the diarization error rate over whole meetings, overlap included, without
tolerance at changes of speaker.

The error depends on how the reference marks speech, so both usual references are given.
"Words" marks sentences and counts the silence inside them as speech. "Aligned" marks each word
and is what NVIDIA reports. "Wrong person" barely depends on it, and matters most for a transcript.

| 16 test meetings | Error, words | Error, aligned | Wrong person, words / aligned | Right number of people |
| --- | --- | --- | --- | --- |
| Web page (segmentation 3.0, WeSpeaker, own grouping) | 21.5% | 37.0% | 4.0% / 6.5% | 15 of 16 |
| Mac, pyannote community-1, Fa 0.1 | 20.3% | 37.3% | 4.1% / 6.5% | 15 of 16 |
| Mac, Nemotron 3, offline | 26.3% | 9.5% | 0.7% / 0.9% | 14 of 16 |
| Mac, Nemotron 3, fast128 | 26.3% | 9.5% | 0.7% / 0.8% | 16 of 16 |

What to keep in mind:

- Nemotron was trained on the AMI training and development meetings, so its development scores
  say nothing and are left out. The test meetings are not in its training list. Other rooms and
  languages can turn out differently; German is not measured yet.
- The web page's thresholds were first tuned on parts of 15 of these test meetings. Its least
  speaking time was chosen on the development meetings, then lowered once so that a quiet person
  in a short recording still counts.
- The 544 minutes took community-1 101 s, Nemotron offline 83 s and fast128 130 s; the last two
  ran at the same time.

## Run it again

```sh
./fetch.sh <data>   # about 2 GB, one file at a time: the university's server refuses more
CLEMII_SPEECH_URL=http://127.0.0.1:4175 bun web.ts <data> test <data>/out/web-test
swift run -c release --package-path mac diarize <data> test <data>/out fa0.1 nemotron-offline nemotron-fast128
uv run score.py <data> test words <data>/out/web-test <data>/out/mac-test-*
uv run score.py <data> test aligned <data>/out/web-test <data>/out/mac-test-*
```

The speech service is `webapp/apps/speech`. Keep `<data>` outside Git.
