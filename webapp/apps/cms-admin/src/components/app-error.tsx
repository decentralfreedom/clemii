// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// When a screen fails. After a deploy, an admin opened before it asks for
// scripts of the earlier build, which are gone: it reloads into the new build,
// once, instead of failing. Any other failure says so and offers a reload.
import type { ErrorComponentProps } from "@tanstack/react-router";
import { RotateCw } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

const reloadedKey = "clemii-admin-reloaded-at";

/** A script that failed to load: Chromium, Firefox and Safari word it differently. */
export function isStaleBuild(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /dynamically imported module|module script failed|error loading dynamically imported|Unable to preload CSS/i.test(message);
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

export function AppError({ error }: ErrorComponentProps) {
  const stale = isStaleBuild(error);
  useEffect(() => { if (stale) reloadForNewBuild(); }, [stale]);
  return (
    <div role="alert" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center">
      <h1 className="text-lg font-semibold">{stale ? "clemii has been updated" : "This screen could not be shown"}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        {stale ? "Reload to continue with the new version. Nothing you saved is lost." : "Reload to try again. Nothing you saved is lost."}
      </p>
      <Button onClick={() => window.location.reload()}><RotateCw />Reload</Button>
    </div>
  );
}
