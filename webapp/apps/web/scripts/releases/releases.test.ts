// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { describe, expect, test } from "bun:test";
import { releaseImages } from "@clemii/release-notes";
import { readAllReleaseNotes } from "@clemii/release-notes/files";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { latestRelease, releases } from "../../shared/releases";
import { generatedPath, releasesModule } from "./generate-releases";

describe("release catalogue", () => {
  test("shared/releases.generated.ts matches macos/release-notes (bun run releases:generate)", () => {
    expect(readFileSync(generatedPath, "utf8")).toBe(releasesModule());
  });

  test("every picture a release can wear exists at 1200x630, as WebP and JPEG", async () => {
    for (const image of releaseImages) {
      for (const format of ["webp", "jpeg"] as const) {
        const path = resolve(import.meta.dir, `../../public/media/releases/${image}.${format === "jpeg" ? "jpg" : "webp"}`);
        const metadata = await sharp(path).metadata();
        expect({ image, format: metadata.format, width: metadata.width, height: metadata.height })
          .toEqual({ image, format, width: 1200, height: 630 });
      }
    }
  });

  test("the release notes' heading art is the brothers on a clear background", async () => {
    const metadata = await sharp(resolve(import.meta.dir, "../../public/media/releases/brothers.webp")).metadata();
    expect({ format: metadata.format, width: metadata.width, height: metadata.height, alpha: metadata.hasAlpha })
      .toEqual({ format: "webp", width: 760, height: 506, alpha: true });
  });

  test("downloads keep their immutable addresses", () => {
    expect(latestRelease).toBe(releases[0]);
    expect(releases.find((release) => release.build === 19)?.downloadURL)
      .toBe("https://updates.clemii.com/downloads/clemii-0.1.0-alpha.10-build.19.dmg");
    expect(releases.find((release) => release.build === 18)?.downloadURL)
      .toBe("https://updates.behu.sh/downloads/hush-0.1.0-alpha.9-build.18.dmg");
    for (const release of releases.filter((candidate) => candidate.build >= 19)) {
      expect(release.downloadURL).toBe(`https://updates.clemii.com/downloads/clemii-${release.version}-build.${release.build}.dmg`);
    }
  });

  test("lists exactly the published releases, newest first", () => {
    const published = readAllReleaseNotes().filter((release) => release.published).map((release) => release.slug);
    expect(releases.map((release) => release.slug)).toEqual(published);
  });
});
