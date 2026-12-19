// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { generatedPath, releasesModule } from "./generate-releases";

test("server/releases.generated.ts matches macos/release-notes (bun run releases:generate)", () => {
  expect(readFileSync(generatedPath, "utf8")).toBe(releasesModule());
});
