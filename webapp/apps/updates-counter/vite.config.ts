// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// The Worker itself is configured in cloudflare.config.ts; this only lets
// `cf dev` and `cf build` run it in workerd through Vite.
export default defineConfig({
  plugins: [cloudflare()],
});
