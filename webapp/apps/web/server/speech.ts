// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The audio-to-text page's way to the speech service (webapp/apps/speech). The
// service has no address of its own on the internet: this route takes one piece
// of speech from this site's page, passes it on and returns its words. The
// sound is held in memory for that request only. Neither sound nor text, nor
// what a voice sounds like, is written to disk or to the log, here or there.
import type { Context, Env, Hono } from "hono";
import { maxSpeechBytes, speechFilePath, speechPath, voicesPath } from "../shared/transcription";
import { RateLimitStore, clientKey } from "./http/rate-limiter";

/** Pieces on their way at once, over all visitors and per path. The service answers "busy" itself; this bounds memory. */
const maxInFlight = 8;
const answerTimeoutMs = 18_000;

type Options = {
  /** The speech service's origin, or undefined where it is not set up. */
  speechUrl?: string;
  fetcher?: (url: string, init: RequestInit) => Promise<Response>;
  /** Pieces per minute, visitor and path, in place of the limits below. */
  perMinute?: number;
};

export function registerSpeech<E extends Env>(app: Hono<E>, { speechUrl, fetcher = fetch, perMinute }: Options) {
  const refuse = (context: Context, status: 400 | 403 | 411 | 413 | 429 | 503, code: string) => {
    if (status === 429 || status === 503) context.header("retry-after", "1");
    return context.json({ error: { code } }, status);
  };
  // Each path has its own budget, so finding voices never slows down somebody who is speaking.
  // Speaking live needs 40 to 60 pieces a minute. A file's ten minutes have 30 to 60, sent as fast as they are answered.
  for (const [path, service, field, most] of [
    [speechPath, "/transcribe", "words", 120], [speechFilePath, "/transcribe-file", "words", 120], [voicesPath, "/voices", "voices", 480],
  ] as const) {
    const limits = new RateLimitStore({ windowMs: 60_000, limit: perMinute ?? most });
    let inFlight = 0;
    app.post(path, async (context) => {
      context.header("cache-control", "no-store");
      // Only this site's pages: every browser that can record sends this header.
      if (context.req.header("sec-fetch-site") !== "same-origin") return refuse(context, 403, "forbidden");
      const length = Number(context.req.header("content-length"));
      if (!Number.isInteger(length) || length <= 0) return refuse(context, 411, "length_required");
      if (length > maxSpeechBytes) return refuse(context, 413, "too_long");
      if (length % 2) return refuse(context, 400, "invalid_audio");
      if (!limits.consume(clientKey(context)).allowed) return refuse(context, 429, "rate_limited");
      if (!speechUrl || inFlight >= maxInFlight) return refuse(context, 503, "busy");
      inFlight++;
      try {
        const body = await context.req.arrayBuffer();
        if (body.byteLength !== length) return refuse(context, 400, "invalid_audio");
        const answer = await fetcher(`${speechUrl}${service}`, { method: "POST", body, signal: AbortSignal.timeout(answerTimeoutMs) });
        if (answer.status === 400) return refuse(context, 400, "invalid_audio");
        if (!answer.ok) return refuse(context, 503, "busy");
        return context.json({ [field]: (await answer.json() as Record<string, unknown>)[field] });
      } catch {
        return refuse(context, 503, "busy");
      } finally {
        inFlight--;
      }
    });
  }
}
