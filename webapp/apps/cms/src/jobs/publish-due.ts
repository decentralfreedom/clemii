// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Run every minute by a Coolify Scheduled Task: bun run cms:publish-due
import { connectDatabase } from "../db/client";
import { loadConfig } from "../config";
import { applyWaitingProposals, publishDuePosts } from "../posts/service";
import { applyDueSets } from "../sets/service";
import { createObjectStore } from "../storage/object-store";

const config = loadConfig();
const { db, close } = connectDatabase(config.databaseUrl);
const cms = { db, media: createObjectStore(config.media) };
const applySets = async () => {
  const sets = await applyDueSets(cms);
  console.info(JSON.stringify({ level: "info", message: "Applied due change sets", count: sets.applied.length, sets: sets.applied.map((set) => set.title) }));
  for (const set of sets.held) {
    console.warn(JSON.stringify({ level: "warn", message: "Holding a due change set: a post of it was refused", set: set.title, code: set.code, problems: set.problems }));
  }
};
try {
  await applySets();
  const { published, held } = await publishDuePosts(db);
  console.info(JSON.stringify({ level: "info", message: "Published due posts", count: published.length, slugs: published.map((post) => `${post.lang}/${post.slug}`) }));
  for (const post of held) {
    console.warn(JSON.stringify({ level: "warn", message: "Holding a due post: it links to posts that are not live", slug: `${post.lang}/${post.slug}`, links: post.links }));
  }
  // Approved updates and sets waiting for posts just published follow in the same run.
  if (published.length) await applySets();
  const updates = await applyWaitingProposals(cms);
  console.info(JSON.stringify({ level: "info", message: "Applied approved updates whose linked posts are live", count: updates.applied.length, slugs: updates.applied.map((post) => `${post.lang}/${post.slug}`) }));
  for (const post of updates.held) {
    console.warn(JSON.stringify({ level: "warn", message: "Holding an approved update: it cannot be applied", slug: `${post.lang}/${post.slug}`, code: post.code, problems: post.problems }));
  }
} finally {
  await close();
}
