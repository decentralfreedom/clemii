// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config";
import { copyProofObjects } from "./copy-proof-objects";
import { createProofObjectStore, localObjectRoot } from "./create-object-store";
import { LocalProofObjectStore } from "./local-object-store";
import type { ProofObjectStore } from "./proof-object-store";
import { S3ProofObjectStore } from "./s3-object-store";
import { startS3Fixture } from "./s3-fixture";

const older = "proofs/00000000-0000-4000-8000-000000000001.bin";
const newer = "proofs/00000000-0000-4000-8000-000000000002.bin";
const bytes = (text: string) => new TextEncoder().encode(text);

describe("moving proofs from the disk to S3 storage", () => {
  let directory: string;
  let s3: ReturnType<typeof startS3Fixture>;
  let disk: ProofObjectStore;
  let bucket: ProofObjectStore;
  let store: ProofObjectStore;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "clemii-move-"));
    s3 = startS3Fixture();
    const config = loadConfig({
      NODE_ENV: "test", CLEMII_DATA_DIR: directory, CLEMII_PUBLIC_BASE_URL: "http://clemii.test",
      CLEMII_S3_BUCKET: "proofs", CLEMII_S3_ENDPOINT: s3.options.endpoint,
      CLEMII_S3_ACCESS_KEY_ID: s3.options.accessKeyId, CLEMII_S3_SECRET_ACCESS_KEY: s3.options.secretAccessKey,
      CLEMII_S3_KEEP_LOCAL_COPY: "1",
    });
    disk = new LocalProofObjectStore(localObjectRoot(config), config.publicBaseUrl);
    bucket = new S3ProofObjectStore("proofs", config.publicBaseUrl, s3.options);
    store = createProofObjectStore(config);
  });
  afterEach(async () => {
    await s3.stop();
    await rm(directory, { recursive: true, force: true });
  });

  test("a proof that is only on the disk stays readable", async () => {
    await disk.put(older, bytes("older"));
    expect(await store.get(older)).toEqual(bytes("older"));
    expect(await store.get(newer)).toBeNull();
  });

  test("a new proof is stored in both places, so the old instance and a rollback find it", async () => {
    await store.put(newer, bytes("newer"));
    expect(await disk.get(newer)).toEqual(bytes("newer"));
    expect(await bucket.get(newer)).toEqual(bytes("newer"));
  });

  test("a deleted proof is gone from both places", async () => {
    await store.put(newer, bytes("newer"));
    await store.delete(newer);
    expect(await disk.get(newer)).toBeNull();
    expect(await bucket.get(newer)).toBeNull();
  });

  test("while the S3 storage does not answer, the disk serves proofs and a missing one is an error, not a 404", async () => {
    await disk.put(older, bytes("older"));
    s3.state.down = true;
    expect(await store.get(older)).toEqual(bytes("older"));
    await expect(store.get(newer)).rejects.toThrow();
    await expect(store.put(newer, bytes("newer"))).rejects.toThrow();
  });

  test("copying moves every proof, can be repeated and replaces a damaged copy", async () => {
    await disk.put(older, bytes("older"));
    await disk.put(newer, bytes("newer"));
    await bucket.put(newer, bytes("damaged"));
    expect(await copyProofObjects([older, newer], disk, bucket)).toEqual({ copied: 2, alreadyThere: 0, deletedMeanwhile: 0, failed: 0 });
    expect(await bucket.get(older)).toEqual(bytes("older"));
    expect(await bucket.get(newer)).toEqual(bytes("newer"));
    expect(await copyProofObjects([older, newer], disk, bucket)).toEqual({ copied: 0, alreadyThere: 2, deletedMeanwhile: 0, failed: 0 });
  });

  test("a proof deleted while it is copied does not come back", async () => {
    await disk.put(older, bytes("older"));
    const deletingBucket: ProofObjectStore = {
      createUploadTarget: (input) => bucket.createUploadTarget(input),
      get: (key) => bucket.get(key),
      delete: (key) => bucket.delete(key),
      put: async (key, value) => {
        await store.delete(key);
        await bucket.put(key, value);
      },
    };
    expect(await copyProofObjects([older], disk, deletingBucket)).toEqual({ copied: 0, alreadyThere: 0, deletedMeanwhile: 1, failed: 0 });
    expect(await store.get(older)).toBeNull();
  });

  test("a failed copy is reported and the disk keeps the proof", async () => {
    await disk.put(older, bytes("older"));
    s3.state.down = true;
    expect(await copyProofObjects([older], disk, bucket)).toEqual({ copied: 0, alreadyThere: 0, deletedMeanwhile: 0, failed: 1 });
    expect(await disk.get(older)).toEqual(bytes("older"));
  });
});
