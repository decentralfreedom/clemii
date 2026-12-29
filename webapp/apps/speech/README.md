# Speech service

Writes down speech for the audio-to-text page (`webapp/apps/web`). One request is
one piece of speech, at most 30 seconds, and one answer: `/transcribe` gives its
words, `/voices` the voices in it, for telling people apart. It runs
Parakeet TDT 0.6B v3 (int8 ONNX, CC BY 4.0) on the CPU with onnx-asr (MIT) and
ONNX Runtime (MIT). It keeps nothing: no audio, no text and no access log. Sound is only
ever in memory, for the length of one request; a test fails if a request opens a file to
write.

It has no sign-in and must never be reachable from the internet. The website's
server passes pieces on (`webapp/apps/web/server/speech.ts`) and limits visitors.

## Run it

Put `encoder-model.int8.onnx`, `decoder_joint-model.int8.onnx`, `vocab.txt` and
`config.json` from `istupakov/parakeet-tdt-0.6b-v3-onnx` (the commit pinned in
`webapp/apps/web/shared/transcription.ts`) in one folder outside Git, together
with the two voice models:

| File | From | SHA-256 |
| --- | --- | --- |
| `segmentation-3.0.onnx` | `onnx-community/pyannote-segmentation-3.0` at `733a93b6473d019a773298e08cefa686894b1854` | `057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25` |
| `wespeaker-resnet34-lm.onnx` | `wespeaker_en_voxceleb_resnet34_LM.onnx` in the sherpa-onnx release `speaker-recongition-models` | `ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b` |

Then:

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
| `CLEMII_SPEECH_WORKERS` | 1 | Pieces at the same time. Live speech goes first; with 2 or more, files leave one free. Who waits too long is answered 503 |

`bun load.ts <folder with WAV files> <people> <seconds> [file minutes]` measures how long
people wait for their words when several speak at once. On an M-series Mac, six people
and a 10-minute file at the same time (26 December 2026):

| Workers x threads | Words after, median | 95% | The file |
| --- | --- | --- | --- |
| 1 x 2 | 1.2 s | 3.3 s | 36 s |
| 2 x 2 | 0.9 s | 3.3 s | 24 s |
| 3 x 1 | 0.9 s | 2.4 s | 15 s |

On the production server (Hetzner cx33, 4 shared AMD processors, limited to 3; 29 December 2026),
one English sentence spoken again and again:

| Workers x threads | People | Words after, median | 95% | Pieces refused |
| --- | --- | --- | --- | --- |
| 1 x 3 | 1 | 1.1 s | 1.8 s | 0 |
| 3 x 1 | 1 | 1.7 s | 2.8 s | 0 |
| 2 x 2 | 1 | 1.2 s | 2.0 s | 0 |
| 1 x 3 | 4 | 3.5 s | 8.0 s | 5 of 49 |
| 3 x 1 | 4 | 2.5 s | 5.8 s | 0 |
| 2 x 2 | 4 | 3.3 s | 6.7 s | 0 |
| 2 x 2 | 6 | 4.4 s | 11.3 s | 11 of 80 |

Production uses 2 x 2: as quick as possible for one person, and four at once lose nothing.
Beyond that words come later; a refused piece is sent again. The website on the same server
answered as fast as before while the service was busy (1 ms).

## Deploy it

`Dockerfile` (built from `webapp/`) holds the service and its models, each checked against
its SHA-256, so the running service downloads nothing. `check-image.sh <image>` starts it as
the server does and asks it once; CI runs both. On the server:

- a private address only, never a domain or a published port on a public interface
- a read-only file system without swap (`--read-only`, `--memory` equal to `--memory-swap`),
  so sound cannot reach a disk
- `CLEMII_SPEECH_URL` of the website names it; without that variable the page has no service

`compose.yaml` holds all of this. In Coolify it is a Docker Compose resource in the project
`hush`, environment `production`, server `automation`: branch `main`, compose file
`/webapp/apps/speech/compose.yaml`, watch path `webapp/apps/speech/**`, no domain. The website
has `CLEMII_SPEECH_URL=http://clemii-speech:4175`. A deployment takes the service away for some
seconds; the page keeps the sound and sends it again. After changing the setup, check the running
container: `docker inspect` must show `ReadonlyRootfs` true, `Memory` equal to `MemorySwap`,
`CapDrop` ALL and no port bindings.

ONNX Runtime reports its use to Microsoft by default. `ORT_DISABLE_TELEMETRY` turns that off,
in the image and in `server.py`; the check fails if it ever comes back.
