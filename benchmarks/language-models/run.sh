#!/bin/zsh
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Clemens Kressmann
#
# Every model on both languages, one process each, one after another.
cd "$(dirname "$0")"
for m in Qwen3-1.7B-4bit Qwen3-4B-4bit Llama-3.2-3B-Instruct-4bit gemma-3-4b-it-qat-4bit Qwen3-8B-4bit; do
  for lang in en de; do python bench_llm.py mlx-community/$m $lang | tail -1; done
done
