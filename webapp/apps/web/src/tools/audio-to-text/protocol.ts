// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import type { Cue } from "./formats";

/** The Cache API store that keeps the model's verified parts in this browser. */
export const modelCacheName = "clemii-transcription-model-v1";

export type ToWorker =
  | { type: "prepare"; threads: number; modelOrigin: string }
  | { type: "transcribe"; channels: Float32Array[]; sampleRate: number; windowStart: number };

export type FromWorker =
  | { type: "download"; loaded: number; total: number }
  | { type: "loading" }
  | { type: "ready"; threads: number }
  | { type: "chunks"; total: number }
  | { type: "chunk"; index: number; total: number; cues: Cue[] }
  | { type: "done"; requests: number }
  | { type: "error"; reason: string };
