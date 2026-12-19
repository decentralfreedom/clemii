// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// INSIGHTS-CSV: the data under a chart as a file, as the page shows it.
import { describe, expect, test } from "bun:test";
import { csvField, csvName, toCsv } from "./csv";
import { describeChange, formatCompact } from "./format";

describe("CSV export", () => {
  test("keeps what the table shows, quotes what needs it and never starts a formula", () => {
    expect(toCsv(["Day", "Downloads"], [["13 Dec 2026", "1,204"], ["14 Dec 2026", "<5"], ["15 Dec 2026", "hidden"]]))
      .toBe('Day,Downloads\r\n13 Dec 2026,"1,204"\r\n14 Dec 2026,<5\r\n15 Dec 2026,hidden\r\n');
    expect(csvField('Say "hi"')).toBe('"Say ""hi"""');
    expect(csvField("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvField("+12.5%")).toBe("+12.5%");
    expect(csvField("−7")).toBe("−7");
    expect(csvName("Downloads by source per day")).toBe("downloads-by-source-per-day.csv");
  });
});

describe("numbers in words", () => {
  test("axis ticks are compact from 1,000; a change reads as a marketer says it", () => {
    expect(formatCompact(800)).toBe("800");
    expect(formatCompact(1200)).toBe("1.2K");
    expect(describeChange({ delta: 184, percent: 278.8 })).toBe("up 278.8% (+184)");
    expect(describeChange({ delta: -7, percent: null })).toBe("down 7");
    expect(describeChange({ delta: 0, percent: 0 })).toBe("the same");
    expect(describeChange(null)).toBeNull();
  });
});
