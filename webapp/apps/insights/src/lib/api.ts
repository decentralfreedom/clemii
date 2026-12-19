// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The page's calls to its server (openapi/insights.json). The types are the
// server's own schemas, so the two cannot drift apart.
import type { Dashboard, Link } from "../../server/schema";
import type { NewLink } from "@clemii/links";

export type { Dashboard, Link };
export type Kpi = Dashboard["kpis"]["pageviews"];
export type Shown = Kpi["value"];
export type Annotation = Dashboard["annotations"][number];
export type Range = { range: "7d" | "30d" | "90d" | "custom"; from?: string; to?: string };

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly problems: string[] = []) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  // The session ended: the server's sign-in page takes over, returning here afterwards.
  if (response.status === 401) {
    window.location.assign(`/auth/github?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    throw new ApiError(401, "unauthorized", "Signed out.");
  }
  if (response.status === 204) return undefined as T;
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = (json as { error?: { code?: string; message?: string; problems?: string[] } }).error;
    throw new ApiError(response.status, error?.code ?? "failed", error?.message ?? `The server answered ${response.status}.`, error?.problems ?? []);
  }
  return json as T;
}

const query = (range: Range, extra: Record<string, string> = {}) => `?${new URLSearchParams({
  range: range.range, ...(range.range === "custom" && range.from && range.to ? { from: range.from, to: range.to } : {}), ...extra,
})}`;

export const api = {
  me: () => request<{ login: string }>("GET", "/api/v1/me"),
  dashboard: (range: Range) => request<Dashboard>("GET", `/api/v1/dashboard${query(range)}`),
  links: (range: Range, archived: boolean) => request<{ window: { from: string; to: string } | null; links: Link[] }>("GET", `/api/v1/links${query(range, { archived: String(archived) })}`),
  createLink: (link: NewLink) => request<Link>("POST", "/api/v1/links", link),
  shortenLink: (id: string, shortCode?: string) => request<Link>("POST", `/api/v1/links/${id}/short-code`, shortCode ? { shortCode } : {}),
  archiveLink: (id: string) => request<Link>("DELETE", `/api/v1/links/${id}`),
  createAnnotation: (input: { date: string; title: string }) => request<Annotation>("POST", "/api/v1/annotations", input),
  editAnnotation: (id: string, input: { date?: string; title?: string }) => request<Annotation>("PATCH", `/api/v1/annotations/${id}`, input),
  deleteAnnotation: (id: string) => request<void>("DELETE", `/api/v1/annotations/${id}`),
  signOut: () => request<void>("POST", "/auth/sign-out"),
};
