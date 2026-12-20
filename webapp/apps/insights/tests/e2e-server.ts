// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Insights for its browser journeys (playwright.config.ts) and development
// (bun run dev): the real app over HTTPS with a throwaway certificate, so
// the __Host- session cookie behaves as on insights.clemii.com, reading the
// fake CMS and counter of tests/fixtures.ts over their HTTP contracts.
// Four instances: PORT with the update counter, PORT + 1 without it ("no
// data yet"), PORT + 2 a fresh install (fixtures.ts, freshStart): the website
// counted from 27 days before yesterday, the counter only yesterday; PORT + 3
// the counter's first two days in the shape production showed them (fixtures.ts,
// sparseStart). GET /__e2e/sign-in signs the browser in as the owner; that route
// exists only in this test server, never in the app (server/app.ts).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { createApp } from "../server/app";
import { httpCmsClient } from "../server/cms";
import { loadConfig } from "../server/config";
import { httpCounterClient } from "../server/counter";
import { startSession } from "../server/session";
import { testEnvironment } from "../server/testing";
import { fakeCms, fakeCmsState, fakeCounter, fixtureTimeline, freshStart, fullCoverage, sparseStart, type FixtureCoverage } from "./fixtures";

const port = Number(process.env.PORT ?? 4320);
const now = new Date();
const distDir = join(import.meta.dir, "../dist");
const certificateDir = await mkdtemp(join(tmpdir(), "clemii-insights-tls-"));
const openssl = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
  "-addext", "subjectAltName=DNS:localhost", "-keyout", join(certificateDir, "key.pem"), "-out", join(certificateDir, "cert.pem")]);
if (openssl.exitCode !== 0) throw new Error(`openssl failed: ${openssl.stderr.toString()}`);
const tls = { key: Bun.file(join(certificateDir, "key.pem")), cert: Bun.file(join(certificateDir, "cert.pem")) };

function instance(at: number, withCounter: boolean, coverage: FixtureCoverage = fullCoverage) {
  const cmsServer = Bun.serve({ port: 0, fetch: fakeCms(fakeCmsState(now, coverage)).fetch });
  const counterServer = Bun.serve({ port: 0, fetch: fakeCounter(now, "counter-token", coverage).fetch });
  // The browser's origin: this server, or the Vite dev server in front of it.
  const publicUrl = process.env.INSIGHTS_E2E_ORIGIN && at === port ? process.env.INSIGHTS_E2E_ORIGIN : `https://localhost:${at}`;
  const config = loadConfig({
    ...testEnvironment, INSIGHTS_PUBLIC_URL: publicUrl, INSIGHTS_CMS_URL: `http://localhost:${cmsServer.port}`,
    ...(withCounter ? { INSIGHTS_COUNTER_URL: `http://localhost:${counterServer.port}`, INSIGHTS_COUNTER_TOKEN: "counter-token" } : {}),
  });
  const app = new Hono();
  app.get("/__e2e/sign-in", (context) => {
    startSession(context, config.sessionSecret, { githubUserId: 1, githubLogin: "owner" });
    const to = context.req.query("to");
    return context.redirect(to && /^\/(?![/\\])/.test(to) ? to : "/");
  });
  app.route("/", createApp({
    config,
    sources: {
      cms: httpCmsClient(config.cms.url, config.cms.tokens),
      counter: config.counter ? httpCounterClient(config.counter.url, config.counter.token) : null,
      releases: fixtureTimeline(now, coverage).releases,
    },
    // No GitHub here: the journeys sign in through /__e2e/sign-in.
    signIn: async () => { throw new Error("GitHub is not reachable from the journeys"); },
    distDir,
  }));
  Bun.serve({ port: at, fetch: app.fetch, tls });
  console.info(`clemii Insights journeys on https://localhost:${at}${withCounter ? "" : " (no update counter)"}${coverage === freshStart ? " (fresh install)" : ""}${coverage === sparseStart ? " (two install days)" : ""}`);
}

instance(port, true);
instance(port + 1, false);
instance(port + 2, true, freshStart);
instance(port + 3, true, sparseStart);
