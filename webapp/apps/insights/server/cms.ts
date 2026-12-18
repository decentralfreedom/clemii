// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// What Insights reads from and writes to the CMS (apps/cms, its OpenAPI
// document openapi/hush-cms.json). Three tokens, each with one narrow scope,
// so a read can never write: analytics:read for every read, links:write only
// for making, shortening and archiving tracked links, annotations:write only
// for annotations. The tokens stay on this server; the browser never sees them.
import { z } from "zod";
import type { NewLink } from "@clemii/links";
import type { Day } from "./days";

const pageTypes = ["home", "post", "release", "other"] as const;

const dailySchema = z.object({
  from: z.iso.date(), to: z.iso.date(),
  coverage: z.object({ from: z.iso.date().nullable(), to: z.iso.date().nullable(), importedAt: z.string().nullable() }),
  days: z.array(z.object({ date: z.iso.date(), pageviews: z.number().int(), downloads: z.number().int() })),
  pageTypes: z.array(z.object({ date: z.iso.date(), pageType: z.enum(pageTypes), pageviews: z.number().int(), downloads: z.number().int() })),
  attributedDownloads: z.array(z.object({
    date: z.iso.date(), pageType: z.enum(pageTypes), channel: z.string(),
    source: z.string(), medium: z.string(), campaign: z.string(), content: z.string(), downloads: z.number().int(),
  })),
});
export type CmsDaily = z.infer<typeof dailySchema>;

const blogSchema = z.object({
  from: z.iso.date().nullable(), to: z.iso.date().nullable(), trafficCounted: z.boolean(),
  posts: z.array(z.object({
    postId: z.string(), title: z.string(), status: z.string(),
    pageviews: z.number().int().nullable(), downloads: z.number().int().nullable(),
  })),
});
export type CmsBlog = z.infer<typeof blogSchema>;

export const linkSchema = z.object({
  id: z.string(), name: z.string(), path: z.string(), postId: z.string().nullable(),
  sharedOn: z.string(), source: z.string(), medium: z.string(), campaign: z.string(), content: z.string(),
  url: z.string().nullable(), shortCode: z.string().nullable(), shortUrl: z.string().nullable(),
  createdAt: z.string(), createdBy: z.string(), archivedAt: z.string().nullable(),
  pageviews: z.number().int(), downloads: z.number().int(),
});
export type CmsLink = z.infer<typeof linkSchema>;
const linksSchema = z.object({ from: z.iso.date().nullable(), to: z.iso.date().nullable(), links: z.array(linkSchema) });
export type CmsLinks = z.infer<typeof linksSchema>;

export const annotationSchema = z.object({
  id: z.string(), date: z.iso.date(), title: z.string(), createdBy: z.string(), createdAt: z.string(), updatedAt: z.string(),
});
export type CmsAnnotation = z.infer<typeof annotationSchema>;

export interface CmsClient {
  daily(from: Day, to: Day): Promise<CmsDaily>;
  blog(since: Day, days: number, until: Day): Promise<CmsBlog>;
  links(since: Day, days: number, archived: boolean, until: Day): Promise<CmsLinks>;
  createLink(link: NewLink): Promise<CmsLink>;
  shortenLink(id: string, shortCode?: string): Promise<CmsLink>;
  archiveLink(id: string): Promise<CmsLink>;
  annotations(): Promise<CmsAnnotation[]>;
  createAnnotation(input: { date: Day; title: string }): Promise<CmsAnnotation>;
  editAnnotation(id: string, input: { date?: Day; title?: string }): Promise<CmsAnnotation>;
  deleteAnnotation(id: string): Promise<void>;
}

/**
 * The CMS refused a request (4xx) with its own explanation, which the owner
 * should read (a taken short code, a duplicate link), or failed (5xx, network).
 */
export class CmsError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly problems: string[] = []) {
    super(message);
  }
}

export type CmsTokens = { read: string; links: string; annotations: string };

export function httpCmsClient(url: string, tokens: CmsTokens, fetcher: typeof fetch = fetch): CmsClient {
  async function call<T extends z.ZodType>(token: string, method: string, path: string, schema: T | null, body?: unknown): Promise<z.infer<T>> {
    let response: Response;
    try {
      response = await fetcher(new URL(path, url), {
        method,
        headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new CmsError(502, "cms_unreachable", `The CMS did not answer (${(error as Error).name}).`);
    }
    if (!response.ok) {
      const answer = await response.json().catch(() => ({})) as { error?: { code?: string; message?: string; problems?: string[] } };
      // A refusal of what the owner asked for passes on; anything else is the CMS's problem, not the owner's.
      if (response.status >= 400 && response.status < 500 && ![401, 403].includes(response.status)) {
        throw new CmsError(response.status, answer.error?.code ?? "refused", answer.error?.message ?? "The CMS refused the request.", answer.error?.problems ?? []);
      }
      throw new CmsError(502, "cms_failed", `The CMS answered ${response.status}${answer.error?.code ? ` (${answer.error.code})` : ""}.`);
    }
    if (!schema) return undefined as z.infer<T>;
    const parsed = schema.safeParse(await response.json());
    if (!parsed.success) throw new CmsError(502, "cms_contract", `The CMS's answer to ${method} ${path.split("?")[0]} does not match its contract.`);
    return parsed.data;
  }
  const query = (values: Record<string, string>) => `?${new URLSearchParams(values)}`;
  return {
    daily: (from, to) => call(tokens.read, "GET", `/v1/analytics/daily${query({ from, to })}`, dailySchema),
    blog: (since, days, until) => call(tokens.read, "GET", `/v1/blog${query({ since, days: String(days), until })}`, blogSchema),
    links: (since, days, archived, until) => call(tokens.read, "GET", `/v1/links${query({ since, days: String(days), archived: String(archived), until })}`, linksSchema),
    createLink: (link) => call(tokens.links, "POST", "/v1/links", linkSchema, link),
    shortenLink: (id, shortCode) => call(tokens.links, "POST", `/v1/links/${encodeURIComponent(id)}/short-code`, linkSchema, shortCode ? { shortCode } : {}),
    archiveLink: (id) => call(tokens.links, "DELETE", `/v1/links/${encodeURIComponent(id)}`, linkSchema),
    annotations: async () => (await call(tokens.read, "GET", "/v1/annotations", z.object({ annotations: z.array(annotationSchema) }))).annotations,
    createAnnotation: (input) => call(tokens.annotations, "POST", "/v1/annotations", annotationSchema, input),
    editAnnotation: (id, input) => call(tokens.annotations, "PATCH", `/v1/annotations/${encodeURIComponent(id)}`, annotationSchema, input),
    deleteAnnotation: async (id) => { await call(tokens.annotations, "DELETE", `/v1/annotations/${encodeURIComponent(id)}`, null); },
  };
}
