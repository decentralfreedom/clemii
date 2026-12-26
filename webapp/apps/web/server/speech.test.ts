// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { maxSpeechBytes, speechFilePath, speechPath, voicesPath } from "../shared/transcription";
import { registerSpeech } from "./speech";

const ask = (app: Hono, bytes: number, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }, path: string = speechPath) =>
  app.request(path, { method: "POST", body: new Uint8Array(bytes), headers: { "content-length": String(bytes), ...headers } });
function site(options: Partial<Parameters<typeof registerSpeech>[1]> = {}) {
  const app = new Hono(), sent: Array<{ url: string; bytes: number }> = [];
  registerSpeech(app, {
    speechUrl: "http://speech.internal:4175",
    fetcher: async (url, init) => { sent.push({ url, bytes: (init.body as ArrayBuffer).byteLength }); return Response.json({ words: [{ text: "Hallo", start: 0, end: 0.4 }], ms: 12 }); },
    ...options,
  });
  return { app, sent };
}

describe("the way to the speech service", () => {
  test("passes a piece on and returns only its words, not to be stored", async () => {
    const { app, sent } = site();
    const answer = await ask(app, 32_000);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(await answer.json()).toEqual({ words: [{ text: "Hallo", start: 0, end: 0.4 }] });
    expect(sent).toEqual([{ url: "http://speech.internal:4175/transcribe", bytes: 32_000 }]);
  });
  test("sends the pieces of a file to the line that waits for live speech", async () => {
    const { app, sent } = site();
    expect((await ask(app, 100, undefined, speechFilePath)).status).toBe(200);
    expect(sent).toEqual([{ url: "http://speech.internal:4175/transcribe-file", bytes: 100 }]);
  });
  test("takes nothing from other sites, nothing too long and nothing broken", async () => {
    const { app, sent } = site();
    expect((await ask(app, 100, {})).status).toBe(403);
    expect((await ask(app, 100, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await ask(app, maxSpeechBytes + 2)).status).toBe(413);
    expect((await ask(app, 101)).status).toBe(400);
    expect(sent).toEqual([]);
  });
  test("says busy when the service is full, away or not set up, so the page tries again", async () => {
    for (const options of [
      { fetcher: async () => new Response("", { status: 503 }) },
      { fetcher: async () => { throw new TypeError("refused"); } },
      { speechUrl: undefined },
    ]) {
      const answer = await ask(site(options).app, 100);
      expect(answer.status).toBe(503);
      expect(answer.headers.get("retry-after")).toBe("1");
    }
  });
  test("limits one visitor", async () => {
    const { app } = site({ perMinute: 2 });
    expect([(await ask(app, 100)).status, (await ask(app, 100)).status, (await ask(app, 100)).status]).toEqual([200, 200, 429]);
    // Files and finding voices have budgets of their own.
    expect((await ask(app, 100, undefined, speechFilePath)).status).toBe(200);
    expect((await ask(app, 100, undefined, voicesPath)).status).toBe(200);
  });
  test("asks which voices speak, under the same rules", async () => {
    const voices = [{ turns: [[0, 1.5]], alone: 1.5, voice: [0.1, 0.2] }], sent: string[] = [];
    const { app } = site({ fetcher: async (url) => { sent.push(url); return Response.json({ voices, ms: 3 }); } });
    expect(await (await ask(app, 100, undefined, voicesPath)).json()).toEqual({ voices });
    expect((await ask(app, 100, {}, voicesPath)).status).toBe(403);
    expect(sent).toEqual(["http://speech.internal:4175/voices"]);
  });
});
