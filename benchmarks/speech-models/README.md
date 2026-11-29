# Speech models on a Mac: Whisper and Parakeet

How accurately and how fast open speech models turn speech into text on a Mac,
measured with Apple's [MLX](https://github.com/ml-explore/mlx) on 29 November 2026.
The [clemii blog](https://clemii.com/blog) cites these numbers; anyone can run
the same measurement again.

These are MLX numbers. They are not clemii's own: the app runs Parakeet through
Core ML, a different runtime.

## Setup

- MacBook Pro, Apple M5, 16 GB, macOS 27.2.1, on AC power, otherwise idle.
- Data: Google [FLEURS](https://huggingface.co/datasets/google/fleurs) test
  split (CC BY 4.0), the first 100 clips each of `en_us` (15.9 minutes) and
  `de_de` (24.9 minutes): clean read speech.
- Models from Hugging Face `mlx-community`, run with `mlx-whisper` 0.4.3 and
  `parakeet-mlx` 0.8.0 (`requirements.txt`).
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
| `parakeet-tdt-0.6b-v2` | 4.4% | n/a | 60.6x | n/a | 154 ms / n/a | 2.12 GB / n/a |

`parakeet-tdt-0.6b-v2` is English only. One file per model and language is in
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
