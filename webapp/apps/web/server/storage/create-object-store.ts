// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import type { ServerConfig } from "../config";
import { LocalProofObjectStore } from "./local-object-store";
import { MirroredProofObjectStore } from "./mirrored-object-store";
import type { ProofObjectStore } from "./proof-object-store";
import { S3ProofObjectStore } from "./s3-object-store";

export const localObjectRoot = (config: Pick<ServerConfig, "dataDirectory">) => `${config.dataDirectory}/objects`;

export function createProofObjectStore(
  config: Pick<ServerConfig, "dataDirectory" | "publicBaseUrl" | "s3">,
): ProofObjectStore {
  const local = new LocalProofObjectStore(localObjectRoot(config), config.publicBaseUrl);
  if (!config.s3) return local;
  const s3 = new S3ProofObjectStore(config.s3.bucket, config.publicBaseUrl, config.s3);
  return config.s3.keepLocalCopy ? new MirroredProofObjectStore(s3, local) : s3;
}
