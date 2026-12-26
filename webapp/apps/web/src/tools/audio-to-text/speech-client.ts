// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { speechPath } from "../../../shared/transcription";
import type { Word } from "./formats";
import { ServiceBusy, type Recognize } from "./live-session";

/** A piece takes a second or two; after this long the answer is not coming. */
const answerSeconds = 20;

/** Sends one piece of speech to this site's own server, as 16-bit samples, and returns its words. */
export const recognizeOnServer: Recognize = async (samples, signal) => {
  const body = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index++) body[index] = Math.round(Math.max(-1, Math.min(1, samples[index]!)) * 32767);
  let response: Response;
  let answer: { words: Word[] };
  try {
    response = await fetch(speechPath, {
      method: "POST", body, headers: { "content-type": "application/octet-stream" }, cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(answerSeconds * 1000)]),
    });
    // Full, limited, restarting or away: the same sound can be sent again.
    if (response.status === 429 || response.status >= 500) throw new ServiceBusy(String(response.status));
    if (!response.ok) throw new Error(`The speech service refused a piece: ${response.status}`);
    answer = await response.json() as { words: Word[] };
  } catch (error) {
    if (signal.aborted || error instanceof ServiceBusy) throw error;
    // No connection, or no answer in time.
    if (error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError")) throw new ServiceBusy();
    throw error;
  }
  return answer.words;
};
