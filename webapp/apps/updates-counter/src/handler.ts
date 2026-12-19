// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann

import { classify, isDelivery, type Countable } from "./classify.ts";
import { countingDay } from "./days.ts";

/** How long counting may take in the background before it is given up. */
export const COUNT_TIMEOUT_MS = 5_000;

/** Longest User-Agent passed on for hashing; the rest is cut, never stored. */
const MAX_AGENT_LENGTH = 512;

export interface Counter {
  record(day: string, countable: Countable, ip: string, userAgent: string): Promise<unknown>;
}

export interface HandlerDeps {
  /** Hostnames whose routes put this Worker in front of R2 (updates.clemii.com, updates.behu.sh). */
  routeHosts: ReadonlySet<string>;
  /** Only before routes exist: the origin that workers.dev requests are passed to. */
  previewOrigin: string | null;
  counterFor(day: string): Counter;
  readApi(request: Request): Promise<Response>;
  fetch(request: Request): Promise<Response>;
  waitUntil(promise: Promise<unknown>): void;
  now(): number;
  /** Receives fixed messages only, never request data. */
  log(message: string): void;
  /** Defaults to COUNT_TIMEOUT_MS. */
  countTimeoutMs?: number;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function count(deps: HandlerDeps, day: string, countable: Countable, ip: string, userAgent: string) {
  try {
    const recorded = Promise.resolve().then(() => deps.counterFor(day).record(day, countable, ip, userAgent));
    await withTimeout(recorded, deps.countTimeoutMs ?? COUNT_TIMEOUT_MS);
  } catch (error) {
    deps.log(`updates-counter: counting skipped (${errorName(error)})`);
  }
}

/**
 * Passes the request to the origin and returns the origin's response as it is:
 * same object, same status, headers and body stream. Counting is decided from
 * the request and the response status only, after the response is in hand, and
 * runs in waitUntil, so it can neither delay nor change the response.
 */
export async function handle(request: Request, deps: HandlerDeps): Promise<Response> {
  const arrived = deps.now();
  const url = new URL(request.url);

  let upstream: Request;
  if (deps.routeHosts.has(url.hostname)) {
    upstream = request;
  } else if (url.pathname.startsWith("/v1/")) {
    return deps.readApi(request);
  } else if (deps.previewOrigin !== null) {
    upstream = new Request(new URL(url.pathname + url.search, deps.previewOrigin), {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: "manual",
    });
  } else {
    return new Response("Not found", { status: 404 });
  }

  const response = await deps.fetch(upstream);

  try {
    const userAgent = (request.headers.get("user-agent") ?? "").slice(0, MAX_AGENT_LENGTH);
    const countable = classify(url.pathname, userAgent);
    if (countable && isDelivery(request.method, response.status, request.headers.get("range"))) {
      const ip = request.headers.get("cf-connecting-ip") ?? "";
      deps.waitUntil(count(deps, countingDay(arrived), countable, ip, userAgent));
    }
  } catch (error) {
    deps.log(`updates-counter: counting skipped (${errorName(error)})`);
  }
  return response;
}
