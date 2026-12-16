# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# One speech model on one language's FLEURS clips, in its own process: word error
# rate, speed, peak memory and load time, on Apple's MLX.
# Usage: python bench_asr.py <whisper|parakeet> <Hugging Face model id> <en_us|de_de>
import json
import os
import re
import statistics
import sys
import time
import unicodedata

import jiwer
import mlx.core as mx

kind, model_id, lang = sys.argv[1:4]
clips = json.load(open(f"data/{lang}/clips.json"))
# A model outside mlx-community is pinned to one commit: <repo>@<revision>.
model_id, _, revision = model_id.partition("@")
source = model_id
if revision:
    from huggingface_hub import snapshot_download
    source = snapshot_download(model_id, revision=revision)

def norm(text):
    # The same for every model: lowercase, letters and digits only, single spaces.
    text = unicodedata.normalize("NFKC", text or "").lower()
    text = re.sub(r"[^\w\s']|_", " ", text)
    return re.sub(r"\s+", " ", text).strip()

t0 = time.perf_counter()
if kind == "whisper":
    import mlx_whisper
    from mlx_whisper.load_models import load_model
    load_model(model_id)  # weights into memory once
    language = lang[:2]
    def transcribe(path):
        return mlx_whisper.transcribe(path, path_or_hf_repo=model_id, language=language, temperature=0.0, condition_on_previous_text=False)["text"]
else:
    from parakeet_mlx import from_pretrained
    model = from_pretrained(source)
    def transcribe(path):
        return model.transcribe(path).text
load_s = time.perf_counter() - t0

transcribe(clips[0]["file"])  # warm-up, not measured
mx.reset_peak_memory()
refs, hyps, times, audio = [], [], [], 0.0
for clip in clips:
    start = time.perf_counter()
    text = transcribe(clip["file"])
    times.append(time.perf_counter() - start)
    audio += clip["seconds"]
    refs.append(norm(clip["text"])); hyps.append(norm(text))
wer = jiwer.wer(refs, hyps)
result = {
    "kind": kind, "model": model_id, **({"revision": revision} if revision else {}), "lang": lang, "clips": len(clips), "audio_min": round(audio / 60, 1),
    "wer_pct": round(wer * 100, 2), "rtf": round(sum(times) / audio, 4), "speed_x": round(audio / sum(times), 1),
    "median_ms": round(statistics.median(times) * 1000), "p90_ms": round(sorted(times)[int(len(times) * 0.9)] * 1000),
    "peak_mem_gb": round(mx.get_peak_memory() / 1e9, 2), "load_s": round(load_s, 1),
    "samples": [{"ref": r, "hyp": h} for r, h in list(zip(refs, hyps))[:2]],
}
print(json.dumps(result))
os.makedirs("results", exist_ok=True)
json.dump(result, open(f"results/{kind}-{model_id.split('/')[-1]}-{lang}.json", "w"), indent=1)
