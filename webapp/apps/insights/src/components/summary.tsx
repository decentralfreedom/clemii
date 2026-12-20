// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The period in a few short sentences, for a reader with ten seconds: how
// many Macs run clemii, then the download clicks and their change, then the
// top source and the latest annotation's before and after when there are
// any. Every sentence is a number the server computed (server/kpis.ts) under
// the dashboard's rules; nothing is estimated, and installs and clicks are
// separate sentences, never chained.
import { Flag, Megaphone, MousePointerClick } from "lucide-react";
import type { ReactNode } from "react";
import type { Dashboard } from "@/lib/api";
import { countDays, describeChange, formatDay, formatPercent, formatShown, formatWindow } from "@/lib/format";
import { basisOn, latestCountedDay } from "@/lib/metrics";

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

const clampedOf = (kpi: Dashboard["kpis"]["installs"]) => Boolean(kpi.window && kpi.period && (kpi.window.from !== kpi.period.from || kpi.window.to !== kpi.period.to));

export function Summary({ dashboard }: { dashboard: Dashboard }) {
  const { kpis, sources, counter } = dashboard;
  const clicks = kpis.downloadClicks;
  const installs = kpis.installs;
  const latestInstalls = latestCountedDay(installs);
  // The days the clicks were counted on, which is the period unless counting started inside it.
  const days = periodWord(clicks.window ? countDays(clicks.window) : 0);
  const clicksChange = describeChange(clicks.change);
  const installsChange = describeChange(installs.change);

  // The latest annotation in the period with a before and after.
  const latest = [...dashboard.impacts].map((impact) => ({ impact, annotation: dashboard.annotations.find((item) => item.id === impact.annotationId) }))
    .filter((entry) => entry.annotation && entry.impact.downloadClicks)
    .sort((a, b) => b.annotation!.date.localeCompare(a.annotation!.date))[0];

  return (
    <section aria-labelledby="summary-title" data-block="summary" className="rounded-xl border bg-card px-4 py-4 sm:px-5">
      <h2 id="summary-title" className="text-[13px] font-medium text-muted-foreground">In short</h2>
      <div data-fact="installs">
        {installs.value === null ? (
          <p className="mt-1 text-base leading-7 font-medium text-pretty">{counter.message ?? installs.missing}</p>
        ) : (
          <>
            <p className="mt-1 text-lg leading-7 font-semibold tracking-tight text-pretty sm:text-xl">
              {latestInstalls
                ? <><span className="tabular">{formatShown(latestInstalls.value)}</span> Macs checked for updates on {formatDay(latestInstalls.date)}{basisOn(counter, latestInstalls.date) === "UTC" ? " (a UTC day)" : ""}.</>
                : <><span className="tabular">{formatShown(installs.value)}</span> Macs a day checked for updates on average.</>}
            </p>
            {latestInstalls && (
              <p className="text-sm leading-6 text-muted-foreground" data-fact="installs-average">
                Avg. per day: <Strong>{formatShown(installs.value)}</Strong>{clampedOf(installs) ? <> over {formatWindow(installs.window)}</> : null}{installsChange && <>, {installsChange}</>}.
              </p>
            )}
          </>
        )}
      </div>
      {(clicks.value !== null || sources.top || latest) && <ul className="mt-3 flex flex-col gap-1.5 border-t pt-3">
        {clicks.value !== null && (
          <Fact id="clicks" icon={<MousePointerClick />}>
            Download clicks: <Strong>{formatShown(clicks.value)}</Strong>
            {clicksChange
              ? clicksChange === "the same" ? <>, the same as the previous {days}.</> : <>, {clicksChange} on the previous {days}.</>
              : clampedOf(clicks) ? <> in the {days} counted, {formatWindow(clicks.window)}.</> : "."}
          </Fact>
        )}
        {sources.top && (
          <Fact id="sources" icon={<Megaphone />}>
            Top source: <Strong>{sources.top.label}</Strong>, {formatShown(sources.top.value)} clicks{sources.top.share !== null && <> ({formatPercent(sources.top.share)})</>}.
          </Fact>
        )}
        {latest && (
          <Fact id="annotation" icon={<Flag />}>
            <Strong>{latest.annotation!.title}</Strong> ({formatDay(latest.annotation!.date)}): {formatShown(latest.impact.downloadClicks!.after.value)} download clicks in the {periodWord(latest.impact.downloadClicks!.days)} from it, against {formatShown(latest.impact.downloadClicks!.before.value)} in the {periodWord(latest.impact.downloadClicks!.days)} before.
          </Fact>
        )}
      </ul>}
    </section>
  );
}
