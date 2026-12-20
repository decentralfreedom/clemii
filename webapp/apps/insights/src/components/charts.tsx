// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The dashboard's charts, drawn with Recharts (already pinned for the CMS
// admin's analytics): trends as lines, areas or stacked bars over days, with
// the previous period as a dashed line, annotations as small markers on the
// time axis (named in the tooltip), a legend whose entries show and hide
// their series, and one tooltip per day that lists every series, value first. Every chart has its numbers as a
// table under "Show the data" (a dialog, and a CSV file of that table), and
// its annotations as text, so nothing is only a picture.
import { useId, useState, useSyncExternalStore } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Table2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Annotation, Shown } from "@/lib/api";
import { csvName, downloadCsv, toCsv } from "@/lib/csv";
import { formatCompact, formatDay, formatNumber, formatShare } from "@/lib/format";
import { cn } from "@/lib/utils";

export type SeriesDef = {
  key: string;
  label: string;
  color: string;
  kind: "line" | "area" | "bar";
  stack?: string;
  /** The previous period's values of this series, under "previous:<key>" in the rows. */
  dashed?: boolean;
};

export type ChartRow = { date: string; previousDate?: string } & Record<string, Shown | string | undefined>;

type Props = {
  label: string;
  rows: ChartRow[];
  series: SeriesDef[];
  annotations?: Annotation[];
  /** Overlay each series' previous period as a dashed line (keys "previous:<key>"). */
  compare?: boolean;
  height?: number;
  percent?: boolean;
  /** The hours each day runs on ("US Pacific", "UTC"), for the whole chart or per day when it crosses the update counter's switch. */
  dayBasis: string | ((date: string) => string);
  /** A total row in the tooltip for stacked bars that add up to the day's number. */
  totalLabel?: string;
  /** The data table's own columns and rows, when they differ from the series. */
  table?: { columns: string[]; rows: Array<{ label: string; cells: string[] }> };
};

const formatValue = (value: Shown | string | undefined, percent?: boolean) =>
  value === null || value === undefined ? "no data" : typeof value === "string" ? value : percent ? formatShare(value) : formatNumber(value);

/**
 * The chart's own copy of the rows: "<5" and "hidden" are gaps in a line and no bar; the tooltip reads them from `shown`.
 * For a single series they are drawn apart instead, so a day that was counted never looks empty: "<5" as a soft
 * band up to 5 (the most it can be), "hidden" as a hatched column the height of the chart (its count is not shown).
 */
const plotRows = (rows: ChartRow[], masked: SeriesDef | null, top: number) => rows.map((row) => ({
  ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, key === "date" || key === "previousDate" || typeof value !== "string" ? value : null])),
  ...(masked ? { [underKey]: row[masked.key] === "<5" ? 5 : null, [hiddenKey]: row[masked.key] === "hidden" ? top : null } : {}),
  shown: row,
}));
const underKey = "__under5";
const hiddenKey = "__hidden";

/** An annotation on the time axis: a small marker above its day; the tooltip names it, so labels never collide. */
function AnnotationMarker({ x, y }: { x: number; y: number }) {
  return <circle cx={x} cy={y - 6} r={3.5} fill="var(--foreground)" fillOpacity={0.55} stroke="var(--panel)" strokeWidth={1.5} />;
}

/** A series' key: a short stroke for a line, a rounded square for bars and areas, hatching for the hidden part. */
function SeriesKey({ item, muted }: { item: SeriesDef; muted?: boolean }) {
  if (item.kind === "line") return <span aria-hidden className={cn("h-0.5 w-3 rounded-full", muted && "opacity-30")} style={{ background: item.color }} />;
  return (
    <span aria-hidden className={cn("size-2.5 rounded-[3px]", muted && "opacity-30")}
      style={item.key === "hidden" ? { background: "repeating-linear-gradient(45deg, var(--series-other) 0 1.5px, var(--series-hidden) 1.5px 4px)" } : { background: item.color }} />
  );
}

/** The legend: one button per series, pressed while it is shown. */
function Legend({ series, hidden, toggle, compare, under, masked }: { series: SeriesDef[]; hidden: Set<string>; toggle: (key: string) => void; compare?: boolean; under?: string | null; masked?: boolean }) {
  if (series.length < 2 && !compare && !under && !masked) return null;
  return (
    <div className="-ml-2 flex flex-wrap items-center gap-x-0.5 gap-y-0.5" role="group" aria-label="Series">
      {series.map((item) => {
        const shown = !hidden.has(item.key);
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={shown}
            onClick={() => toggle(item.key)}
            disabled={series.length === 1}
            title={series.length > 1 ? (shown ? `Hide ${item.label}` : `Show ${item.label}`) : undefined}
            className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden disabled:cursor-default disabled:hover:bg-transparent", !shown && "text-muted-foreground line-through decoration-muted-foreground/60")}
          >
            <SeriesKey item={item} muted={!shown} />
            {item.label}
          </button>
        );
      })}
      {under && (
        <span className="inline-flex h-7 items-center gap-1.5 px-2 text-[13px] text-muted-foreground" data-legend="under">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: under, opacity: 0.35 }} />Under 5
        </span>
      )}
      {masked && (
        <span className="inline-flex h-7 items-center gap-1.5 px-2 text-[13px] text-muted-foreground" data-legend="hidden">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: "repeating-linear-gradient(45deg, var(--series-other) 0 1.5px, var(--series-hidden) 1.5px 4px)" }} />Hidden
        </span>
      )}
      {compare && (
        <span className="inline-flex h-7 items-center gap-1.5 px-2 text-[13px] text-muted-foreground">
          <svg aria-hidden width="14" height="4"><line x1="0" y1="2" x2="14" y2="2" stroke="var(--series-previous)" strokeWidth="2" strokeDasharray="3 2" /></svg>
          Previous period
        </span>
      )}
    </div>
  );
}

type TooltipItem = { dataKey: string; value: number | null; color: string; name: string; payload: ChartRow & { shown: ChartRow } };

function ChartTooltip({ active, payload, label, percent, dayBasis, series, all, totalLabel, annotations = [] }: {
  active?: boolean; payload?: TooltipItem[]; label?: string; percent?: boolean; dayBasis: (date: string) => string; series: SeriesDef[]; all: SeriesDef[]; totalLabel?: string; annotations?: Annotation[];
}) {
  if (!active || !payload?.length || !label) return null;
  const row = payload[0]!.payload;
  const shown = row.shown;
  // Every shown series of the day, the largest first; read from the shown row, so "<5" and "hidden" read as such
  // (Recharts leaves them out of its payload, as they draw nothing). Zeros are left out of a stack's list; its total says them.
  const current = series.map((item) => ({ item, value: shown[item.key] }))
    .filter(({ item, value }) => !(totalLabel && value === 0) && !(item.key === "hidden" && !value))
    .sort((a, b) => (typeof b.value === "number" ? b.value : -1) - (typeof a.value === "number" ? a.value : -1));
  const previous = series.filter((item) => item.dashed && payload.some((entry) => entry.dataKey === `previous:${item.key}`));
  // The day's total over every series, shown or not: the numbers plus the hidden part, which covers each "<5" and "hidden".
  const cells = all.map((item) => shown[item.key]);
  const covered = !cells.some((value) => typeof value === "string") || typeof shown.hidden === "number";
  const total = totalLabel && covered && cells.some((value) => typeof value === "number")
    ? cells.reduce<number>((sum, value) => sum + (typeof value === "number" ? value : 0), 0) : null;
  return (
    <div className="max-w-72 min-w-48 rounded-lg bg-surface-elevated-2 px-3 py-2.5 text-[13px] shadow-lg ring-1 ring-panel-ring">
      <p className="mb-1.5 text-xs text-muted-foreground"><span className="font-medium text-foreground">{formatDay(label, true)}</span> · {dayBasis(label)}</p>
      {annotations.filter((annotation) => annotation.date === label).map((annotation) => (
        <p key={annotation.id} className="mb-1.5 flex items-center gap-1.5 text-xs text-foreground" data-tooltip-annotation><span aria-hidden className="size-1.5 rounded-full bg-foreground/60" />{annotation.title}</p>
      ))}
      <div className="flex flex-col gap-1">
        {current.map(({ item, value }) => (
          <p key={item.key} className="flex items-center justify-between gap-5">
            <span className="flex items-center gap-2 text-muted-foreground"><SeriesKey item={item} />{item.label}</span>
            <span className="tabular font-semibold text-foreground">{formatValue(value, percent)}</span>
          </p>
        ))}
        {total !== null && (current.length > 1 || visibleCount(series, all)) && (
          <p className="mt-0.5 flex items-center justify-between gap-5 border-t pt-1.5">
            <span className="text-muted-foreground">{totalLabel}</span>
            <span className="tabular font-semibold">{formatValue(total, percent)}</span>
          </p>
        )}
      </div>
      {current.some(({ value }) => value === "<5") && <p className="mt-1.5 text-xs text-muted-foreground" data-tooltip-note>Under 5: the exact count is not shown.</p>}
      {current.some(({ value }) => value === "hidden") && <p className="mt-1.5 text-xs text-muted-foreground" data-tooltip-note>Hidden, so that a count under 5 cannot be worked out from the total.</p>}
      {previous.length > 0 && row.previousDate && (
        <div className="mt-2 flex flex-col gap-1 border-t pt-2">
          <p className="text-xs text-muted-foreground">Previous period, {formatDay(row.previousDate, true)}</p>
          {previous.map((item) => (
            <p key={item.key} className="flex items-center justify-between gap-5">
              <span className="flex items-center gap-2 text-muted-foreground">
                <svg aria-hidden width="12" height="4"><line x1="0" y1="2" x2="12" y2="2" stroke="var(--series-previous)" strokeWidth="2" strokeDasharray="3 2" /></svg>{item.label}
              </span>
              <span className="tabular font-medium">{formatValue(shown[`previous:${item.key}`], percent)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** The x axis: every day of a week; otherwise evenly spaced days, about seven (five on a phone), never crowded. */
const tickDays = (rows: ChartRow[], narrow: boolean) => {
  const every = rows.length <= 7 ? 1 : Math.ceil(rows.length / (narrow ? 5 : 7));
  return rows.filter((_row, index) => index % every === 0).map((row) => row.date);
};

const narrowQuery = "(max-width: 640px)";
const useNarrow = () => useSyncExternalStore(
  (callback) => { const media = window.matchMedia(narrowQuery); media.addEventListener("change", callback); return () => media.removeEventListener("change", callback); },
  () => window.matchMedia(narrowQuery).matches,
);

/** Whether the legend hides some series: then a stack's total says more than its one shown row. */
const visibleCount = (series: SeriesDef[], all: SeriesDef[]) => series.length < all.length;

export function TrendChart({ label, rows, series, annotations = [], compare, height = 260, percent, dayBasis, totalLabel, table }: Props) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const patternId = `hidden-${useId().replace(/:/g, "")}`;
  const toggle = (key: string) => setHidden((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else if (next.size < series.length - 1) next.add(key);
    return next;
  });
  const visible = series.filter((item) => !hidden.has(item.key));
  const inRange = annotations.filter((annotation) => rows.some((row) => row.date === annotation.date)).sort((a, b) => a.date.localeCompare(b.date));
  const ticks = tickDays(rows, useNarrow());
  const hasBars = visible.some((item) => item.kind === "bar");
  // The top bar of each stack gets the rounded end; the rest stay square, so a stack reads as one column.
  const topOfStack = new Map<string, string>();
  for (const item of visible) if (item.kind === "bar") topOfStack.set(item.stack ?? item.key, item.key);
  // Straight segments between the days that were counted: a dot on each while they are few, the hovered one ringed.
  const dot = (color: string) => (rows.length > 14 ? false : { r: 3, strokeWidth: 0, fill: color });
  const activeDot = (color: string) => ({ r: 4.5, strokeWidth: 2, stroke: "var(--card)", fill: color });
  const basisOf = typeof dayBasis === "function" ? dayBasis : () => dayBasis;
  // A single line or area draws its "<5" and hidden days apart (plotRows), as tall as the chart's largest number or 5.
  const masked = series.length === 1 && series[0]!.kind !== "bar" && !percent && rows.some((row) => typeof row[series[0]!.key] === "string") ? series[0]! : null;
  const top = Math.max(5, ...rows.flatMap((row) => Object.entries(row).filter(([key]) => key !== "date" && key !== "previousDate").map(([, value]) => (typeof value === "number" ? value : 0))));
  const hasUnder = Boolean(masked && rows.some((row) => row[masked.key] === "<5"));
  const hasHidden = Boolean(masked && rows.some((row) => row[masked.key] === "hidden"));
  // Under three counted days a 30-day axis would be nearly empty: the counted days are shown as numbers instead.
  const single = series.length === 1 ? series[0]! : null;
  const counted = single ? rows.filter((row) => row[single.key] !== null && row[single.key] !== undefined) : [];
  const sparse = single && rows.length > 3 && counted.length < 3 ? single : null;
  // A chart across the update counter's switch names each day's hours in its table.
  const mixed = new Set(rows.map((row) => basisOf(row.date))).size > 1;
  const dayLabel = (date: string) => (mixed ? `${formatDay(date, true)} (${basisOf(date)})` : formatDay(date, true));
  const columns = table?.columns ?? ["Day", ...series.map((item) => item.label), ...(compare ? series.filter((item) => item.dashed).map((item) => `${item.label}, previous period`) : [])];
  const tableRows = table?.rows ?? rows.map((row) => ({
    label: dayLabel(row.date),
    cells: [...series.map((item) => formatValue(row[item.key], percent)), ...(compare ? series.filter((item) => item.dashed).map((item) => formatValue(row[`previous:${item.key}`], percent)) : [])],
  }));
  return (
    <figure className="flex min-w-0 flex-col gap-3">
      {!sparse && <Legend series={series} hidden={hidden} toggle={toggle} compare={compare && series.some((item) => item.dashed)} under={hasUnder ? masked!.color : null} masked={hasHidden} />}
      {sparse ? (
        <ul className="flex flex-wrap content-center gap-3" style={{ minHeight: Math.min(height, 180) }} aria-label={`${label}: the days counted`} data-sparse>
          {counted.map((row) => {
            const value = row[sparse.key];
            return (
              <li key={row.date} className="min-w-36 rounded-lg bg-row-hover px-4 py-3" data-day={row.date}>
                <span className="block text-xs text-muted-foreground">{formatDay(row.date, true)}{mixed || basisOf(row.date) === "UTC" ? ` (${basisOf(row.date)})` : ""}</span>
                <span className="tabular mt-1 block text-2xl font-semibold tracking-tight" title={value === "hidden" ? "Hidden, so that a count under 5 cannot be worked out from the total." : value === "<5" ? "Under 5: the exact count is not shown." : undefined}>
                  {value === "<5" ? "Under 5" : value === "hidden" ? "Hidden" : formatValue(value, percent)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div role="img" aria-label={`${label}. The numbers are in the table below.`} style={{ height }}
          className="-ml-1 text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-surface]:outline-hidden">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={plotRows(rows, masked, top)} margin={{ top: inRange.length ? 16 : 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
              {/* The hatching of "Hidden together": texture, not a colour, so it never reads as a series. Recharts draws only its own children and plain defs. */}
              <defs>
                <pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="6" height="6" fill="var(--series-hidden)" />
                  <line x1="0" y1="0" x2="0" y2="6" stroke="var(--series-other)" strokeWidth="2.5" />
                </pattern>
                {series.filter((item) => item.kind === "area" && !item.stack).map((item) => (
                  <linearGradient key={item.key} id={`${patternId}-${item.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={item.color} stopOpacity={0.22} />
                    <stop offset="100%" stopColor={item.color} stopOpacity={0.02} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="date" ticks={ticks} tickFormatter={(day: string) => formatDay(day)} tickLine={false} axisLine={false} tickMargin={10} minTickGap={8} />
              <YAxis width={40} tickLine={false} axisLine={false} allowDecimals={percent} domain={percent ? [0, 1] : [0, "auto"]} tickMargin={6} tickCount={5}
                tickFormatter={(value: number) => (percent ? `${Math.round(value * 100)}%` : formatCompact(value))} />
              <Tooltip
                cursor={hasBars ? { fill: "var(--muted)", opacity: 0.6 } : { stroke: "var(--chart-crosshair)", strokeWidth: 1, strokeDasharray: "3 3" }}
                content={<ChartTooltip percent={percent} dayBasis={basisOf} series={visible} all={series} totalLabel={totalLabel} annotations={inRange} />}
                isAnimationActive={false} allowEscapeViewBox={{ x: false, y: true }} offset={16} />
              {inRange.map((annotation) => (
                <ReferenceLine key={annotation.id} x={annotation.date} stroke="var(--foreground)" strokeOpacity={0.18} strokeDasharray="2 3" ifOverflow="extendDomain"
                  label={(props: { viewBox?: { x?: number; y?: number } }) => <AnnotationMarker x={props.viewBox?.x ?? 0} y={props.viewBox?.y ?? 0} />} />
              ))}
              {compare && visible.filter((item) => item.dashed).map((item) => (
                <Line key={`previous:${item.key}`} dataKey={`previous:${item.key}`} name={`${item.label}, previous period`} type="linear" stroke="var(--series-previous)" strokeWidth={1.5}
                  strokeDasharray="4 3" dot={false} activeDot={false} connectNulls={false} isAnimationActive={false} />
              ))}
              {hasUnder && <Bar dataKey={underKey} name="Under 5" stackId="masked" fill={masked!.color} fillOpacity={0.28} maxBarSize={14} radius={[3, 3, 0, 0]} isAnimationActive={false} />}
              {hasHidden && <Bar dataKey={hiddenKey} name="Hidden" stackId="masked" fill={`url(#${patternId})`} maxBarSize={14} radius={[3, 3, 0, 0]} isAnimationActive={false} />}
              {visible.map((item) => item.kind === "bar"
                ? <Bar key={item.key} dataKey={item.key} name={item.label} stackId={item.stack} isAnimationActive={false} maxBarSize={24}
                  fill={item.key === "hidden" ? `url(#${patternId})` : item.color} stroke="var(--card)" strokeWidth={item.stack ? 1.5 : 0}
                  radius={topOfStack.get(item.stack ?? item.key) === item.key ? [4, 4, 0, 0] : 0} />
                : item.kind === "area"
                  ? <Area key={item.key} dataKey={item.key} name={item.label} stackId={item.stack} type="linear" stroke={item.color} fill={item.stack ? item.color : `url(#${patternId}-${item.key})`} fillOpacity={item.stack ? 0.55 : 1}
                    strokeWidth={2} dot={dot(item.color)} activeDot={activeDot(item.color)} connectNulls={false} isAnimationActive={false} />
                  : <Line key={item.key} dataKey={item.key} name={item.label} type="linear" stroke={item.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
                    dot={dot(item.color)} activeDot={activeDot(item.color)} connectNulls={false} isAnimationActive={false} />)}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
      {inRange.length > 0 && (
        <ol className="sr-only" aria-label="Annotations on this chart">
          {inRange.map((annotation) => <li key={annotation.id}>{formatDay(annotation.date)}: {annotation.title}</li>)}
        </ol>
      )}
      <div><DataTable label={label} columns={columns} rows={tableRows} /></div>
    </figure>
  );
}

/**
 * Every number of a chart, in a dialog over the page (so the page never grows
 * or shifts), and the same table as a CSV file.
 */
export function DataTable({ label, columns, rows, summary = "Show the data", compact }: {
  label: string; columns: string[]; rows: Array<{ label: string; cells: string[] }>; summary?: string;
  /** Only the icon, for a panel's header. */
  compact?: boolean;
}) {
  const save = () => downloadCsv(csvName(label), toCsv(columns, rows.map((row) => [row.label, ...row.cells])));
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" aria-label={compact ? summary : undefined} title={compact ? summary : undefined}
          className={cn("inline-flex shrink-0 items-center gap-1 rounded-md text-[13px] text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden", compact ? "size-8 justify-center hover:bg-row-hover" : "py-1")}>
          <Table2 aria-hidden className={compact ? "size-4" : "size-3.5"} />{!compact && summary}
        </button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[84vh] max-w-[min(960px,calc(100vw-32px))] flex-col gap-4 rounded-lg p-5" aria-describedby={undefined}>
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="text-base leading-6">{label}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto rounded-md border text-[13px]">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-surface-elevated-2">
              <TableRow>{columns.map((column, index) => <TableHead key={column} scope="col" className={cn("h-9 text-xs whitespace-nowrap", index > 0 && "text-right")}>{column}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => (
                <TableRow key={index}>
                  <TableHead scope="row" className="h-9 font-normal whitespace-nowrap text-foreground">{row.label}</TableHead>
                  {row.cells.map((cell, cellIndex) => <TableCell key={cellIndex} className="tabular py-2 text-right whitespace-nowrap">{cell}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={save}
            className="inline-flex items-center gap-1.5 rounded-md py-1 text-[13px] text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
            <Download aria-hidden className="size-3.5" />Download as CSV
          </button>
          <DialogClose asChild><Button variant="outline" size="sm">Close</Button></DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
