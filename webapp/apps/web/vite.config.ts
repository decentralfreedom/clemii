import { paraglideVitePlugin } from "@inlang/paraglide-js";
import paraglideConfig from "./project.inlang/paraglide.config.ts";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { sitePages, privatePageMetadata } from "./shared/site.ts";
import { renderPageHead } from "./shared/site-head.ts";
import { modelOriginFrom } from "./shared/transcription.ts";

export default defineConfig({
  plugins: [paraglideVitePlugin({ project: "./project.inlang", ...paraglideConfig }), react(), tailwindcss(), {
    name: "hush-page-metadata",
    transformIndexHtml(html, context) {
      const page = sitePages[context.path === "/index.html" ? "/" : context.path] ?? privatePageMetadata;
      return html.replace("<!--clemii-head-start--><!--clemii-head-end-->", `<!--clemii-head-start-->${renderPageHead(page)}<!--clemii-head-end-->`);
    },
  }],
  // Dev server only: pre-bundle three.js with the add-ons the scenes use, so they
  // share one instance. Otherwise late-discovered add-ons bring their own copy and
  // the rose falls back to its 2D drawing.
  optimizeDeps: {
    include: [
      "three",
      "three/addons/loaders/GLTFLoader.js",
      "three/addons/environments/RoomEnvironment.js",
      "three/addons/utils/BufferGeometryUtils.js",
    ],
  },
  server: {
    proxy: {
      "/models": "http://127.0.0.1:3000",
      "/events": "http://127.0.0.1:3000",
      "/speech": "http://127.0.0.1:3000",
      "/v1": "http://127.0.0.1:3000",
      "/health": "http://127.0.0.1:3000",
      "/openapi.json": "http://127.0.0.1:3000",
    },
  },
  // The audio-to-text tool's worker, its chunks and the speech runtime's WebAssembly
  // live apart from the site's code, under the one prefix that gets the tool's
  // headers (server/http/tool-headers.ts). Nothing here loads before a person adds a file.
  // Where the audio-to-text tool downloads its model: models.clemii.com, or CLEMII_MODEL_ORIGIN
  // for a local test; the server allows the same origin on the tool's pages (server/config.ts).
  define: { __CLEMII_MODEL_ORIGIN__: JSON.stringify(modelOriginFrom(process.env)) },
  // parakeet.js imports the full runtime (with its 25 MB WebGPU build); the tool runs the
  // WebAssembly build only (12 MB), so both resolve to that one module.
  resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: "onnxruntime-web/wasm" }] },
  worker: {
    format: "es",
    rolldownOptions: {
      output: {
        entryFileNames: "tools/transcribe/[name]-[hash].js",
        chunkFileNames: "tools/transcribe/[name]-[hash].js",
        assetFileNames: "tools/transcribe/[name]-[hash][extname]",
      },
    },
  },
  build: {
    target: "es2022",
    cssMinify: "lightningcss",
    // scripts/prerender.ts reads it to preload the landing scene on first visits.
    manifest: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Cache the deferred 3D engine independently of the small scene module.
          groups: [{ name: "three", test: /node_modules\/three\//, maxSize: 400_000 }],
        },
      },
    },
  },
});
