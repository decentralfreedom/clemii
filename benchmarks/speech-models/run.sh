#!/bin/zsh
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# Every model on both languages, one process each, one after another.
cd "$(dirname "$0")"
for lang in en_us de_de; do
  for m in "whisper mlx-community/whisper-base-mlx" "whisper mlx-community/whisper-small-mlx" "whisper mlx-community/whisper-large-v3-turbo" "parakeet mlx-community/parakeet-tdt-0.6b-v3" "parakeet selcukkubur/parakeet-ultra-mlx@843a86eec74231585f784ae75c610b1884c47d9a"; do
    set -- ${=m}; python bench_asr.py $1 $2 $lang | tail -1
  done
done
python bench_asr.py parakeet mlx-community/parakeet-tdt-0.6b-v2 en_us | tail -1
