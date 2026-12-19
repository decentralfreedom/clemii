// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Least privilege, checked rather than assumed: at start, each CMS token must
// carry exactly its one scope (the CMS's GET /v1/me names a token's scopes).
// A post-writing token pasted into the wrong variable keeps Insights not
// ready, so a deploy with it never replaces the running version.
import { z } from "zod";
import type { CmsTokens } from "./cms";

const expected: Record<keyof CmsTokens, string> = { read: "analytics:read", links: "links:write", annotations: "annotations:write" };
const variables: Record<keyof CmsTokens, string> = {
  read: "INSIGHTS_CMS_READ_TOKEN", links: "INSIGHTS_CMS_LINKS_TOKEN", annotations: "INSIGHTS_CMS_ANNOTATIONS_TOKEN",
};
const callerSchema = z.object({ actor: z.string(), scopes: z.array(z.string()) });

/** What is wrong with the tokens, by variable name and never by value; empty when each has exactly its scope. */
export async function tokenProblems(url: string, tokens: CmsTokens, fetcher: typeof fetch = fetch): Promise<string[]> {
  const problems: string[] = [];
  for (const key of Object.keys(expected) as Array<keyof CmsTokens>) {
    try {
      const response = await fetcher(new URL("/v1/me", url), { headers: { authorization: `Bearer ${tokens[key]}`, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      if (response.status === 401) { problems.push(`${variables[key]}: the CMS does not know this token, or it expired or was revoked`); continue; }
      if (!response.ok) { problems.push(`${variables[key]}: the CMS answered ${response.status}`); continue; }
      const caller = callerSchema.safeParse(await response.json());
      if (!caller.success) { problems.push(`${variables[key]}: the CMS's answer does not match its contract`); continue; }
      const scopes = [...caller.data.scopes].sort();
      if (scopes.length !== 1 || scopes[0] !== expected[key]) {
        problems.push(`${variables[key]}: needs exactly the ${expected[key]} scope, has ${scopes.join(", ") || "none"}`);
      }
    } catch (error) {
      problems.push(`${variables[key]}: the CMS did not answer (${(error as Error).name})`);
    }
  }
  return problems;
}

/** Checks the tokens until they pass, every 30 seconds; `ready` turns true once they do. */
export function watchTokens(check: () => Promise<string[]>, retryMs = 30_000) {
  let ready = false;
  const run = async () => {
    const problems = await check();
    if (!problems.length) {
      ready = true;
      console.info(JSON.stringify({ level: "info", message: "Each CMS token has exactly its scope" }));
      return;
    }
    console.error(JSON.stringify({ level: "error", message: "The CMS tokens are not as required; not ready", problems }));
    setTimeout(run, retryMs);
  };
  void run();
  return { ready: () => ready };
}
