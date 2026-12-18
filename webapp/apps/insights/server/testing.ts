// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A configuration for tests and the OpenAPI export: placeholder credentials
// only, never used against a real service.
import type { Sources } from "./dashboard";

export const testEnvironment: Record<string, string> = {
  NODE_ENV: "test",
  INSIGHTS_PUBLIC_URL: "https://insights.test",
  INSIGHTS_ADMIN_GITHUB_IDS: "1",
  INSIGHTS_GITHUB_CLIENT_ID: "test-client",
  INSIGHTS_GITHUB_CLIENT_SECRET: "test-secret",
  INSIGHTS_SESSION_SECRET: Buffer.alloc(32, 7).toString("base64url"),
  INSIGHTS_CMS_URL: "http://cms.test",
  INSIGHTS_CMS_READ_TOKEN: "read-token",
  INSIGHTS_CMS_LINKS_TOKEN: "links-token",
  INSIGHTS_CMS_ANNOTATIONS_TOKEN: "annotations-token",
};

const unused = () => { throw new Error("not used"); };
export const unusedSources: Sources = {
  cms: { daily: unused, blog: unused, links: unused, createLink: unused, shortenLink: unused, archiveLink: unused, annotations: unused, createAnnotation: unused, editAnnotation: unused, deleteAnnotation: unused },
  counter: null,
  releases: [],
};
