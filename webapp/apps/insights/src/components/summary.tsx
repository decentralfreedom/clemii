// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The period in a few sentences, for a reader with ten seconds: are we
// growing, where downloads came from, how installs moved, and the latest
// annotation's before and after. Every sentence is a number the server
// computed (server/kpis.ts) under the dashboard's rules; nothing is
// estimated, and what cannot be said (installs by source) is said plainly.
import { Flag, Laptop, Megaphone, TrendingUp } from "lucide-react";
import type { ReactNode } from "react";
import type { Dashboard } from "@/lib/api";
import { countDays, describeChange, formatCounted, formatDay, formatPercent, formatShown, formatWindow } from "@/lib/format";
import { daysText, latestCountedDay } from "@/lib/metrics";

const periodWord = (days: number) => (days === 1 ? "day" : `${days} days`);

function Fact({ icon, children, id }: { icon: ReactNode; children: ReactNode; id: string }) {
  return (
    <li className="flex gap-2.5 text-sm leading-[22px]" data-fact={id}>
      <span aria-hidden className="mt-[3px] flex size-[18px] shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 text-muted-foreground">{children}</span>
    </li>
  );
}

const Strong = ({ children }: { children: ReactNode }) => <span className="tabular font-medium text-foreground">{children}</span>;

export function Summary({ dashboard }: { dashboard: Dashboard }) {
  const { kpis, sources, website, counter } = dashboard;
  const clicks = kpis.downloadClicks;
  const views = kpis.pageviews;
  const installs = kpis.installs;
  const latestInstalls = latestCountedDay(installs);
  const updates = kpis.updates;
  // The days the clicks were counted on, which is the period unless counting started inside it.
  const days = periodWord(clicks.window ? countDays(clicks.window) : 0);
  const clamped = Boolean(clicks.window && clicks.period && (clicks.window.from !== clicks.period.from || clicks.window.to !== clicks.period.to));
  const clicksChange = describeChange(clicks.change);
  const viewsChange = describeChange(views.change);
  const installsChange = describeChange(installs.change);
  const direction = clicks.change ? (clicks.change.delta > 0 ? "up" : clicks.change.delta < 0 ? "down" : "same") : null;

  // The latest annotation in the period with a before and after.
  const latest = [...dashboard.impacts].map((impact) => ({ impact, annotation: dashboard.annotations.find((item) => item.id === impact.annotationId) }))
    .filter((entry) => entry.annotation && entry.impact.downloadClicks)
    .sort((a, b) => b.annotation!.date.localeCompare(a.annotation!.date))[0];

  return (
    <section aria-labelledby="summary-title" data-block="summary" className="rounded-xl border bg-card px-4 py-4 sm:px-5">
      <h2 id="summary-title" className="text-[13px] font-medium text-muted-foreground">In short</h2>
      <p className="mt-1 text-lg leading-7 font-semibold tracking-tight text-pretty sm:text-xl" data-fact="headline">
        {clicks.value === null
          ? <>No download clicks to report for these days yet.</>
          : clicksChange && direction !== "same"
            ? <>Download clicks are {clicksChange} against the previous {days}: {formatShown(clicks.value)} against {formatShown(clicks.previous)}.</>
            : clicksChange
              ? <>Download clicks held level against the previous {days}: {formatShown(clicks.value)}.</>
              : clamped
                ? <>{formatShown(clicks.value)} download clicks in the {days} counted, {formatWindow(clicks.window)}.</>
                : <>{formatShown(clicks.value)} download clicks in these {days}.</>}
        {clicks.value !== null && !clicksChange && (
          <span className="mt-0.5 block text-sm leading-6 font-normal tracking-normal text-muted-foreground" data-fact="no-comparison">
            {clicks.noComparison ?? "No change shown: a period under 5 is not compared."}
          </span>
        )}
      </p>
      <ul className="mt-3 grid gap-x-8 gap-y-1.5 lg:grid-cols-2">
        {website.status === "ok" && (
          <Fact id="sources" icon={<Megaphone />}>
            {!sources.recorded
              ? <>No source is named yet: sources are recorded from {formatDay(sources.recordedSince, true)}, and earlier clicks count as Articles or Source unknown.</>
              : sources.top
                ? <>Of the clicks with a known source, most came from <Strong>{sources.top.label}</Strong>: {formatShown(sources.top.value)}{sources.top.share !== null && <> ({formatPercent(sources.top.share)} of all)</>}.</>
                : <>No single source brought 5 or more download clicks in these days.</>}
            {sources.recorded && sources.unknown && <> <Strong>{formatShown(sources.unknown.value)}</Strong>{sources.unknown.share !== null && <> ({formatPercent(sources.unknown.share)})</>} have no recorded source.</>}
            {sources.comparable && sources.rise && <> The biggest rise: <Strong>{sources.rise.label}</Strong>, {describeChange(sources.rise.change)}.</>}
          </Fact>
        )}
        {views.value !== null && (
          <Fact id="pageviews" icon={<TrendingUp />}>
            Page views: <Strong>{formatShown(views.value)}</Strong>{viewsChange && <>, {viewsChange}</>}.
            {website.window && <> Website numbers are {formatCounted(website.window, website.period, "US Pacific days")}.</>}
          </Fact>
        )}
        <Fact id="installs" icon={<Laptop />}>
          {installs.value !== null
            ? <>
                Active installs: <Strong>{formatShown(installs.value)}</Strong> a day on average{installsChange && <>, {installsChange}</>}{latestInstalls && <>, <Strong>{formatShown(latestInstalls.value)}</Strong> on {formatDay(latestInstalls.date)}</>} ({formatCounted(installs.window, installs.period, daysText(counter, installs.window))}).
                {updates.value !== null ? <> <Strong>{formatShown(updates.value)}</Strong> update downloads started. </> : " "}
              </>
            : <>{counter.message ?? installs.missing} </>}
          Installs cannot be split by source: an update check carries none.
        </Fact>
        {latest && (
          <Fact id="annotation" icon={<Flag />}>
            <Strong>{latest.annotation!.title}</Strong> ({formatDay(latest.annotation!.date)}): {formatShown(latest.impact.downloadClicks!.after.value)} download clicks in the {periodWord(latest.impact.downloadClicks!.days)} from it, against {formatShown(latest.impact.downloadClicks!.before.value)} in the {periodWord(latest.impact.downloadClicks!.days)} before{latest.impact.downloadClicks!.change && <>, {describeChange(latest.impact.downloadClicks!.change)}</>} (US Pacific days).
          </Fact>
        )}
      </ul>
      <p className="mt-3 border-t pt-2.5 text-xs text-muted-foreground"><span className="font-medium text-foreground">Limits.</span> Each sentence is a number from the blocks below, with their days and limits; clicks are never installs.</p>
    </section>
  );
}
