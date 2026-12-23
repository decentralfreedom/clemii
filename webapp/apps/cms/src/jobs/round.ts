// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The publishing part of a scheduler round, shared by the long-running
// scheduler (jobs/scheduler.ts) and the one-off cms:publish-due
// (jobs/publish-due.ts): approved change sets whose time has come, then the
// scheduled posts that are due, then the sets and approved updates that waited
// for the posts just published, so they go live in the same round. Both entry
// points run it under the same single-runner lock (roundLock), so a manual run
// never overlaps the scheduler.
import type { Cms } from "../media/service";
import { applyWaitingProposals, publishDuePosts } from "../posts/service";
import { applyDueSets } from "../sets/service";

/** The advisory lock every scheduler entry point takes for its round (jobs/single-runner.ts). */
export const roundLock = "hush-cms scheduler round";

export type Log = (level: "info" | "warn" | "error", message: string, details?: Record<string, unknown>) => void;

export const jsonLog: Log = (level, message, details = {}) => console[level](JSON.stringify({ level, message, ...details }));

/** Runs the publishing steps once; false when one of them failed (logged), so the caller counts the round unhealthy. */
export async function publishingRound(cms: Cms, log: Log = jsonLog) {
  let healthy = true;
  const applySets = async () => {
    try {
      const { applied, held } = await applyDueSets(cms);
      if (applied.length) log("info", "Applied due change sets", { sets: applied.map((set) => set.title), revisions: applied.map((set) => set.appliedRevision) });
      for (const set of held) log("warn", "Holding a due change set: a post of it was refused", { set: set.title, code: set.code, problems: set.problems });
    } catch (error) {
      healthy = false;
      log("error", "Applying due change sets failed", { error: String(error) });
    }
  };
  // Sets first: a scheduled post linking to a post of a set then goes live in the same round.
  await applySets();
  let published = 0;
  try {
    const due = await publishDuePosts(cms.db);
    published = due.published.length;
    if (published) log("info", "Published due posts", { slugs: due.published.map((post) => `${post.lang}/${post.slug}`) });
    for (const post of due.held) log("warn", "Holding a due post: it links to posts that are not live", { slug: `${post.lang}/${post.slug}`, links: post.links });
  } catch (error) {
    healthy = false;
    log("error", "Publishing due posts failed", { error: String(error) });
  }
  // Approved updates and sets waiting for posts just published follow in the same round.
  if (published) await applySets();
  try {
    const { applied, held } = await applyWaitingProposals(cms);
    if (applied.length) log("info", "Applied approved updates whose linked posts are live", { slugs: applied.map((post) => `${post.lang}/${post.slug}`) });
    for (const post of held) log("warn", "Holding an approved update: it cannot be applied", { slug: `${post.lang}/${post.slug}`, code: post.code, problems: post.problems });
  } catch (error) {
    healthy = false;
    log("error", "Applying approved updates failed", { error: String(error) });
  }
  return healthy;
}
