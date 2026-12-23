// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// What an update or a change set waits for: the posts it links to that are not
// live yet (scheduled, or drafts with a go-live plan). The owner approves it at
// once; the CMS puts it live as soon as the last of them is, never before. The
// CMS words each wait ("waits for <slug>, goes live <time> UTC"), as the CLI
// prints it.
import type { LinkWait } from "@/api/cms.generated";

/** Each linked post once, in order of its slug. */
export const mergedWaits = (lists: ReadonlyArray<ReadonlyArray<LinkWait>>) =>
  [...new Map(lists.flat().map((wait) => [wait.slug, wait])).values()].sort((a, b) => a.slug.localeCompare(b.slug));

/** The waits in one line, for a row in Review. */
export const waitLine = (waits: ReadonlyArray<LinkWait>) => waits.map((wait) => wait.message).join("; ");

export function WaitList({ waits }: { waits: ReadonlyArray<LinkWait> }) {
  return <ul className="mt-1 list-disc pl-4" data-testid="wait-list">{waits.map((wait) => <li key={wait.slug}>{wait.message}</li>)}</ul>;
}
