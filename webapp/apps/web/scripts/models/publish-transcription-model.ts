// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Prepares, uploads and checks the audio-to-text tool's speech model on its R2 host
// (docs/operations/transcription-model.md). Every byte is checked against the
// SHA-256 manifest in shared/transcription.ts before it is written or uploaded.
//
//   bun scripts/models/publish-transcription-model.ts prepare <dir> [--from <dir>]
//     Downloads the pinned files from Hugging Face (or reads them from --from), checks
//     them, and writes the 32 MiB parts under <dir> at their object keys.
//   bun scripts/models/publish-transcription-model.ts upload <dir> --bucket <name> [--dry-run]
//     Checks the parts in <dir> again and uploads each with the cf CLI.
//   bun scripts/models/publish-transcription-model.ts check <origin> [--site <site origin>]
//     Downloads every part from the public origin as the page does (a CORS request from
//     the site), after a request without Origin, and checks its hash, its CORS header
//     and its cache header.
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  modelFiles, modelPartBytes, modelPartKey, modelPartRange, modelUpstreamUrl, type ModelFile,
} from "../../shared/transcription";
import { siteOrigin } from "../../shared/origin";

const [command, target, ...rest] = process.argv.slice(2);
const option = (name: string) => { const index = rest.indexOf(`--${name}`); return index >= 0 ? rest[index + 1] : undefined; };
const flag = (name: string) => rest.includes(`--${name}`);

async function sha256(bytes: Uint8Array) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)).toString("hex");
}

/** The whole file, from a local copy when it matches, otherwise downloaded from the pinned commit. */
async function wholeFile(file: ModelFile, from: string | undefined, scratch: string) {
  const local = from ? Bun.file(join(from, file.name)) : undefined;
  let path = local && await local.exists() && local.size === file.size ? join(from!, file.name) : undefined;
  if (!path) {
    path = join(scratch, `${file.name}.download`);
    console.info(`Downloading ${file.name} (${(file.size / 1e6).toFixed(1)} MB) from ${modelUpstreamUrl(file)}`);
    const response = await fetch(modelUpstreamUrl(file));
    if (!response.ok || !response.body) throw new Error(`${file.name}: HTTP ${response.status}`);
    await Bun.write(path, response);
  }
  const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
  if (bytes.byteLength !== file.size || await sha256(bytes) !== file.sha256) throw new Error(`${file.name} does not match its SHA-256`);
  return bytes;
}

async function prepare(directory: string) {
  await mkdir(directory, { recursive: true });
  for (const file of modelFiles) {
    const bytes = await wholeFile(file, option("from"), directory);
    for (let index = 0; index < file.parts.length; index++) {
      const { start, end } = modelPartRange(file, index);
      const part = bytes.subarray(start, end);
      if (await sha256(part) !== file.parts[index]) throw new Error(`${modelPartKey(file, index)} does not match its SHA-256`);
      const path = join(directory, modelPartKey(file, index));
      await mkdir(dirname(path), { recursive: true });
      await Bun.write(`${path}.tmp`, part);
      await rename(`${path}.tmp`, path);
    }
    await rm(join(directory, `${file.name}.download`), { force: true });
    console.info(`${file.name}: ${file.parts.length} part${file.parts.length === 1 ? "" : "s"} of at most ${modelPartBytes / 1024 / 1024} MiB, checked`);
  }
}

async function upload(directory: string) {
  const bucket = option("bucket");
  if (!bucket) throw new Error("--bucket is required");
  for (const file of modelFiles) {
    for (let index = 0; index < file.parts.length; index++) {
      const key = modelPartKey(file, index);
      const path = join(directory, key);
      const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
      if (await sha256(bytes) !== file.parts[index]) throw new Error(`${key} in ${directory} does not match its SHA-256; run prepare again`);
      const args = ["cf", "r2", "buckets", "objects", "upload", key, "--bucket-name", bucket, "--file", path,
        "--content-type", "application/octet-stream", "--content-length", String(bytes.byteLength), ...(flag("dry-run") ? ["--dry-run"] : [])];
      console.info(args.join(" "));
      // A put of the same bytes to the same key is idempotent, so a timed-out part is sent again.
      let exitCode = 1;
      for (let attempt = 1; attempt <= 3 && exitCode !== 0; attempt++) {
        if (attempt > 1) console.info(`Retrying ${key} (attempt ${attempt} of 3)`);
        exitCode = Bun.spawnSync(args, { stdout: "inherit", stderr: "inherit" }).exitCode;
      }
      if (exitCode !== 0) throw new Error(`Upload of ${key} failed`);
    }
  }
}

async function check(origin: string) {
  const site = option("site") ?? siteOrigin;
  let failures = 0;
  for (const file of modelFiles) {
    for (let index = 0; index < file.parts.length; index++) {
      const url = `${origin.replace(/\/$/, "")}/${modelPartKey(file, index)}`;
      // A request without Origin first, as a crawler would send: it must not leave a cached
      // copy without the CORS header for the browsers that come after it.
      await fetch(url, { method: "HEAD" });
      const response = await fetch(url, { headers: { origin: site } });
      const bytes = new Uint8Array(await response.arrayBuffer());
      const problems = [
        response.status !== 200 && `HTTP ${response.status}`,
        response.headers.get("access-control-allow-origin") !== site && `access-control-allow-origin is ${response.headers.get("access-control-allow-origin")}`,
        !/immutable/.test(response.headers.get("cache-control") ?? "") && `cache-control is ${response.headers.get("cache-control")}`,
        await sha256(bytes) !== file.parts[index] && "SHA-256 differs",
      ].filter(Boolean);
      console.info(`${problems.length ? "FAIL" : "ok  "} ${url}${problems.length ? `: ${problems.join(", ")}` : ""} (cf-cache-status ${response.headers.get("cf-cache-status") ?? "-"})`);
      failures += problems.length ? 1 : 0;
    }
  }
  if (failures) throw new Error(`${failures} part${failures === 1 ? "" : "s"} failed`);
}

if (!target || !["prepare", "upload", "check"].includes(command ?? "")) {
  console.error("Usage: publish-transcription-model.ts prepare <dir> [--from <dir>] | upload <dir> --bucket <name> [--dry-run] | check <origin> [--site <origin>]");
  process.exit(2);
}
await (command === "prepare" ? prepare(target) : command === "upload" ? upload(target) : check(target));
