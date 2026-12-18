// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { createApp } from "./app";
import { githubSignIn } from "./auth";
import { httpCmsClient } from "./cms";
import { loadConfig } from "./config";
import { httpCounterClient } from "./counter";
import { releases } from "./releases.generated";
import { tokenProblems, watchTokens } from "./token-check";

const config = loadConfig();
const distDir = process.env.INSIGHTS_DIST_DIR ?? new URL("../dist", import.meta.url).pathname;
let draining = false;
const tokens = watchTokens(() => tokenProblems(config.cms.url, config.cms.tokens));
const app = createApp({
  config,
  sources: {
    cms: httpCmsClient(config.cms.url, config.cms.tokens),
    counter: config.counter ? httpCounterClient(config.counter.url, config.counter.token) : null,
    releases,
  },
  signIn: githubSignIn(config),
  distDir: await Bun.file(`${distDir}/index.html`).exists() ? distDir : undefined,
  isDraining: () => draining,
  isConfigured: tokens.ready,
});
const server = Bun.serve({ port: config.port, fetch: app.fetch, idleTimeout: 30 });
console.info(JSON.stringify({ level: "info", message: "clemii Insights listening", port: server.port, counter: Boolean(config.counter) }));

// Graceful shutdown for rolling updates, as the CMS's (apps/cms/src/index.ts):
// report not-ready while health checks move traffic away, let requests in
// flight finish, then exit inside the platform's grace period.
let stopping = false;
process.on("SIGTERM", async () => {
  if (stopping) return;
  stopping = true;
  draining = true;
  await Bun.sleep(Number(process.env.INSIGHTS_SHUTDOWN_DRAIN_MS ?? 10_000));
  const deadline = Date.now() + 10_000;
  while (server.pendingRequests > 0 && Date.now() < deadline) await Bun.sleep(50);
  await server.stop(true);
  process.exit(0);
});
