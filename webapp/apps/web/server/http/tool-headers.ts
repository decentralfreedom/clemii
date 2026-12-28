// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The site's Content-Security-Policy, and the two changes the audio-to-text
// tool needs on its own pages and files only:
//
// - script-src adds 'wasm-unsafe-eval'. Compiling WebAssembly needs it, and the
//   speech runtime is WebAssembly. It allows compiling WebAssembly only; it
//   does not allow eval() or new Function() for JavaScript, and scripts still
//   come from this origin alone.
// - connect-src adds the model origin (https://models.clemii.com, an R2 bucket
//   behind clemii's domain), where the worker downloads the speech model once.
// - Cross-Origin-Embedder-Policy: require-corp. With the Cross-Origin-Opener-
//   Policy every page already has, it makes the page cross-origin isolated,
//   which lets the runtime use SharedArrayBuffer and so several CPU threads:
//   63 s of audio took 5.7 s instead of 40 s on an M5. It only restricts: the
//   page may then load nothing from other origins that does not opt in, and it
//   loads nothing from other origins anyway.
//
// A dedicated worker takes its policy from its own script's response, not from
// the page, so the worker's files (transcriberAssetPrefix) get the same headers.
import type { MiddlewareHandler } from "hono";
import { audioToTextPaths, defaultModelOrigin, transcriberAssetPrefix } from "../../shared/transcription";

/** The site-wide policy, as hono/secure-headers takes it. */
export const siteContentSecurityPolicy = {
  defaultSrc: ["'self'"],
  connectSrc: ["'self'"],
  imgSrc: ["'self'", "data:"],
  // A recording is played from the visitor's own browser. On every page, because the policy of the
  // page somebody arrived on stays in force when they open their meetings from it.
  mediaSrc: ["'self'", "blob:"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  objectSrc: ["'none'"],
  baseUri: ["'none'"],
  frameAncestors: ["'none'"],
};

const directiveNames: Record<keyof typeof siteContentSecurityPolicy, string> = {
  defaultSrc: "default-src", connectSrc: "connect-src", imgSrc: "img-src", mediaSrc: "media-src", scriptSrc: "script-src",
  styleSrc: "style-src", objectSrc: "object-src", baseUri: "base-uri", frameAncestors: "frame-ancestors",
};

/** A policy as its header value, in the same order hono/secure-headers writes it. */
export function serializePolicy(policy: typeof siteContentSecurityPolicy) {
  return (Object.keys(directiveNames) as (keyof typeof siteContentSecurityPolicy)[])
    .map((key) => `${directiveNames[key]} ${policy[key].join(" ")}`).join("; ");
}

/** The tool's policy: the site's, with WebAssembly compilation and the model origin allowed, nothing else changed. */
export function toolContentSecurityPolicy(modelOrigin = defaultModelOrigin) {
  return serializePolicy({
    ...siteContentSecurityPolicy,
    connectSrc: [...siteContentSecurityPolicy.connectSrc, modelOrigin],
    scriptSrc: [...siteContentSecurityPolicy.scriptSrc, "'wasm-unsafe-eval'"],
  });
}

const toolPages = new Set<string>(Object.values(audioToTextPaths));

/** Whether a request path gets the tool's headers: its two pages and its worker files, nothing else. */
export function needsToolHeaders(path: string) {
  return toolPages.has(path) || path.startsWith(transcriberAssetPrefix);
}

/**
 * Registered before hono/secure-headers, so it runs after it on the way out
 * and replaces only the policy it set.
 */
export function toolHeaders(modelOrigin = defaultModelOrigin): MiddlewareHandler {
  const policy = toolContentSecurityPolicy(modelOrigin);
  return async (context, next) => {
    await next();
    if (!needsToolHeaders(context.req.path)) return;
    context.res.headers.set("content-security-policy", policy);
    context.res.headers.set("cross-origin-embedder-policy", "require-corp");
  };
}
