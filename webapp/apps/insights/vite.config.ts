// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The server (server/index.ts) serves the built page to the signed-in owner. In
// development, Vite serves it with hot reload on http://localhost:5175 and
// forwards the API and sign-in to the fixture server of tests/e2e-server.ts.
const server = { target: process.env.INSIGHTS_DEV_URL ?? "https://localhost:4320", changeOrigin: true, secure: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { port: 5175, strictPort: true, proxy: { "/api": server, "/auth": server, "/__e2e": server } },
  build: {
    rolldownOptions: {
      output: {
        // Libraries change rarely: their own chunks cache apart from the app.
        codeSplitting: {
          groups: [
            { name: "charts", test: /node_modules[\\/].*(recharts|d3-|victory-vendor|internmap|decimal\.js-light|eventemitter3|lodash)/ },
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "ui", test: /node_modules[\\/](radix-ui|@radix-ui|sonner|lucide-react|@floating-ui|react-remove-scroll|aria-hidden)/ },
            { name: "zod", test: /node_modules[\\/]zod[\\/]/ },
          ],
        },
      },
    },
  },
});
