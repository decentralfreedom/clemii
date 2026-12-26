// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
/**
 * Copies the encrypted proofs on this server's disk to the configured S3 storage
 * (docs/operations/coolify-deployment.md, "Move proofs to S3 storage"). Safe to repeat.
 */
import { readdir } from "node:fs/promises";
import { loadConfig } from "./config";
import { copyProofObjects } from "./storage/copy-proof-objects";
import { localObjectRoot } from "./storage/create-object-store";
import { LocalProofObjectStore } from "./storage/local-object-store";
import { S3ProofObjectStore } from "./storage/s3-object-store";

const config = loadConfig();
if (!config.s3) throw new Error("Set CLEMII_S3_BUCKET and its credentials first");
const files = await readdir(`${localObjectRoot(config)}/proofs`).catch((error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return [];
  throw error;
});
const result = await copyProofObjects(
  files.filter((name) => name.endsWith(".bin")).map((name) => `proofs/${name}`),
  new LocalProofObjectStore(localObjectRoot(config), config.publicBaseUrl),
  new S3ProofObjectStore(config.s3.bucket, config.publicBaseUrl, config.s3),
);
console.info(JSON.stringify({ message: "Copied proofs to S3 storage", ...result }));
if (result.failed) process.exitCode = 1;
