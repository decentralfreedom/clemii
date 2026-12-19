// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Writes openapi/insights.json, the API the page reads; bun run api:check fails when it is out of date.
import { mkdirSync, writeFileSync } from "node:fs";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { testEnvironment, unusedSources } from "./testing";

const app = createApp({ config: loadConfig(testEnvironment), sources: unusedSources, signIn: async () => { throw new Error("unused"); } });
const document = app.getOpenAPI31Document({ openapi: "3.1.0", info: { title: "clemii Insights", version: "1.0.0" }, security: [{ session: [] }] });
mkdirSync(new URL("../openapi", import.meta.url), { recursive: true });
writeFileSync(new URL("../openapi/insights.json", import.meta.url), `${JSON.stringify(document, null, 2)}\n`);
console.info("Wrote openapi/insights.json");
