// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Before a live post that other posts link to is unpublished or moved to
// another address, the CMS answers 409 linked_from with those posts; the owner
// sees them here, in a dialog, and confirms or keeps the post as it is. What
// happens to their links is said up front: unpublished, they show as plain text
// on the website until the post is back; moved, they lead to the new address
// and the old one redirects there.
import { useCallback, useRef, useState } from "react";
import { CmsError } from "@/api/fetcher";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export type LinkedChange = "unpublish" | "move";

/** The posts the CMS named, when it refused a change for posts linking to this one. */
export const linkedFrom = (error: unknown) => (error instanceof CmsError && error.code === "linked_from" ? error.problems : undefined);

/** Asks the owner to confirm a change that affects posts linking to this one; resolves true when confirmed. */
export function useLinkedFromDialog() {
  const [asking, setAsking] = useState<{ change: LinkedChange; posts: string[] } | null>(null);
  const answer = useRef<(confirmed: boolean) => void>(() => {});
  const ask = useCallback((change: LinkedChange, posts: string[]) => new Promise<boolean>((resolve) => {
    answer.current = resolve;
    setAsking({ change, posts });
  }), []);
  const close = (confirmed: boolean) => {
    setAsking(null);
    answer.current(confirmed);
  };
  const dialog = (
    <AlertDialog open={Boolean(asking)} onOpenChange={(open) => { if (!open) close(false); }}>
      <AlertDialogContent data-testid="linked-from-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{asking?.change === "move" ? "Change the address of a linked post?" : "Unpublish a linked post?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {asking?.change === "move"
              ? "These posts link to it. Their links keep working: they lead to the new address, and the old address redirects there."
              : "These posts link to it. On the website their links to it show as plain text until it is published again or you edit them."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-60 list-disc space-y-1 overflow-y-auto pl-5 text-sm" aria-label="Posts linking to it">
          {asking?.posts.map((post) => <li key={post} className="break-words">{post}</li>)}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>{asking?.change === "move" ? "Keep the address" : "Keep it live"}</AlertDialogCancel>
          <AlertDialogAction onClick={() => close(true)}>{asking?.change === "move" ? "Change address" : "Unpublish anyway"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { ask, dialog };
}
