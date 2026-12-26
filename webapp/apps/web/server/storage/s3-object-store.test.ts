// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test } from "bun:test";
import { startS3Fixture } from "./s3-fixture";
import { S3ProofObjectStore } from "./s3-object-store";

test("S3-compatible storage takes uploads through the service and preserves encrypted bytes and missing-object handling", async () => {
  const s3 = startS3Fixture();
  try {
    const store = new S3ProofObjectStore("test-proofs", "http://clemii.test", s3.options);
    const bytes = Uint8Array.from([0, 255, 1, 128, 42]);
    // The Mac app uploads to the service, which checks size and digest, never to the bucket.
    expect(await store.createUploadTarget({
      objectKey: "proofs/fixture.bin", proofId: "fixture", uploadToken: "secret",
      contentLength: bytes.length, contentType: "application/vnd.hush.proof+encrypted",
    })).toEqual({
      url: "http://clemii.test/v1/proofs/fixture/content?token=secret",
      headers: { "content-type": "application/vnd.hush.proof+encrypted" },
    });
    await store.put("fixture.bin", bytes);
    expect([...s3.objects.keys()]).toEqual(["/test-proofs/fixture.bin"]);
    expect(await store.get("fixture.bin")).toEqual(bytes);
    await store.delete("fixture.bin");
    expect(await store.get("fixture.bin")).toBeNull();
  } finally {
    await s3.stop();
  }
});
