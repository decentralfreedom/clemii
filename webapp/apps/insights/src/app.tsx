// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The page around every view: the header with the views, the date range
// for every chart (last 7, 30 or 90 complete US Pacific days, or custom), the
// comparison with the period before, appearance and sign-out.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarRange, Link2, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/block";
import { PeriodLine } from "@/components/how-we-count";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, ApiError, type Range } from "@/lib/api";
import { formatWindow } from "@/lib/format";
import { metrics, type MetricId } from "@/lib/metrics";
import { AppLink, compareFrom, navigate, rangeFrom, rangeQuery, useLocation } from "@/lib/router";
import { useThemeMode, type ThemeMode } from "@/lib/theme-mode";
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

const themeIcons: Record<ThemeMode, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };
const nextTheme: Record<ThemeMode, ThemeMode> = { system: "light", light: "dark", dark: "system" };

function Header({ path, query, login }: { path: string; query: string; login?: string }) {
  const [theme, setTheme] = useThemeMode();
  const ThemeIcon = themeIcons[theme];
  const signOut = async () => {
    await api.signOut().catch(() => undefined);
    window.location.assign("/");
  };
  const tab = (href: string, label: string, active: boolean) => (
    <AppLink href={`${href}${query}`} aria-current={active ? "page" : undefined}
      className={cn("rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden", active && "bg-muted text-foreground")}>
      {label}
    </AppLink>
  );
  return (
    <header className="sticky top-0 z-20 border-b bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-3 px-4 sm:px-6">
        <AppLink href={`/${query}`} className="flex items-center gap-2 rounded-md font-semibold tracking-tight focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
          <svg aria-hidden viewBox="0 0 32 32" className="size-6"><rect width="32" height="32" rx="7" className="fill-foreground" /><g fill="#30cf43"><rect x="7" y="17" width="4.5" height="9" rx="1.2" /><rect x="13.75" y="12" width="4.5" height="14" rx="1.2" /><rect x="20.5" y="7" width="4.5" height="19" rx="1.2" /></g></svg>
          <span>Insights</span>
        </AppLink>
        <nav aria-label="Views" className="flex items-center gap-1">
          {tab("/", "Dashboard", path === "/" || path.startsWith("/metrics/"))}
          {tab("/links", "Links", path === "/links")}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          {login && <span className="hidden text-sm text-muted-foreground sm:inline">@{login}</span>}
          <Button variant="ghost" size="icon-sm" onClick={() => setTheme(nextTheme[theme])} aria-label={`Appearance: ${theme}. Change it.`} title={`Appearance: ${theme}`}><ThemeIcon /></Button>
          <Button variant="ghost" size="icon-sm" onClick={signOut} aria-label="Sign out" title="Sign out"><LogOut /></Button>
        </div>
      </div>
    </header>
  );
}

/** The dashboard's shape while it loads: the same blocks, so nothing jumps when the numbers arrive. */
function DashboardSkeleton() {
  const bar = "shimmer rounded";
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading the dashboard">
      <span className="sr-only" role="status">Loading the dashboard…</span>
      <div className="rounded-xl border bg-card px-4 py-4 sm:px-5">
        <div className={cn(bar, "h-3 w-16")} />
        <div className={cn(bar, "mt-3 h-6 w-3/4")} />
        <div className="mt-4 grid gap-2 lg:grid-cols-2">{[0, 1, 2, 3].map((key) => <div key={key} className={cn(bar, "h-4", key % 2 ? "w-4/6" : "w-5/6")} />)}</div>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {[[2, 1, 1], [1, 1]].map((group, index) => (
          <div key={index}>
            <div className={cn(bar, "mb-2.5 h-4 w-24")} />
            <div className={cn("grid gap-3", index ? "grid-cols-2" : "grid-cols-2 lg:grid-cols-4")}>
              {group.map((span, key) => (
                <div key={key} className={cn("flex h-[176px] flex-col rounded-xl border bg-card px-4 pt-4 pb-3", span === 2 && "col-span-2")}>
                  <div className={cn(bar, "h-3 w-20")} />
                  <div className={cn(bar, "mt-3 h-8 w-24")} />
                  <div className={cn(bar, "mt-2 h-4 w-28")} />
                  <div className={cn(bar, "mt-auto h-10 w-full opacity-60")} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="h-80 rounded-xl border bg-card p-5"><div className={cn(bar, "h-4 w-40")} /><div className="mt-6 flex flex-col gap-5">{[100, 8, 7, 0].map((width, key) => <div key={key} className={cn(bar, "h-6")} style={{ width: `${Math.max(width, 4)}%` }} />)}</div></div>
      <div className="h-96 rounded-xl border bg-card p-5"><div className={cn(bar, "h-4 w-48")} /><div className={cn(bar, "mt-6 h-64 w-full opacity-60")} /></div>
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
    <div className="min-h-dvh bg-background text-foreground">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2">Skip to the numbers</a>
      <Header path={path} query={query} login={me.data?.login} />
      <main id="main" className={cn("mx-auto flex max-w-[1400px] flex-col gap-4 px-4 py-5 transition-opacity sm:px-6 sm:py-6", dashboard.isPlaceholderData && "opacity-60")} aria-busy={dashboard.isFetching || undefined}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {metric ? (
            <AppLink href={`/${query}`} className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
              <ArrowLeft aria-hidden className="size-4" /> Dashboard
            </AppLink>
          ) : <h1 className="text-[22px] leading-8 font-semibold tracking-tight">{links ? "Links" : "Dashboard"}</h1>}
          <RangeBar range={range} compare={compare} path={path} />
        </div>
        {dashboard.data && (path === "/" || metric) && (
          <PeriodLine dashboard={dashboard.data} compare={compare} />
        )}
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
