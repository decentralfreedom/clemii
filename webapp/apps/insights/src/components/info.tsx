// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Where a number's caveats live: behind one info button, in a popover that
// lies over the page, so the page itself never grows or shifts. A real
// button with a label, reachable by keyboard; Escape or a click outside
// closes it.
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export function InfoPopover({ label, children, className, trigger, align = "start" }: {
  /** The button's accessible name, e.g. "About Active installs". */
  label: string; children: ReactNode; className?: string;
  /** Visible text instead of the icon alone, e.g. "More". */
  trigger?: ReactNode; align?: "start" | "center" | "end";
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} title={trigger ? undefined : label}
          className={cn(
            "relative z-10 inline-flex shrink-0 items-center gap-1 rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden data-[state=open]:text-foreground",
            trigger ? "min-h-6 text-[13px] text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground" : "size-6 justify-center",
            className,
          )}>
          {trigger ?? <Info aria-hidden className="size-3.5" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} collisionPadding={16} aria-label={label}
        className="flex max-h-[min(520px,var(--radix-popover-content-available-height))] w-[min(360px,calc(100vw-32px))] flex-col gap-2 overflow-y-auto p-4 text-[13px] leading-5 text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground">
        {children}
      </PopoverContent>
    </Popover>
  );
}
