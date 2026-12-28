// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { expect, test } from "bun:test";
import { sitePages, toolPaths } from "../shared/site";

test("SEARCH-005 every indexable tool page says when its content last changed", () => {
  const pages = Object.values(toolPaths).flatMap((paths) => Object.values(paths)).map((path) => sitePages[path]!);
  expect(pages.length).toBeGreaterThanOrEqual(4);
  for (const page of pages.filter((page) => page.indexable)) {
    expect([page.canonicalPath, page.modified]).toEqual([page.canonicalPath, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
    const modified = Date.parse(page.modified!);
    expect(Number.isNaN(modified)).toBe(false);
    // A day of tolerance for a change written east of UTC.
    expect(modified).toBeLessThanOrEqual(Date.now() + 86_400_000);
  }
});
