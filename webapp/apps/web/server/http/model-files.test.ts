// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { MODEL_PART_CACHE_CONTROL, registerModelFiles } from "./model-files";
import { modelPartPath, modelPartOf, transcriptionModel, type TranscriptionModel } from "../../shared/transcription";

const bytes = new TextEncoder().encode("▁hello 0\n▁world 1\n<blk> 2\n");
const sha = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
const model: TranscriptionModel = {
  id: "test-model", repository: "example/test-model", revision: "0123456789abcdef0123",
  files: { vocabulary: { name: "vocab.txt", size: bytes.byteLength, sha256: sha, parts: [sha] } },
};
const path = modelPartPath(model.files.vocabulary!, 0, model);
const directory = await mkdtemp(join(tmpdir(), "clemii-model-"));
afterAll(() => rm(directory, { recursive: true, force: true }));

function setup(source: Parameters<typeof registerModelFiles>[1], fetcher?: (url: string, init?: RequestInit) => Promise<Response>) {
  const app = new Hono();
  const calls: Array<{ url: string; range?: string }> = [];
  registerModelFiles(app, source, {
    model, log: () => {},
    fetcher: async (url, init) => {
      calls.push({ url, range: new Headers(init?.headers).get("range") ?? undefined });
      return fetcher ? fetcher(url, init) : new Response("missing", { status: 404 });
    },
  });
  return { app, calls };
}

describe("the audio-to-text model's parts", () => {
  test("have stable, revision-pinned addresses with the .bin extension Cloudflare caches", () => {
    expect(path).toBe("/models/test-model/0123456789ab/vocab.txt.00.bin");
    expect(modelPartOf(path, model)).toEqual({ file: model.files.vocabulary!, index: 0 });
    // The real encoder (636 MB) is served in 19 parts of at most 32 MiB.
    expect(transcriptionModel.files.encoder.parts).toHaveLength(Math.ceil(transcriptionModel.files.encoder.size / (32 * 1024 * 1024)));
  });

  test("are served from a local directory, checked, and cached for a year", async () => {
    await writeFile(join(directory, "vocab.txt"), bytes);
    const { app, calls } = setup({ directory });
    const response = await app.request(path);
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(response.headers.get("cache-control")).toBe(MODEL_PART_CACHE_CONTROL);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(calls).toEqual([]);
  });

  test("come from the pinned upstream as a byte range when no local copy exists", async () => {
    const { app, calls } = setup({ upstream: "https://huggingface.co" }, async () => new Response(bytes, { status: 206 }));
    expect((await app.request(path)).status).toBe(200);
    expect(calls).toEqual([{ url: "https://huggingface.co/example/test-model/resolve/0123456789abcdef0123/vocab.txt", range: `bytes=0-${bytes.byteLength - 1}` }]);
  });

  test("are kept once verified, so upstream is asked once per server", async () => {
    const cacheDirectory = join(directory, "cache");
    const { app, calls } = setup({ upstream: "https://huggingface.co", cacheDirectory }, async () => new Response(bytes, { status: 206 }));
    expect((await app.request(path)).status).toBe(200);
    expect((await app.request(path)).status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(new Uint8Array(await Bun.file(join(cacheDirectory, "test-model", "0123456789abcdef0123", "vocab.txt.00.bin")).arrayBuffer())).toEqual(bytes);
  });

  test("are never served, nor cached, when the bytes do not match their checksum", async () => {
    const { app } = setup({ upstream: "https://huggingface.co" }, async () => new Response(bytes.map((byte) => byte ^ 1), { status: 206 }));
    const response = await app.request(path);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("answer 503 without a source, and 404 for anything that is not a part", async () => {
    const { app } = setup({});
    const missing = await app.request(path);
    expect(missing.status).toBe(503);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    expect((await app.request("/models/test-model/0123456789ab/other.bin")).status).toBe(404);
  });
});
