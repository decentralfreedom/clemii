# Local language models on a Mac

How fast small open language models write on a Mac, measured with Apple's
[MLX](https://github.com/ml-explore/mlx) (`mlx-lm` 0.32.2) on 29 November 2026.
The [clemii blog](https://clemii.com/blog) cites these numbers.

## Setup

- MacBook Pro, Apple M5, 16 GB, macOS 27.2.1, on AC power, otherwise idle.
- 4-bit models from Hugging Face `mlx-community`, each in its own process.
- One writing task per language: turn a short note into a friendly email of
  about 200 words (`bench_llm.py`). Qwen3 runs without its thinking step.
- Greedy decoding, up to 256 tokens. After a short warm-up, three runs; the
  table shows the median. The three runs of each model lay within about 2
  tokens per second of each other.
- Peak memory is MLX's own counter, not the memory of a whole app.

## Results

| Model | Writing, English (tokens/s) | Writing, German (tokens/s) | Reading the prompt (EN / DE, tokens/s) | Peak memory | Load |
| --- | ---: | ---: | ---: | ---: | ---: |
| `Qwen3-1.7B-4bit` | 102.0 | 100.6 | 1750 / 1989 | 1.12 GB | 0.8 s |
| `Llama-3.2-3B-Instruct-4bit` | 61.8 | 61.5 | 1224 / 1434 | 2.08 GB | 1.3 s |
| `Qwen3-4B-4bit` | 48.2 | 48.8 | 835 / 864 | 2.49 GB | 1.1 s |
| `gemma-3-4b-it-qat-4bit` | 50.6 | 49.9 | 764 / 765 | 2.7 GB | 1.6 s |
| `Qwen3-8B-4bit` | 27.1 | 26.7 | 452 / 465 | 4.81 GB | 1.6 s |

A token is roughly three quarters of an English word. Each file in `results/`
holds all three runs and the beginning (first 600 characters) of the text the model wrote.

## Limits

Speed only: the quality of the writing is not scored. One task per language,
one Mac; longer prompts and other chips give other numbers.

## Run it again

```sh
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
./run.sh   # downloads each model once, writes results/llm-<model>-<lang>.json
```
