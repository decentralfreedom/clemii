// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The dashboard's charts, drawn with Recharts (already pinned for the CMS
// admin's analytics): trends as lines, areas or stacked bars over days, with
// the previous period as a dashed line, annotations on the time axis, a
// legend whose entries show and hide their series, and a tooltip per day.
// Every chart has its numbers as a table under "Show the data", and its
// annotations as text, so nothing is only a picture.
import { useState, type ReactNode } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronRight, Flag } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Annotation, Shown } from "@/lib/api";
import { formatDay, formatNumber, formatShare } from "@/lib/format";
import { cn } from "@/lib/utils";

export type SeriesDef = {
  key: string;
  label: string;
  color: string;
  kind: "line" | "area" | "bar";
  stack?: string;
  /** The previous period's values of this series, under the same key in `previous`. */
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
  dayBasis: string;
  /** Extra columns for the data table, e.g. the previous period. */
  table?: { columns: string[]; rows: Array<{ label: string; cells: string[] }> };
};

const formatValue = (value: Shown | string | undefined, percent?: boolean) =>
  value === null || value === undefined ? "no data" : typeof value === "string" ? value : percent ? formatShare(value) : formatNumber(value);

/** The chart's own copy of the rows: "<5" and "hidden" are gaps in a line and no bar. */
const plotRows = (rows: ChartRow[]) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
  [key, key === "date" || key === "previousDate" || typeof value !== "string" ? value : null])));

/** An annotation on the time axis: a numbered marker above its day; the list under the chart names it, so labels never collide. */
function AnnotationMarker({ x, y, number }: { x: number; y: number; number: number }) {
  return (
    <g>
      <circle cx={x} cy={y - 10} r={8} fill="var(--background)" stroke="var(--muted-foreground)" strokeWidth={1} />
      <text x={x} y={y - 10} textAnchor="middle" dominantBaseline="central" fontSize={10} fontWeight={500} fill="var(--muted-foreground)">{number}</text>
    </g>
  );
}

/** The legend: one button per series, pressed while it is shown. */
function Legend({ series, hidden, toggle, compare }: { series: SeriesDef[]; hidden: Set<string>; toggle: (key: string) => void; compare?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1" role="group" aria-label="Series">
      {series.map((item) => {
        const shown = !hidden.has(item.key);
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={shown}
            onClick={() => toggle(item.key)}
            disabled={series.length === 1}
            className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden disabled:cursor-default disabled:hover:bg-transparent", !shown && "text-muted-foreground line-through decoration-muted-foreground/60")}
          >
            <span aria-hidden className={cn("size-2.5 rounded-[3px]", !shown && "opacity-30")}
              style={item.key === "hidden" ? { background: item.color, border: "1px dashed var(--muted-foreground)" } : { background: item.color }} />
            {item.label}
          </button>
        );
      })}
      {compare && (
        <span className="inline-flex h-7 items-center gap-1.5 px-2 text-sm text-muted-foreground">
          <svg aria-hidden width="16" height="4"><line x1="0" y1="2" x2="16" y2="2" stroke="var(--series-previous)" strokeWidth="2" strokeDasharray="4 3" /></svg>
          Previous period
        </span>
      )}
    </div>
  );
}

function ChartTooltip({ active, payload, label, percent, dayBasis }: { active?: boolean; payload?: Array<{ dataKey: string; value: number | null; color: string; name: string; payload: ChartRow }>; label?: string; percent?: boolean; dayBasis: string }) {
  if (!active || !payload?.length || !label) return null;
  const row = payload[0]!.payload;
  const current = payload.filter((item) => !String(item.dataKey).startsWith("previous:"));
  const previous = payload.filter((item) => String(item.dataKey).startsWith("previous:"));
  return (
    <div className="min-w-44 rounded-lg border bg-background p-2.5 text-sm shadow-md dark:bg-popover">
      <p className="mb-1.5 font-medium">{formatDay(label, true)} <span className="font-normal text-muted-foreground">({dayBasis})</span></p>
      {current.map((item) => (
        <p key={item.dataKey} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground"><span aria-hidden className="size-2 rounded-[2px]" style={{ background: item.color }} />{item.name}</span>
          <span className="tabular font-medium">{formatValue(item.value, percent)}</span>
        </p>
      ))}
      {previous.length > 0 && row.previousDate && (
        <>
          <p className="mt-2 mb-1 text-xs text-muted-foreground">Previous period, {formatDay(row.previousDate, true)}</p>
          {previous.map((item) => (
            <p key={item.dataKey} className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">{item.name}</span>
              <span className="tabular">{formatValue(item.value, percent)}</span>
            </p>
          ))}
        </>
      )}
    </div>
  );
}

/** The x axis: a few days, never crowded, in UTC words. */
const tickDays = (rows: ChartRow[]) => {
  const every = Math.max(1, Math.ceil(rows.length / 7));
  return rows.filter((_row, index) => index % every === 0 || index === rows.length - 1).map((row) => row.date);
};

export function TrendChart({ label, rows, series, annotations = [], compare, height = 260, percent, dayBasis, table }: Props) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const toggle = (key: string) => setHidden((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else if (next.size < series.length - 1) next.add(key);
    return next;
  });
  const visible = series.filter((item) => !hidden.has(item.key));
  const inRange = annotations.filter((annotation) => rows.some((row) => row.date === annotation.date)).sort((a, b) => a.date.localeCompare(b.date));
  const ticks = tickDays(rows);
  // Straight segments between the days that were counted, with a dot on each: nothing is drawn between days or below 0.
  const dot = (color: string) => ({ r: rows.length > 45 ? 1.5 : 2.5, strokeWidth: 0, fill: color });
  return (
    <figure className="flex flex-col gap-3">
      <Legend series={series} hidden={hidden} toggle={toggle} compare={compare && series.some((item) => item.dashed)} />
      <div role="img" aria-label={`${label}. The numbers are in the table below.`} style={{ height }} className="-ml-2 text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-surface]:outline-hidden">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={plotRows(rows)} margin={{ top: inRange.length ? 22 : 8, right: 12, bottom: 0, left: 0 }} barCategoryGap="18%">
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="0" />
            <XAxis dataKey="date" ticks={ticks} tickFormatter={(day: string) => formatDay(day)} tickLine={false} axisLine={{ stroke: "var(--border)" }} tickMargin={8} minTickGap={8} />
            <YAxis width={44} tickLine={false} axisLine={false} allowDecimals={percent} domain={percent ? [0, 1] : [0, "auto"]} allowDataOverflow={false}
              tickFormatter={(value: number) => (percent ? `${Math.round(value * 100)}%` : formatNumber(value))} />
            <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.5, stroke: "var(--border)" }} content={<ChartTooltip percent={percent} dayBasis={dayBasis} />} isAnimationActive={false} />
            {inRange.map((annotation) => (
              <ReferenceLine key={annotation.id} x={annotation.date} stroke="var(--muted-foreground)" strokeDasharray="2 3" ifOverflow="extendDomain"
                label={(props: { viewBox?: { x?: number; y?: number } }) => <AnnotationMarker x={props.viewBox?.x ?? 0} y={props.viewBox?.y ?? 0} number={inRange.indexOf(annotation) + 1} />} />
            ))}
            {compare && visible.filter((item) => item.dashed).map((item) => (
              <Line key={`previous:${item.key}`} dataKey={`previous:${item.key}`} name={item.label} type="linear" stroke="var(--series-previous)" strokeWidth={1.5}
                strokeDasharray="4 3" dot={false} activeDot={false} connectNulls={false} isAnimationActive={false} />
            ))}
            {visible.map((item) => item.kind === "bar"
              ? <Bar key={item.key} dataKey={item.key} name={item.label} stackId={item.stack} fill={item.color} isAnimationActive={false} maxBarSize={28}
                {...(item.key === "hidden" ? { stroke: "var(--muted-foreground)", strokeDasharray: "3 2", strokeWidth: 1 } : {})} />
              : item.kind === "area"
                ? <Area key={item.key} dataKey={item.key} name={item.label} stackId={item.stack} type="linear" stroke={item.color} fill={item.color} fillOpacity={item.stack ? 0.55 : 0.12} strokeWidth={item.stack ? 1 : 2} dot={dot(item.color)} connectNulls={false} isAnimationActive={false} />
                : <Line key={item.key} dataKey={item.key} name={item.label} type="linear" stroke={item.color} strokeWidth={2} dot={dot(item.color)} connectNulls={false} isAnimationActive={false} />)}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {inRange.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <Flag aria-hidden className="size-3.5" />
          {inRange.map((annotation, index) => (
            <span key={annotation.id} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="tabular inline-flex size-4 items-center justify-center rounded-full border border-muted-foreground text-[10px] leading-none font-medium">{index + 1}</span>
              <span><span className="tabular">{formatDay(annotation.date)}</span>: {annotation.title}</span>
            </span>
          ))}
        </p>
      )}
      <DataTable
        columns={table?.columns ?? ["Day", ...series.map((item) => item.label), ...(compare ? series.filter((item) => item.dashed).map((item) => `${item.label}, previous period`) : [])]}
        rows={table?.rows ?? rows.map((row) => ({
          label: formatDay(row.date, true),
          cells: [...series.map((item) => formatValue(row[item.key], percent)), ...(compare ? series.filter((item) => item.dashed).map((item) => formatValue(row[`previous:${item.key}`], percent)) : [])],
        }))}
      />
    </figure>
  );
}

/** Every number of a chart, closed until asked for. */
export function DataTable({ columns, rows, summary = "Show the data" }: { columns: string[]; rows: Array<{ label: ReactNode; cells: ReactNode[] }>; summary?: string }) {
  return (
    <details className="data group text-sm">
      <summary className="inline-flex items-center gap-1 rounded-md py-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring/25 focus-visible:outline-hidden">
        <ChevronRight aria-hidden className="chevron size-3.5 transition-transform" />{summary}
      </summary>
      <div className="mt-2 max-h-80 overflow-auto rounded-md border">
        <Table>
          <TableHeader className="sticky top-0 bg-background">
            <TableRow>{columns.map((column, index) => <TableHead key={column} scope="col" className={cn("h-9 whitespace-nowrap", index > 0 && "text-right")}>{column}</TableHead>)}</TableRow>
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
    </details>
  );
}

/** A tile's small trend: the period and, dashed, the one before. Decorative; the tile states the numbers. */
export function Sparkline({ days, previousDays, compare }: { days: Array<{ value: Shown }>; previousDays: Array<{ value: Shown }>; compare: boolean }) {
  const plot = (value: Shown | undefined) => (typeof value === "number" ? value : null);
  const rows = days.map((day, index) => ({ index, value: plot(day.value), previous: plot(previousDays[index]?.value) }));
  if (!rows.some((row) => row.value !== null)) return <div aria-hidden className="h-10" />;
  return (
    <div aria-hidden className="h-10">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 4, right: 2, bottom: 4, left: 2 }}>
          <YAxis hide domain={[0, "auto"]} />
          {compare && <Line dataKey="previous" stroke="var(--series-previous)" strokeWidth={1.25} strokeDasharray="3 3" dot={false} isAnimationActive={false} connectNulls={false} />}
          <Line dataKey="value" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
