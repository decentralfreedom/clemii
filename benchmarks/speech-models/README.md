# Speech models on a Mac: Whisper and Parakeet

How accurately and how fast open speech models turn speech into text on a Mac,
measured with Apple's [MLX](https://github.com/ml-explore/mlx) on 29 November 2026;
Parakeet Ultra was added on 16 December 2026.
The [clemii blog](https://clemii.com/blog) cites these numbers; anyone can run
the same measurement again.

These are MLX numbers. They are not clemii's own: the app runs Parakeet through
Core ML, a different runtime.

## Setup

- MacBook Pro, Apple M5, 16 GB, macOS 27.2.1, otherwise idle: on AC power on
  29 November, on battery (Low Power Mode off) on 16 December.
- Data: Google [FLEURS](https://huggingface.co/datasets/google/fleurs) test
  split (CC BY 4.0), the first 100 clips each of `en_us` (15.9 minutes) and
  `de_de` (24.9 minutes): clean read speech.
- Models from Hugging Face `mlx-community`, run with `mlx-whisper` 0.4.3 and
  `parakeet-mlx` 0.8.0 (`requirements.txt`). Parakeet Ultra comes from
  [`selcukkubur/parakeet-ultra-mlx`](https://huggingface.co/selcukkubur/parakeet-ultra-mlx),
  a conversion of [`moondream/parakeet-ultra`](https://huggingface.co/moondream/parakeet-ultra)
  to the MLX Parakeet layout, pinned to revision `843a86e` (`<repo>@<revision>`
  in `run.sh`). It is stored in bfloat16; `parakeet-mlx` runs every Parakeet in
  bfloat16.
- Each model in its own process, on the same clips. One warm-up clip is not
  measured.
- Whisper is given the language, temperature 0 and no conditioning on previous
  text. Parakeet detects the language itself and decodes greedily.
- Word error rate (WER) with `jiwer` after the same normalisation for every
  model: NFKC, lowercase, punctuation removed (apostrophes kept), numbers not
  rewritten.
- Speed is audio length divided by processing time; each clip's time includes
  reading its file. Peak memory is MLX's own counter after the warm-up, not the
  memory of a whole app.

## Results

| Model | WER English | WER German | Speed English | Speed German | Median per clip (EN / DE) | Peak memory (EN / DE) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `whisper-base-mlx` | 10.67% | 19.49% | 99.1x | 116.3x | 91 ms / 124 ms | 0.56 GB / 0.57 GB |
| `whisper-small-mlx` | 6.09% | 9.57% | 47.5x | 54.8x | 192 ms / 264 ms | 1.23 GB / 1.23 GB |
| `whisper-large-v3-turbo` | 4.4% | 3.88% | 22.7x | 30.8x | 412 ms / 469 ms | 2.19 GB / 2.19 GB |
| `parakeet-tdt-0.6b-v3` | 5.2% | 4.77% | 53.7x | 53.8x | 172 ms / 242 ms | 2.13 GB / 2.55 GB |
| `parakeet-ultra-mlx` | 4.63% | 3.96% | 55.0x | 56.5x | 170 ms / 236 ms | 2.13 GB / 2.55 GB |
| `parakeet-tdt-0.6b-v2` | 4.4% | n/a | 60.6x | n/a | 154 ms / n/a | 2.12 GB / n/a |

`parakeet-tdt-0.6b-v2` is English only. On 16 December, `parakeet-tdt-0.6b-v3`
ran again right before and after Parakeet Ultra: the same word error rates and
transcripts as on 29 November, and within 5% of its November speed (52.7x and
55.0x in English, 56.1x and 53.4x in German), so the two dates are comparable. One file per model and language is in
`results/`, with two example transcripts each.

## Limits

FLEURS is clean read speech: meetings, accents and noise score worse. 100
clips per language and one Mac; another chip or runtime gives other speeds.

## Run it again

```sh
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python fetch_fleurs.py   # about 40 minutes of audio into data/
./run.sh                 # writes results/<kind>-<model>-<lang>.json
```

The FLEURS clips are © Google, CC BY 4.0; `data/` is not part of this repository.
