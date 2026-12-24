// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The audio-to-text tool's speech model, served from this origin in parts of
// 32 MiB (shared/transcription.ts). The page may connect only to this origin
// (connect-src 'self'), and Cloudflare caches files of up to 512 MB on the
// zone's plan, so the 636 MB encoder is served in parts with the .bin
// extension, which Cloudflare caches by default.
//
// Each part comes from a local directory when one is configured (tests, or a
// mirror on the server), otherwise as a byte range of the pinned upstream file.
// It is checked against its SHA-256 before it is sent, so no cache ever keeps
// a wrong part; the page checks it again before it keeps or uses it.
import type { Env, Hono } from "hono";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { modelPartOf, modelPartRange, modelPathPrefix, modelUpstreamUrl, transcriptionModel, type ModelFile, type TranscriptionModel } from "../../shared/transcription";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** A part never changes under its address (the revision is in the path). */
export const MODEL_PART_CACHE_CONTROL = "public, max-age=31536000, immutable, no-transform";

export type ModelSource = {
  /** A directory with the model's files under their upstream names. */
  directory?: string;
  /** The upstream host, https://huggingface.co unless set; none means only the directory. */
  upstream?: string;
  /**
   * Where verified parts from upstream are kept, so each is fetched from upstream once per
   * server, not once per Cloudflare location that misses it.
   */
  cacheDirectory?: string;
};

async function sha256(bytes: Uint8Array) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)).toString("hex");
}

const cachedPath = (source: ModelSource, model: TranscriptionModel, file: ModelFile, index: number) =>
  join(source.cacheDirectory!, model.id, model.revision, `${file.name}.${String(index).padStart(2, "0")}.bin`);

async function readPart(source: ModelSource, model: TranscriptionModel, file: ModelFile, index: number, fetcher: Fetch) {
  const { start, end } = modelPartRange(file, index);
  if (source.directory) {
    const local = Bun.file(join(source.directory, file.name));
    if (await local.exists() && local.size === file.size) return new Uint8Array(await local.slice(start, end).arrayBuffer());
  }
  if (source.cacheDirectory) {
    const cached = Bun.file(cachedPath(source, model, file, index));
    if (await cached.exists() && cached.size === end - start) return new Uint8Array(await cached.arrayBuffer());
  }
  if (!source.upstream) return undefined;
  const response = await fetcher(modelUpstreamUrl(file, source.upstream, model), {
    headers: { range: `bytes=${start}-${end - 1}` },
    signal: AbortSignal.timeout(120_000),
  });
  if (response.status !== 206 && !(response.status === 200 && file.size === end - start)) return undefined;
  return new Uint8Array(await response.arrayBuffer());
}

export function registerModelFiles<E extends Env>(app: Hono<E>, source: ModelSource, input: {
  fetcher?: Fetch;
  log?: (message: string) => void;
  model?: TranscriptionModel;
} = {}) {
  const model = input.model ?? transcriptionModel;
  const fetcher = input.fetcher ?? fetch;
  const log = input.log ?? ((message: string) => console.warn(JSON.stringify({ level: "warn", message })));
  // Concurrent first requests for one part share one upstream read.
  const pending = new Map<string, Promise<Uint8Array | undefined>>();

  app.get(`${modelPathPrefix}*`, async (context) => {
    const part = modelPartOf(context.req.path, model);
    if (!part) return context.notFound();
    const { file, index } = part;
    let read = pending.get(context.req.path);
    if (!read) {
      read = readPart(source, model, file, index, fetcher).catch((error: unknown) => {
        log(`Model part unavailable: ${context.req.path}: ${String(error)}`);
        return undefined;
      }).finally(() => pending.delete(context.req.path));
      pending.set(context.req.path, read);
    }
    const bytes = await read;
    if (!bytes) {
      context.header("cache-control", "no-store");
      return context.json({ error: { code: "model_unavailable", message: "The speech model is not available right now." } }, 503);
    }
    const { start, end } = modelPartRange(file, index);
    if (bytes.byteLength !== end - start || await sha256(bytes) !== file.parts[index]) {
      log(`Model part failed its check: ${context.req.path}`);
      // A damaged kept copy is dropped, so the next request fetches the part again.
      if (source.cacheDirectory) await rm(cachedPath(source, model, file, index), { force: true }).catch(() => undefined);
      context.header("cache-control", "no-store");
      return context.json({ error: { code: "model_mismatch", message: "The speech model did not match its checksum." } }, 502);
    }
    if (source.cacheDirectory) {
      // Kept only once verified; written whole and then renamed, so a reader never sees half a part.
      const path = cachedPath(source, model, file, index);
      if (!(await Bun.file(path).exists())) {
        const partial = `${path}.${crypto.randomUUID()}.tmp`;
        await mkdir(dirname(path), { recursive: true })
          .then(() => writeFile(partial, bytes))
          .then(() => rename(partial, path))
          .catch((error: unknown) => log(`Could not keep model part ${context.req.path}: ${String(error)}`));
      }
    }
    context.header("cache-control", MODEL_PART_CACHE_CONTROL);
    context.header("content-type", "application/octet-stream");
    context.header("x-robots-tag", "noindex");
    return context.body(bytes as Uint8Array<ArrayBuffer>);
  });
}
