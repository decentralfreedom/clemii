// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The audio-to-text tool: its pages and where they send speech. The server and
// the page read this one file, so they never disagree.

/** The tool's page in each language; the German address is German, as the blog's are. */
export const audioToTextPaths = { en: "/audio-to-text", de: "/de/audio-transkribieren" } as const;

/** Where the page sends speech, one piece at a time (server/speech.ts): 16 kHz mono, 16-bit samples. */
export const speechPath = "/speech/transcribe";
/** The same for the pieces of a finished recording: they wait for whoever is speaking. */
export const speechFilePath = "/speech/transcribe-file";
/** Where the page asks which voices speak in a piece, when the visitor wants people told apart. */
export const voicesPath = "/speech/voices";
/** How much of one recording or file the web writes down. Whole meetings are what the Mac app is for. */
export const freeSeconds = 10 * 60;
/** The longest piece the server takes: 30 seconds. The page sends 20 at most. */
export const maxSpeechBytes = 30 * 16_000 * 2;

/** NVIDIA's Parakeet TDT 0.6B v3, which the speech service runs (webapp/apps/speech/Dockerfile): the name in the counts. */
export const transcriptionModel = { id: "parakeet-tdt-0.6b-v3-int8", name: "Parakeet TDT 0.6B v3" } as const;

/** Audio length buckets for the start and completion events: never the exact length. */
export function durationBucket(seconds: number) {
  if (seconds < 60) return "under-1-min";
  if (seconds < 600) return "1-10-min";
  if (seconds < 1800) return "10-30-min";
  if (seconds < 3600) return "30-60-min";
  return "over-60-min";
}
export const durationBuckets = ["under-1-min", "1-10-min", "10-30-min", "30-60-min", "over-60-min"] as const;
