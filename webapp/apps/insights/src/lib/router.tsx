// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Three pages need no router library: the address is the state (path and the
// range in the query), so every view can be bookmarked and shared with the owner's other devices.
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import type { Range } from "./api";

const changed = "insights:navigate";
const subscribe = (callback: () => void) => {
  window.addEventListener("popstate", callback);
  window.addEventListener(changed, callback);
  return () => { window.removeEventListener("popstate", callback); window.removeEventListener(changed, callback); };
};

export const useLocation = () => {
  const href = useSyncExternalStore(subscribe, () => window.location.pathname + window.location.search);
  const url = new URL(href, window.location.origin);
  return { path: url.pathname, search: url.searchParams };
};

export function navigate(to: string, { replace = false } = {}) {
  if (replace) window.history.replaceState(null, "", to);
  else window.history.pushState(null, "", to);
  window.dispatchEvent(new Event(changed));
  if (!replace) window.scrollTo({ top: 0 });
}

/** A link within Insights: a real anchor (open in a new tab works), navigated in place on a plain click. */
export function AppLink({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={click} {...props} />;
}

const presets = ["7d", "30d", "90d"] as const;

/** The range in the address: ?range=7d, or ?range=custom&from=…&to=…; 30 days by default (a marketer's month). */
export function rangeFrom(search: URLSearchParams): Range {
  const range = search.get("range");
  if (range === "custom" && search.get("from") && search.get("to")) return { range, from: search.get("from")!, to: search.get("to")! };
  return { range: presets.find((preset) => preset === range) ?? "30d" };
}

/** Whether charts overlay the previous period (on unless turned off). */
export const compareFrom = (search: URLSearchParams) => search.get("compare") !== "off";

/** The query that keeps the range and the comparison across pages. */
export function rangeQuery(range: Range, compare: boolean) {
  const query = new URLSearchParams();
  if (range.range !== "30d") query.set("range", range.range);
  if (range.range === "custom") { query.set("from", range.from!); query.set("to", range.to!); }
  if (!compare) query.set("compare", "off");
  const text = query.toString();
  return text ? `?${text}` : "";
}
