// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { speechFilePath, speechPath, voicesPath } from "../../../shared/transcription";
import type { Word } from "./formats";
import { ServiceBusy, type Recognize } from "./live-session";
import type { FindVoices, PieceVoice } from "./voices";

/** A piece takes a second or two; after this long the answer is not coming. */
const answerSeconds = 20;

/** Sends one piece of speech to this site's own server, as 16-bit samples, and returns its answer. */
async function ask<Answer>(path: string, samples: Float32Array, signal: AbortSignal): Promise<Answer> {
  const body = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index++) body[index] = Math.round(Math.max(-1, Math.min(1, samples[index]!)) * 32767);
  try {
    const response = await fetch(path, {
      method: "POST", body, headers: { "content-type": "application/octet-stream" }, cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(answerSeconds * 1000)]),
    });
    // Full, limited, restarting or away: the same sound can be sent again.
    if (response.status === 429 || response.status >= 500) throw new ServiceBusy(String(response.status));
    if (!response.ok) throw new Error(`The speech service refused a piece: ${response.status}`);
    return await response.json() as Answer;
  } catch (error) {
    if (signal.aborted || error instanceof ServiceBusy) throw error;
    // No connection, or no answer in time.
    if (error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError")) throw new ServiceBusy();
    throw error;
  }
}

export const recognizeOnServer: Recognize = async (samples, signal) => (await ask<{ words: Word[] }>(speechPath, samples, signal)).words;
export const recognizeFileOnServer: Recognize = async (samples, signal) => (await ask<{ words: Word[] }>(speechFilePath, samples, signal)).words;
export const findVoicesOnServer: FindVoices = async (samples, signal) => (await ask<{ voices: PieceVoice[] }>(voicesPath, samples, signal)).voices;
