// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The page around every view: the header with the views, the date range
// for every chart (last 7, 30 or 90 complete UTC days, or custom), the
// comparison with the period before, appearance and sign-out.
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarRange, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { useState, type FormEvent } from "react";
import { EmptyState } from "@/components/block";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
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
        <Button variant={range.range === "custom" ? "secondary" : "ghost"} size="sm" className={cn("h-8", range.range === "custom" && "bg-background shadow-xs")} aria-pressed={range.range === "custom"}>
          <CalendarRange aria-hidden /> {range.range === "custom" ? formatWindow({ from: range.from!, to: range.to! }) : "Custom"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">Complete UTC days, at most a year.</p>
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

function RangeBar({ range, compare, path }: { range: Range; compare: boolean; path: string }) {
  const go = (next: Range, nextCompare = compare) => navigate(`${path}${rangeQuery(next, nextCompare)}`, { replace: true });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5">
        <ToggleGroup type="single" value={range.range === "custom" ? "" : range.range} onValueChange={(value) => value && go({ range: value as Range["range"] })} aria-label="Date range" className="gap-0.5">
          {(["7d", "30d", "90d"] as const).map((preset) => (
            <ToggleGroupItem key={preset} value={preset} className="h-8 rounded-md px-2.5 text-sm data-[state=on]:bg-background data-[state=on]:shadow-xs" aria-label={`Last ${preset.replace("d", "")} days`}>
              {preset.replace("d", "")} days
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <CustomRange range={range} apply={(next) => go(next)} />
      </div>
      <label className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm">
        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={compare} onChange={(event) => go(range, event.target.checked)} />
        Compare to previous period
      </label>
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

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading the dashboard">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5 [&>*:last-child]:col-span-2 md:[&>*:last-child]:col-span-1">{[0, 1, 2, 3, 4].map((key) => <Skeleton key={key} className="h-[178px] rounded-xl" />)}</div>
      <Skeleton className="h-72 rounded-xl" />
      <Skeleton className="h-96 rounded-xl" />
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
  const dashboard = useQuery({ queryKey: ["dashboard", range], queryFn: () => api.dashboard(range), enabled: Boolean(known) && !links });
  const title = links ? "Links" : metric ? metrics.find((item) => item.id === metric)?.title : "Dashboard";
  if (typeof document !== "undefined") document.title = `${title ?? "Not found"} · clemii Insights`;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2">Skip to the numbers</a>
      <Header path={path} query={query} login={me.data?.login} />
      <main id="main" className="mx-auto flex max-w-[1400px] flex-col gap-5 px-4 py-5 sm:px-6 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {metric ? (
            <AppLink href={`/${query}`} className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
              <ArrowLeft aria-hidden className="size-4" /> Dashboard
            </AppLink>
          ) : <h1 className="text-2xl font-semibold tracking-tight">{links ? "Links" : "Dashboard"}</h1>}
          <RangeBar range={range} compare={compare} path={path} />
        </div>
        {dashboard.data && (path === "/" || metric) && (
          <p className="-mt-2 text-sm text-muted-foreground">
            {formatWindow(dashboard.data.range)} (UTC), against {formatWindow(dashboard.data.range.previous)}. Each block names its own days.
          </p>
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
