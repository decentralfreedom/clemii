// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { m } from "../paraglide/messages";

/**
 * How the page presents a failed verification. The verifier reports failures as English
 * sentences (api.ts, crypto.ts); this only translates and groups them, it decides nothing:
 * every one of them is already a failed, non-verified state.
 *
 * - `mismatch`: something signed does not match. Shown as a security failure in red.
 * - `not_found`: no proof at this address. Neutral.
 * - `unavailable`: the service or the encrypted content did not load. Neutral, can be retried.
 *
 * An unknown failure (a malformed record, a decryption error) is a mismatch: fail closed.
 */
export type FailureKind = "mismatch" | "not_found" | "unavailable";

const known: Record<string, { kind: FailureKind; reason: () => string }> = {
  "This proof does not exist.": { kind: "not_found", reason: m.proof_reason_not_found },
  "The proof service is unavailable.": { kind: "unavailable", reason: m.proof_reason_service },
  "The encrypted proof is unavailable.": { kind: "unavailable", reason: m.proof_reason_content },
  // A dropped connection, as Chromium, Safari and Firefox word it.
  "Failed to fetch": { kind: "unavailable", reason: m.proof_reason_service },
  "Load failed": { kind: "unavailable", reason: m.proof_reason_service },
  "NetworkError when attempting to fetch resource.": { kind: "unavailable", reason: m.proof_reason_service },
  "The clemii service receipt is invalid.": { kind: "mismatch", reason: m.proof_reason_receipt },
  "The encrypted proof was modified.": { kind: "mismatch", reason: m.proof_reason_modified },
  "The encrypted proof has an unexpected size.": { kind: "mismatch", reason: m.proof_reason_size },
  "The encrypted proof is incomplete.": { kind: "mismatch", reason: m.proof_reason_incomplete },
  "The signed message does not match the clemii receipt.": { kind: "mismatch", reason: m.proof_reason_commitment },
  "The message signature is invalid.": { kind: "mismatch", reason: m.proof_reason_signature },
  "The proof identifier does not match.": { kind: "mismatch", reason: m.proof_reason_id },
  "The proof expiry does not match.": { kind: "mismatch", reason: m.proof_reason_expiry },
};

export function describeFailure(message: string): { kind: FailureKind; reason: string } {
  const entry = known[message];
  return entry ? { kind: entry.kind, reason: entry.reason() } : { kind: "mismatch", reason: m.proof_reason_unknown() };
}
