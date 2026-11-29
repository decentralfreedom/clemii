# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# Downloads the first 100 test clips per language of Google's FLEURS (CC BY 4.0)
# as 16 kHz WAV files, with their reference transcripts in data/<lang>/clips.json.
import io
import json
import os

import librosa
import numpy as np
import pyarrow.parquet as pq
import soundfile as sf
from huggingface_hub import HfApi, hf_hub_download

for lang in ["en_us", "de_de"]:
    files = [f for f in HfApi().list_repo_files("google/fleurs", repo_type="dataset", revision="refs/convert/parquet") if f.startswith(f"{lang}/test/")]
    rows = pq.read_table(hf_hub_download("google/fleurs", sorted(files)[0], repo_type="dataset", revision="refs/convert/parquet")).to_pylist()
    os.makedirs(f"data/{lang}", exist_ok=True)
    clips = []
    for index, row in enumerate(rows[:100]):
        audio, rate = sf.read(io.BytesIO(row["audio"]["bytes"]))
        if rate != 16000:
            audio, rate = librosa.resample(np.asarray(audio, dtype=np.float32), orig_sr=rate, target_sr=16000), 16000
        name = f"data/{lang}/{index:03d}.wav"
        sf.write(name, audio, rate)
        clips.append({"file": name, "text": row.get("transcription") or row.get("raw_transcription"), "raw": row.get("raw_transcription"), "seconds": round(len(audio) / rate, 2)})
    json.dump(clips, open(f"data/{lang}/clips.json", "w"), indent=1)
    print(lang, len(clips), "clips,", round(sum(clip["seconds"] for clip in clips) / 60, 1), "min")
