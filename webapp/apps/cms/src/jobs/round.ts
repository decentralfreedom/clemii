// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The publishing part of a scheduler round, shared by the long-running
// scheduler (jobs/scheduler.ts) and the one-off cms:publish-due
// (jobs/publish-due.ts): approved change sets whose time has come, then the
// scheduled posts that are due, then the sets and approved updates that waited
// for the posts just published, so they go live in the same round. Both entry
// points run it under the same single-runner lock (roundLock), so a manual run
// never overlaps the scheduler; the steps stay safe to run concurrently anyway
// (row locks, and an approval used up when applied).
//
// One clock: the round reads the database's now() once and every due and wait
// comparison in it uses that, as the due posts' query does.
//
// What waits for a linked post that is still going live (scheduled, or a draft
// with a go-live plan) is tried again every round. What can never go live as
// approved fails: it keeps why, is not tried again, and the owner approves it
// again or discards it (posts/service.ts applyWaitingProposals, sets/service.ts
// applyDueSets). Each failure, and each due post held for a link, is logged and
// alerted once (alerts/webhook.ts), never every round.
import { alertOnce, type Alert } from "../alerts/webhook";
import { databaseNow } from "../db/client";
import type { Cms } from "../media/service";
import { applyWaitingProposals, publishDuePosts } from "../posts/service";
import { applyDueSets } from "../sets/service";

/** The advisory lock every scheduler entry point takes for its round (jobs/single-runner.ts). */
export const roundLock = "hush-cms scheduler round";

export type Log = (level: "info" | "warn" | "error", message: string, details?: Record<string, unknown>) => void;

export const jsonLog: Log = (level, message, details = {}) => console[level](JSON.stringify({ level, message, ...details }));

export type RoundOptions = {
  log?: Log;
  /** Tells the owner once about a failure (alerts/webhook.ts); without it, failures are only logged. */
  alert?: Alert;
  /** The admin's origin (CMS_PUBLIC_URL), for a link in each alert. */
  adminUrl?: string;
};

const problemsOf = (item: { message: string; problems: string[] }) => (item.problems.length ? `${item.message} ${item.problems.join("; ")}` : item.message);

/** Runs the publishing steps once; false when one of them failed (logged), so the caller counts the round unhealthy. */
export async function publishingRound(cms: Cms, options: RoundOptions = {}) {
  const log = options.log ?? jsonLog;
  const alert = options.alert ?? (async () => {});
  const link = (path: string) => (options.adminUrl ? ` Open ${options.adminUrl}${path}` : "");
  const now = await databaseNow(cms.db);
  let healthy = true;
  /** Alerts after the failure is committed, once per key; a failed alert never fails the round. */
  const tell = async (key: string, text: string) => {
    try {
      if (await alertOnce(cms.db, key)) await alert(text);
    } catch (error) {
      log("error", "Alerting failed", { error: String(error) });
    }
  };

  const applySets = async () => {
    try {
      const { applied, failed, held } = await applyDueSets(cms, now);
      if (applied.length) log("info", "Applied due change sets", { sets: applied.map((set) => set.title), revisions: applied.map((set) => set.appliedRevision) });
      for (const set of held) log("info", "A due change set is busy; trying again next round", { set: set.title, code: set.code });
      for (const set of failed) {
        log("warn", "A change set failed and is not tried again until the owner approves it again", { set: set.title, code: set.code, problems: set.problems });
        await tell(`set-failed:${set.id}:${set.approvedAt.toISOString()}`, `clemii CMS: the approved change set "${set.title}" could not go live and is not tried again. ${problemsOf(set)} Try it again or withdraw it in the admin.${link(`/sets/${set.id}`)}`);
      }
    } catch (error) {
      healthy = false;
      log("error", "Applying due change sets failed", { error: String(error) });
    }
  };
  // Sets first: a scheduled post linking to a post of a set then goes live in the same round.
  await applySets();
  let published = 0;
  try {
    const due = await publishDuePosts(cms.db, now);
    published = due.published.length;
    if (published) log("info", "Published due posts", { slugs: due.published.map((post) => `${post.lang}/${post.slug}`) });
    // A held post stays scheduled and goes live in the first round its linked posts are live; it is said once per scheduled time.
    for (const post of due.held) {
      const slug = `${post.lang}/${post.slug}`;
      const key = `post-held:${post.id}:${post.publishedAt.toISOString()}`;
      try {
        if (!(await alertOnce(cms.db, key))) continue;
        log("warn", "Holding a due post: it links to posts that are not live", { slug, links: post.links });
        await alert(`clemii CMS: the scheduled post ${slug} is due but held, because it links to pages that are not live: ${post.links.join(", ")}. It goes live in the first round they are; publish or schedule them, or remove the links.${link(`/posts/${post.id}`)}`);
      } catch (error) {
        log("error", "Alerting failed", { error: String(error) });
      }
    }
  } catch (error) {
    healthy = false;
    log("error", "Publishing due posts failed", { error: String(error) });
  }
  // Approved updates and sets waiting for posts just published follow in the same round.
  if (published) await applySets();
  try {
    const { applied, failed, held } = await applyWaitingProposals(cms, now);
    if (applied.length) log("info", "Applied approved updates whose linked posts are live", { slugs: applied.map((post) => `${post.lang}/${post.slug}`) });
    for (const post of held) log("info", "An approved update is busy; trying again next round", { slug: `${post.lang}/${post.slug}`, code: post.code });
    for (const post of failed) {
      const slug = `${post.lang}/${post.slug}`;
      log("warn", "An approved update failed and is not tried again until the owner approves it again", { slug, code: post.code, problems: post.problems });
      await tell(`update-failed:${post.id}:${post.approvedAt.toISOString()}`, `clemii CMS: the approved update to ${slug} could not go live and is not tried again. ${problemsOf(post)} Approve it again or discard it in the admin.${link(`/review/${post.id}`)}`);
    }
  } catch (error) {
    healthy = false;
    log("error", "Applying approved updates failed", { error: String(error) });
  }
  return healthy;
}
