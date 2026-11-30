// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// A published post's cover, as Ghost shows a post's feature image, over its
// placeholder (Ghost's shared/feature-image-placeholder.tsx). The site renders the
// cover when it builds, a few minutes after publishing, so a cover that is not
// there yet is asked for again until it is, and fades in without a reload.
// Meanwhile the post's title image from the CMS (`fallback`) stands in for it,
// so a post with a title image never shows the placeholder once published; one
// without keeps the placeholder until the website's card exists.
import { ImageIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/** How often, and how long, to ask again for a cover the site has not built yet: 20 minutes, a slow website build. */
export const coverRetry = { everyMs: 15_000, attempts: 80 };

const fresh = (src: string | null) => ({ src, attempt: 0, loaded: false, missing: false, failed: false, fallbackLoaded: false });

export function PostCover({ src, fallback, className }: {
  src: string | null;
  /** What to show while `src` does not load: the post's title image from the CMS. */
  fallback?: string | null;
  className?: string;
}) {
  const [state, setState] = useState(() => fresh(src));
  // A new address starts over, as a new post would.
  const current = state.src === src ? state : fresh(src);
  if (current !== state) setState(current);

  useEffect(() => {
    if (!current.missing || current.attempt + 1 >= coverRetry.attempts) return;
    const timer = setTimeout(() => setState((value) => ({ ...value, attempt: value.attempt + 1, missing: false })), coverRetry.everyMs);
    return () => clearTimeout(timer);
  }, [current.missing, current.attempt]);

  // The stand-in only once the cover failed: a cover that loads costs no second image. It stays
  // beneath while the cover fades in over it, so the placeholder never shows between them.
  const standIn = fallback && fallback !== src && current.failed ? fallback : null;
  return (
    <span aria-hidden className={cn("relative flex items-center justify-center overflow-hidden bg-muted", className)}>
      <ImageIcon size={18} className="text-muted-foreground/50" />
      {standIn && (
        <img
          src={standIn} alt="" width={800} height={420} decoding="async" data-cover="fallback"
          onLoad={() => setState((value) => ({ ...value, fallbackLoaded: true }))}
          className={cn("absolute inset-0 size-full object-cover object-left transition-opacity duration-300", current.fallbackLoaded ? "opacity-100" : "opacity-0")}
        />
      )}
      {src && !current.missing && (
        <img
          key={current.attempt} src={src} alt="" width={800} height={420} loading="lazy" decoding="async" data-cover="cover"
          onLoad={() => setState((value) => ({ ...value, loaded: true }))}
          onError={() => setState((value) => ({ ...value, missing: true, failed: true }))}
          className={cn("absolute inset-0 size-full object-cover object-left transition-opacity duration-300", current.loaded ? "opacity-100" : "opacity-0")}
        />
      )}
    </span>
  );
}
