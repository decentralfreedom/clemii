// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// "Show the data" as a file: exactly the table the page shows ("<5",
// "hidden" and "–" as they read), never a number the page does not show.

/** RFC 4180: a field with a comma, quote or line break is quoted, quotes doubled. A leading =, +, - or @ is prefixed with ' so a spreadsheet never runs it as a formula. */
export function csvField(value: string) {
  const safe = /^[=+\-@]/.test(value) && !/^[+-][\d.,]+%?$/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const toCsv = (columns: string[], rows: string[][]) => [columns, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";

/** A file name from a chart's label: "downloads-by-source-per-day.csv". */
export const csvName = (label: string) => `${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.csv`;

export function downloadCsv(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
