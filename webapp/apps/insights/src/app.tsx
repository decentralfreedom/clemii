// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The page around every view: the sidebar (components/shell.tsx), the date range
// for every chart (last 7, 30 or 90 complete US Pacific days, or custom), the
// comparison with the period before, appearance and sign-out.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarRange, Link2 } from "lucide-react";
import { toast } from "sonner";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/block";
import { PeriodLine } from "@/components/how-we-count";
import { AccountMenu, Sidebar, TopBar } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, ApiError, type Range } from "@/lib/api";
import { formatWindow } from "@/lib/format";
import { metrics, type MetricId } from "@/lib/metrics";
import { AppLink, compareFrom, navigate, rangeFrom, rangeQuery, useLocation } from "@/lib/router";
import { cn } from "@/lib/utils";
import { DashboardPage } from "@/pages/dashboard";
import { LinksPage } from "@/pages/links";
import { MetricPage } from "@/pages/metric";

const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

function CustomRange({ range, apply }: { range: Range; apply: (range: Range) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(range.from ?? "");
  const [to, setTo] = useState(range.to ?? yesterday());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (from && to && from <= to) { apply({ range: "custom", from, to }); setOpen(false); }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-pressed={range.range === "custom"}
          className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-text-secondary transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden [&_svg]:size-3.5",
            range.range === "custom" && "bg-background text-foreground shadow-xs dark:ring-1 dark:ring-border-strong")}>
          <CalendarRange aria-hidden /> {range.range === "custom" ? formatWindow({ from: range.from!, to: range.to! }) : "Custom"}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">Complete US Pacific days, at most a year.</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1"><Label htmlFor="range-from">From</Label><Input id="range-from" type="date" required value={from} max={to || yesterday()} onChange={(event) => setFrom(event.target.value)} /></div>
            <div className="flex flex-col gap-1"><Label htmlFor="range-to">To</Label><Input id="range-to" type="date" required value={to} min={from} max={yesterday()} onChange={(event) => setTo(event.target.value)} /></div>
          </div>
          <Button type="submit" disabled={!from || !to || from > to}>Show these days</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** The controls for every block: the range (presets, then custom), the comparison, and a link to this view. */
function RangeBar({ range, compare, path }: { range: Range; compare: boolean; path: string }) {
  const go = (next: Range, nextCompare = compare) => navigate(`${path}${rangeQuery(next, nextCompare)}${window.location.hash}`, { replace: true });
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link to this view copied.");
    } catch {
      toast.error("The link could not be copied; use the address bar.");
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup type="single" value={range.range === "custom" ? "" : range.range} onValueChange={(value) => value && go({ range: value as Range["range"] })} aria-label="Date range"
        className="gap-0.5 rounded-lg border-0 bg-muted p-0.5 dark:border-0 dark:bg-muted/70">
        {(["7d", "30d", "90d"] as const).map((preset) => (
          <ToggleGroupItem key={preset} value={preset} className="h-7 rounded-md px-2.5 text-[13px] data-[state=on]:shadow-xs dark:data-[state=on]:bg-background dark:data-[state=on]:ring-1 dark:data-[state=on]:ring-border-strong" aria-label={`Last ${preset.replace("d", "")} days`}>
            {preset.replace("d", "")} days
          </ToggleGroupItem>
        ))}
        <CustomRange range={range} apply={(next) => go(next)} />
      </ToggleGroup>
      <label className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-1.5 text-[13px] font-medium text-text-secondary select-none hover:text-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus-ring/25">
        <input type="checkbox" role="switch" checked={compare} onChange={(event) => go(range, event.target.checked)}
          className="relative h-[18px] w-8 shrink-0 cursor-pointer appearance-none rounded-full bg-border-strong transition-colors outline-none before:absolute before:top-0.5 before:left-0.5 before:size-3.5 before:rounded-full before:bg-background before:shadow-xs before:transition-transform checked:bg-foreground checked:before:translate-x-3.5" />
        Compare to previous period
      </label>
      <Button variant="ghost" size="icon-sm" onClick={copyLink} aria-label="Copy a link to this view" title="Copy a link to this view"><Link2 /></Button>
    </div>
  );
}

/** The dashboard's shape while it loads: the same blocks, so nothing jumps when the numbers arrive. */
function DashboardSkeleton() {
  const bar = "shimmer rounded";
  const panel = "rounded-xl bg-panel shadow-xs ring-1 ring-panel-ring";
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading the dashboard">
      <span className="sr-only" role="status">Loading the dashboard…</span>
      <div className={cn(panel, "p-2")}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          {[0, 1, 2, 3, 4].map((key) => (
            <div key={key} className="flex flex-col gap-2.5 px-3 py-3"><div className={cn(bar, "h-3 w-24")} /><div className={cn(bar, "h-8 w-20")} /></div>
          ))}
        </div>
        <div className={cn(bar, "m-3 h-72 opacity-60")} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {[0, 1].map((key) => (
          <div key={key} className={cn(panel, "p-5")}>
            <div className={cn(bar, "h-4 w-32")} />
            <div className="mt-5 flex flex-col gap-2.5">{[90, 60, 40, 25, 10].map((width) => <div key={width} className={cn(bar, "h-8")} style={{ width: `${width}%` }} />)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function App() {
  const { path, search } = useLocation();
  const range = rangeFrom(search);
  const compare = compareFrom(search);
  const query = rangeQuery(range, compare);
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Infinity });
  const links = path === "/links";
  const metric = /^\/metrics\/([A-Za-z]+)$/.exec(path)?.[1] as MetricId | undefined;
  const known = path === "/" || links || (metric && metrics.some((item) => item.id === metric));
  // A new range keeps the numbers in view, dimmed, until its own arrive: no skeleton flash, no layout jump.
  const dashboard = useQuery({ queryKey: ["dashboard", range], queryFn: () => api.dashboard(range), enabled: Boolean(known) && !links, placeholderData: keepPreviousData });
  // A link to a block (#sources) opens at it: the browser's own jump comes before the numbers, so jump once they are drawn.
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || !dashboard.data || !window.location.hash) return;
    jumped.current = true;
    requestAnimationFrame(() => document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView());
  }, [dashboard.data]);
  const title = links ? "Links" : metric ? metrics.find((item) => item.id === metric)?.title : "Dashboard";
  if (typeof document !== "undefined") document.title = `${title ?? "Not found"} · clemii Insights`;

  return (
    <div className="min-h-dvh bg-page text-foreground lg:pl-[232px]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2">Skip to the numbers</a>
      <Sidebar path={path} query={query} />
      <TopBar path={path} query={query} login={me.data?.login} />
      <main id="main" className={cn("mx-auto flex max-w-[1280px] flex-col gap-6 px-4 pt-5 pb-12 transition-opacity sm:px-8 sm:pt-7", dashboard.isPlaceholderData && "opacity-60")} aria-busy={dashboard.isFetching || undefined}>
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            {metric ? (
              <AppLink href={`/${query}`} className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
                <ArrowLeft aria-hidden className="size-4" /> Dashboard
              </AppLink>
            ) : <h1 className="text-2xl leading-8 font-semibold tracking-tight">{links ? "Links" : "Dashboard"}</h1>}
            <div className="flex flex-wrap items-center gap-2">
              <RangeBar range={range} compare={compare} path={path} />
              <AccountMenu login={me.data?.login} className="hidden lg:flex" />
            </div>
          </div>
          {dashboard.data && (path === "/" || metric) && <PeriodLine dashboard={dashboard.data} compare={compare} />}
        </div>
        {!known ? <EmptyState message="There is no such page. Use Dashboard or Links above." />
          : links ? <LinksPage range={range} />
            : dashboard.isPending ? <DashboardSkeleton />
              : dashboard.isError ? <EmptyState message={dashboard.error instanceof ApiError ? dashboard.error.message : "The dashboard could not be read. Try again in a moment."} />
                : metric ? <MetricPage id={metric} dashboard={dashboard.data} compare={compare} />
                  : <DashboardPage dashboard={dashboard.data} compare={compare} href={(to) => `${to}${query}`} />}
      </main>
    </div>
  );
}
