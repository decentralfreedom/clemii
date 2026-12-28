// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import type { ProofObjectStore } from "./proof-object-store";

/**
 * Moves encrypted proofs from the server's disk to S3-compatible storage without
 * a gap. Every write goes to both, so an instance that still reads only the disk
 * (the old one during a rolling update, or after a rollback) finds new proofs.
 * Reads prefer the S3 storage and fall back to the disk for proofs that are not
 * copied yet, or while the S3 storage does not answer.
 */
export class MirroredProofObjectStore implements ProofObjectStore {
  constructor(
    private readonly primary: ProofObjectStore,
    private readonly previous: ProofObjectStore,
  ) {}

  createUploadTarget(input: Parameters<ProofObjectStore["createUploadTarget"]>[0]) {
    return this.primary.createUploadTarget(input);
  }

  async put(objectKey: string, bytes: Uint8Array): Promise<void> {
    await this.previous.put(objectKey, bytes);
    await this.primary.put(objectKey, bytes);
  }

  async get(objectKey: string): Promise<Uint8Array | null> {
    let failure: unknown;
    try {
      const bytes = await this.primary.get(objectKey);
      if (bytes) return bytes;
    } catch (error) {
      failure = error;
    }
    const bytes = await this.previous.get(objectKey);
    // Report an outage as an outage, never as a proof that does not exist.
    if (!bytes && failure) throw failure;
    return bytes;
  }

  /** The disk goes first: copyProofObjects relies on it to notice a deletion. */
  async delete(objectKey: string): Promise<void> {
    await this.previous.delete(objectKey);
    await this.primary.delete(objectKey);
  }
}
