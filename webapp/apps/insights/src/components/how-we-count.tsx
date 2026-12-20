// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The page's one line about time, under its title: the period, the one time
// zone every number is reported in, the period it is compared with and how
// far each source has counted. Beside it, "How we count": what each number
// counts, its days and the rules for every number, in a dialog over the page
// (never a section that opens inside it, so nothing on the page moves).
import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { Dashboard } from "@/lib/api";
import { formatDay, formatWindow, freshness } from "@/lib/format";
import { counterDaysText, metrics, type MetricId } from "@/lib/metrics";

function Definition({ id }: { id: MetricId }) {
  const metric = metrics.find((item) => item.id === id)!;
  return (
    <div data-definition={id}>
      <dt className="font-medium text-foreground">{metric.title}</dt>
      <dd className="mt-0.5">{metric.counts} {metric.limits} {metric.more}</dd>
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-2">
    <h3 className="text-sm font-semibold text-foreground">{title}</h3>
    {children}
  </section>
);

export function HowWeCount({ dashboard }: { dashboard: Dashboard }) {
  const { website, counter } = dashboard;
  // The counter's days are named only when it answered: before that it has none.
  const counterDays = counter.status === "ok" || counter.pacificSince ? counterDaysText(counter) : null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="inline-flex items-center gap-1 rounded-md text-[13px] font-medium text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
          <Info aria-hidden className="size-3.5" />How we count
        </button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[84vh] max-w-[min(720px,calc(100vw-32px))] flex-col gap-4 rounded-lg p-0">
        <DialogHeader className="border-b px-5 pt-5 pb-4 text-left">
          <DialogTitle className="text-base leading-6">How we count</DialogTitle>
          <DialogDescription className="text-[13px]">Source and definitions for every number on this page.</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-5 text-[13px] leading-5 text-muted-foreground" data-how-we-count>
          <Section title="Days">
            <p>Every number is reported on US Pacific days (America/Los_Angeles), complete days only: the last one is yesterday in Los Angeles.</p>
            {counterDays && <p data-counter-days>{counterDays} The app&apos;s tiles and blocks name such days in their info.</p>}
            {website.lagDays > 0 && website.window && <p>The website&apos;s numbers end {website.lagDays} {website.lagDays === 1 ? "day" : "days"} early, on {formatDay(website.window.to)}: its last days are not imported yet. The period before moves back alike.</p>}
            {counter.lagDays > 0 && counter.window && <p>The app&apos;s numbers end {counter.lagDays} {counter.lagDays === 1 ? "day" : "days"} early, on {formatDay(counter.window.to)}: its last days are not counted yet.</p>}
          </Section>
          <Section title="The app">
            <p>From the update server (updates.clemii.com): Macs running clemii and the files they download.</p>
            <dl className="flex flex-col gap-2.5">
              <Definition id="installs" />
              <Definition id="updates" />
              <Definition id="filesDelivered" />
            </dl>
          </Section>
          <Section title="The website">
            <p>From clemii.com (Umami, imported by the CMS).</p>
            <dl className="flex flex-col gap-2.5">
              <Definition id="pageviews" />
              <Definition id="downloadClicks" />
              <Definition id="uniqueDownloads" />
            </dl>
          </Section>
          <Section title="Rules for every number">
            <ul className="flex list-disc flex-col gap-1.5 pl-4" data-rules>
              <li>The app&apos;s numbers and the website&apos;s are separate counts, never linked: a download click is not an install, and installs cannot be split by source (an update check carries none).</li>
              <li>Numbers first, then the change against the period before, only when both periods were counted on as many days; otherwise a number reads &quot;Not compared&quot; and its info says why.</li>
              <li>A percentage only from a base of 20.</li>
              <li>Any count from 1 to 4 shows as &lt;5. Beside it, more counts of a row show as hidden, smallest first, so a small count cannot be worked out from a total.</li>
              <li>A day a source did not count is unknown, never 0: a gap in a chart. A number counted on fewer days than the period says which days.</li>
              <li>The summary&apos;s sentences are numbers from the tiles and blocks, with their limits.</li>
            </ul>
          </Section>
        </div>
        <div className="flex justify-end border-t px-5 py-3">
          <DialogClose asChild><Button variant="outline" size="sm">Close</Button></DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The line under the page's title. */
export function PeriodLine({ dashboard, compare }: { dashboard: Dashboard; compare: boolean }) {
  const { range, website, counter } = dashboard;
  const data = freshness(website.window?.to, counter.window?.to);
  return (
    <div className="-mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
      <p data-period>
        <span className="text-foreground">{formatWindow(range)}</span> · US Pacific days{compare && <> · vs {formatWindow(range.previous)}</>}{data && <> · {data}</>}
      </p>
      <HowWeCount dashboard={dashboard} />
    </div>
  );
}
