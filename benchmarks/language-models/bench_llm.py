# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# One local language model on a fixed writing task, in its own process: load time,
# prompt and generation speed (tokens per second, median of 3 runs of up to 256
# tokens) and MLX peak memory. Run on AC power with the Mac otherwise idle.
# Usage: python bench_llm.py <model id> <en|de>
import json
import os
import sys
import time

import mlx.core as mx
from mlx_lm import load, stream_generate
from mlx_lm.sample_utils import make_sampler

model_id, lang = sys.argv[1:3]
task = {
    "en": "Rewrite this note as a friendly email of about 200 words to Sam: can't make Tuesday, Thursday works, please send the deck before the meeting, and suggest two topics for the agenda. Sign it Alex.",
    "de": "Schreibe aus dieser Notiz eine freundliche E-Mail von etwa 200 Wörtern an Sam: Dienstag geht nicht, Donnerstag passt, bitte die Folien vor dem Termin schicken, und schlage zwei Themen für die Tagesordnung vor. Unterschrift Alex.",
}[lang]
t0 = time.perf_counter()
model, tokenizer = load(model_id)
load_s = time.perf_counter() - t0
messages = [{"role": "user", "content": task}]
kwargs = {"enable_thinking": False} if "Qwen3" in model_id else {}
prompt = tokenizer.apply_chat_template(messages, add_generation_prompt=True, tokenize=False, **kwargs)
sampler = make_sampler(temp=0.0)
# Warm-up, not measured.
for _ in stream_generate(model, tokenizer, prompt, max_tokens=8, sampler=sampler): pass
mx.reset_peak_memory()
runs = []
for _ in range(3):
    text, last = "", None
    start = time.perf_counter()
    for response in stream_generate(model, tokenizer, prompt, max_tokens=256, sampler=sampler):
        text += response.text; last = response
    runs.append((last.generation_tps, last.prompt_tps, time.perf_counter() - start, last))
runs.sort(key=lambda run: run[0])
gen_tps, prompt_tps, wall, last = runs[1]
result = {
    "model": model_id, "lang": lang, "load_s": round(load_s, 1), "prompt_tokens": last.prompt_tokens, "generated_tokens": last.generation_tokens,
    "prompt_tps": round(prompt_tps, 1), "generation_tps": round(gen_tps, 1), "generation_tps_runs": [round(run[0], 1) for run in sorted(runs, key=lambda run: run[0])], "wall_s": round(wall, 2),
    "peak_mem_gb": round(mx.get_peak_memory() / 1e9, 2), "text": text.strip()[:600],
}
print(json.dumps(result, ensure_ascii=False))
os.makedirs("results", exist_ok=True)
json.dump(result, open(f"results/llm-{model_id.split('/')[-1]}-{lang}.json", "w"), indent=1, ensure_ascii=False)
