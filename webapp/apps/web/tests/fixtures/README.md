# Test fixtures

`fleurs-en-000.mp3` is the first English (en_us) test recording of Google's
[FLEURS](https://huggingface.co/datasets/google/fleurs) dataset, © Google,
licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/),
re-encoded as mono MP3 (10.6 s; MP3 because Playwright's WebKit cannot decode AAC). Its transcript: "However, due to the slow
communication channels, styles in the west could lag behind by 25 to 30 year."
`tests/audio-to-text.spec.ts` transcribes it.
