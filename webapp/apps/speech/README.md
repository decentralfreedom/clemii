# Speech service

Writes down speech for the audio-to-text page (`webapp/apps/web`). One request is
one piece of speech, at most 30 seconds, and one answer with its words. It runs
Parakeet TDT 0.6B v3 (int8 ONNX, CC BY 4.0) on the CPU with onnx-asr (MIT) and
ONNX Runtime (MIT). It keeps nothing: no audio, no text and no access log.

It has no sign-in and must never be reachable from the internet. The website's
server passes pieces on (`webapp/apps/web/server/speech.ts`) and limits visitors.

## Run it

Put `encoder-model.int8.onnx`, `decoder_joint-model.int8.onnx`, `vocab.txt` and
`config.json` from `istupakov/parakeet-tdt-0.6b-v3-onnx` (the commit pinned in
`webapp/apps/web/shared/transcription.ts`) in one folder outside Git. Then:

```sh
uv sync
CLEMII_SPEECH_MODEL_DIR=/path/to/model uv run python server.py
uv run python -m unittest
```

Start the website with `CLEMII_SPEECH_URL=http://127.0.0.1:4175`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `CLEMII_SPEECH_MODEL_DIR` | required | Folder with the model's files |
| `HOST`, `PORT` | `127.0.0.1`, `4175` | A private address only |
| `CLEMII_SPEECH_THREADS` | 2 | CPU threads for one piece |
| `CLEMII_SPEECH_WORKERS` | 1 | Pieces at the same time; more are answered 503 |

Not deployed yet. Before that: a container image, a load test on the server, and
the page's privacy policy text.
