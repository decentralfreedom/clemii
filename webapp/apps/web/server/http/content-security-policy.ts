// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

/** The site-wide policy, as hono/secure-headers takes it. No page has an exception. */
export const siteContentSecurityPolicy = {
  defaultSrc: ["'self'"],
  connectSrc: ["'self'"],
  imgSrc: ["'self'", "data:"],
  // A recording is played from the visitor's own browser. On every page, because the policy of the
  // page somebody arrived on stays in force when they open their recordings from it.
  mediaSrc: ["'self'", "blob:"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  objectSrc: ["'none'"],
  baseUri: ["'none'"],
  frameAncestors: ["'none'"],
};
