// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import type { ProofObjectStore } from "./proof-object-store";

/**
 * Copies proofs to another store and reads each one back. Safe to repeat and to
 * run while the service handles requests: a proof deleted during its copy is
 * removed from the target again, so retention still holds.
 */
export async function copyProofObjects(
  objectKeys: Iterable<string>,
  source: ProofObjectStore,
  target: ProofObjectStore,
) {
  const result = { copied: 0, alreadyThere: 0, deletedMeanwhile: 0, failed: 0 };
  for (const objectKey of objectKeys) {
    try {
      const bytes = await source.get(objectKey);
      if (!bytes) {
        result.deletedMeanwhile += 1;
        continue;
      }
      const existing = await target.get(objectKey);
      const present = existing !== null && Buffer.from(existing).equals(bytes);
      if (!present) {
        await target.put(objectKey, bytes);
        const stored = await target.get(objectKey);
        if (!stored || !Buffer.from(stored).equals(bytes)) throw new Error("Copy differs from its source");
      }
      if (!(await source.get(objectKey))) {
        await target.delete(objectKey);
        result.deletedMeanwhile += 1;
      } else if (present) {
        result.alreadyThere += 1;
      } else {
        result.copied += 1;
      }
    } catch {
      // Object keys contain proof identifiers, so only count the failure.
      result.failed += 1;
    }
  }
  return result;
}
