// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// When a screen fails. After a deploy, an admin opened before it asks for
// scripts of the earlier build, which are gone: it reloads into the new build,
// once, instead of failing. Any other failure says so and offers a reload.
//
// A script that fails to load is no proof of a deploy: Safari also cancels the
// scripts still loading when the owner leaves for another address, and a
// reload then would pull them back to the screen they were leaving. So the
// admin takes over every failed script (Vite's vite:preloadError, which every
// screen's script passes through; TanStack Router would otherwise reload on
// its own) and reloads only once the server names a new build.
import type { ErrorComponentProps } from "@tanstack/react-router";
import { RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const reloadedKey = "clemii-admin-reloaded-at";
const entryPattern = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/;

/** A script that failed to load: Chromium, Firefox and Safari word it differently. */
export function isStaleBuild(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /dynamically imported module|module script failed|error loading dynamically imported|Unable to preload CSS/i.test(message);
}

/** The script this page started from: the build it runs. */
function entryScript() {
  return document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
}

/**
 * Whether the server now serves another build than this page runs: the admin's
 * page, never cached, names another entry script. Scripts are cached for good
 * on the way, so asking for this page's own script could still find it after a
 * deploy. A request that cannot finish, as when the page is being left or the
 * network is down, is no deploy.
 */
export async function isNewBuild(entry: string | undefined, request: typeof fetch = fetch, origin = location.origin) {
  if (!entry) return false;
  try {
    const response = await request("/", { cache: "no-store", credentials: "same-origin" });
    if (!response.ok) return false;
    const served = entryPattern.exec(await response.text())?.[1];
    return served !== undefined && new URL(served, origin).pathname !== new URL(entry, origin).pathname;
  } catch {
    return false;
  }
}

/** Reloads unless it just did, so a build that is broken, not stale, cannot loop. Returns whether it reloads. */
export function reloadForNewBuild() {
  try {
    const last = Number(sessionStorage.getItem(reloadedKey) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(reloadedKey, String(Date.now()));
  } catch {
    // Without storage there is no guard: show the error instead of risking a loop.
    return false;
  }
  window.location.reload();
  return true;
}

let check: Promise<boolean> | null = null;
let updated = false;

/** Asks once at a time whether a new build is out, and reloads into it if so. Answers whether one is. */
function checkForNewBuild() {
  check ??= isNewBuild(entryScript()).then((isNew) => {
    check = null;
    if (isNew) {
      updated = true;
      reloadForNewBuild();
    }
    return isNew;
  });
  return check;
}

/**
 * Vite's vite:preloadError: a screen's script failed to load. Taken over, so the
 * import settles without one and nothing else reloads; the screen then fails
 * into AppError, which waits for the answer.
 */
export function onScriptFailed(event: Event) {
  event.preventDefault();
  void checkForNewBuild();
}

export function AppError({ error }: ErrorComponentProps) {
  // A failed script is checked against the server first; until then the screen stays empty.
  const [state, setState] = useState<"checking" | "updated" | "failed">(() => (updated ? "updated" : check || isStaleBuild(error) ? "checking" : "failed"));
  useEffect(() => {
    if (state !== "checking") return;
    let current = true;
    void checkForNewBuild().then((isNew) => { if (current) setState(isNew ? "updated" : "failed"); });
    return () => { current = false; };
  }, [state]);
  if (state === "checking") return <div className="min-h-dvh bg-background" />;
  return (
    <div role="alert" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center">
      <h1 className="text-lg font-semibold">{state === "updated" ? "clemii has been updated" : "This screen could not be shown"}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        {state === "updated" ? "Reload to continue with the new version. Nothing you saved is lost." : "Reload to try again. Nothing you saved is lost."}
      </p>
      <Button onClick={() => window.location.reload()}><RotateCw />Reload</Button>
    </div>
  );
}
