// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

/**
 * The only paths the Worker sees: the appcast, the release files starting with
 * "clemii" (update ZIPs, deltas such as clemii23-22.delta, and release notes,
 * which pass through uncounted) and the DMGs. Everything else on the update
 * hosts never reaches it. Route patterns allow a wildcard only at the end of
 * the path: https://developers.cloudflare.com/workers/configuration/routing/routes/
 */
export const ROUTES = [
  { pattern: "updates.clemii.com/alpha/appcast.xml", zone: "clemii.com" },
  { pattern: "updates.clemii.com/alpha/clemii*", zone: "clemii.com" },
  { pattern: "updates.clemii.com/downloads/*", zone: "clemii.com" },
  // Builds released as hush still read their feed here (macos/docs/operations/app-updates.md).
  { pattern: "updates.behu.sh/alpha/appcast.xml", zone: "behu.sh" },
  { pattern: "updates.behu.sh/alpha/clemii*", zone: "behu.sh" },
  { pattern: "updates.behu.sh/downloads/*", zone: "behu.sh" },
] as const;

/**
 * Two modes, one Worker:
 * - default (`cf deploy`): no routes. workers.dev passes requests to the origin
 *   for verification and serves the read endpoint.
 * - `live` (`cf deploy --mode live`): the routes above are attached; workers.dev
 *   serves only the read endpoint.
 */
export default defineConfig(({ mode }) => {
  const live = mode === "live";
  return {
    worker: {
      name: "clemii-updates-counter",
      compatibilityDate: "2026-12-01",
      entrypoint,
      // The read endpoint lives on workers.dev; it would default to off once routes exist.
      workersDev: true,
      previewUrls: false,
      // No request details leave the Worker: Workers Logs, traces and Logpush stay off.
      observability: {
        enabled: false,
        logs: { enabled: false, invocationLogs: false, persist: false },
        traces: { enabled: false },
      },
      logpush: false,
      exports: {
        DayCounter: exports.durableObject({ storage: "sqlite" }),
        TotalsStore: exports.durableObject({ storage: "sqlite" }),
      },
      env: {
        ROUTE_HOSTS: bindings.text("updates.clemii.com,updates.behu.sh"),
        PREVIEW_ORIGIN: live ? undefined : bindings.text("https://updates.clemii.com"),
        READ_TOKEN: bindings.secret(),
      },
      triggers: live ? ROUTES.map((route) => triggers.fetch(route)) : [],
    },
  };
});
