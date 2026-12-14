"use client";

// Shared pieces for the superadmin usage charts (dashboard + restaurant page), so
// both read as one system: same card, tooltip, metric switch and trend chart.
// Each metric has its own colour (--metric-* in globals.css, from the validated
// palette); only one metric is ever drawn per chart, so colours never compete.

import { useLayoutEffect, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { METRIC_COLOR, type MetricKey } from "./metric-colors";
export { METRIC_COLOR, type MetricKey };

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "2026-12-04" → "4 Dec". String maths: the day is already a Nepal date. */
export function shortDay(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]}`;
}

export const truncate = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

/** Axis ticks: 1,200 → "1.2K", 2,50,000 → "250K". */
export function compactNumber(n: number): string {
  return Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
}

/**
 * Category tick for horizontal bar charts: one line, right-aligned against the bars.
 * Recharts word-wraps a category tick by default, which splits names mid-phrase.
 */
export function NameTick({
  x,
  y,
  payload,
  max = 18,
}: {
  x?: number | string;
  y?: number | string;
  payload?: { value?: string };
  max?: number;
}) {
  const name = String(payload?.value ?? "");
  return (
    <text
      x={Number(x)}
      y={Number(y)}
      dy={4}
      textAnchor="end"
      fontSize={11}
      fill="var(--color-ink)"
    >
      <title>{name}</title>
      {truncate(name, max)}
    </text>
  );
}

export function TooltipBox({
  heading,
  label,
  value,
  color = "var(--viz-1)",
}: {
  heading: string;
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div
      className="rounded-lg border px-3 py-2 text-xs shadow-md"
      style={{
        background: "var(--color-canvas)",
        borderColor: "var(--color-hairline)",
        color: "var(--color-ink)",
      }}
    >
      <p style={{ color: "var(--color-ink-mute)" }}>{heading}</p>
      <p className="mt-0.5">
        <span
          className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle"
          style={{ background: color }}
        />
        {label}: <strong className="font-semibold tabular-nums">{value}</strong>
      </p>
    </div>
  );
}

export function ChartCard({
  title,
  sub,
  color,
  children,
}: {
  title: string;
  sub?: string;
  /** Accent stripe along the top edge — ties the card to its metric's colour. */
  color?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="relative rounded-xl border px-4 pt-3.5 pb-3 min-w-0 h-full flex flex-col overflow-hidden"
      style={{
        background: "var(--color-canvas)",
        borderColor: "var(--color-hairline)",
      }}
    >
      {color && (
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 h-[3px]"
          style={{ background: color }}
        />
      )}
      <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-2 mb-2">
        <p
          className="text-sm font-medium whitespace-nowrap"
          style={{ color: "var(--color-ink)" }}
        >
          {title}
        </p>
        {sub && (
          <p
            className="text-xs truncate"
            style={{ color: "var(--color-ink-mute)" }}
          >
            {sub}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

export function MetricSwitch<K extends MetricKey>({
  options,
  value,
  onChange,
}: {
  options: { key: K; label: string }[];
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Chart metric"
      className="flex flex-wrap gap-1.5"
    >
      {options.map((m) => {
        const active = m.key === value;
        const c = METRIC_COLOR[m.key];
        return (
          <button
            key={m.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(m.key)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs whitespace-nowrap transition-colors"
            style={{
              color: active ? "var(--color-ink)" : "var(--color-ink-mute)",
              borderColor: active ? c : "var(--color-hairline)",
              background: active
                ? `color-mix(in srgb, ${c} 14%, var(--color-canvas))`
                : "var(--color-canvas)",
              fontWeight: active ? 600 : 400,
            }}
          >
            <span
              aria-hidden
              className="w-2 h-2 rounded-full"
              style={{ background: c, opacity: active ? 1 : 0.55 }}
            />
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

const axisTick = { fontSize: 10, fill: "var(--color-ink-mute)" };

/**
 * Day-by-day chart for one metric. Busy series draw as an area with point markers
 * and a dashed average line. SPARSE series (fewer than half the days have any
 * activity) draw as labelled bars instead: a smoothed line through mostly-zero days
 * reads as a hairline on the baseline with a spike, which is easy to miss entirely.
 * An all-zero series shows a message instead of an empty plot.
 */
export function TrendChart<T extends { day: string }>({
  data,
  metric,
  label,
  format,
  gradientId,
}: {
  data: T[];
  metric: MetricKey & keyof T;
  label: string;
  format: (n: number) => string;
  gradientId: string;
}) {
  const color = METRIC_COLOR[metric];
  const values = data.map((d) => Number(d[metric] ?? 0));
  const total = values.reduce((a, v) => a + v, 0);
  const avg = data.length ? total / data.length : 0;

  if (total === 0) {
    return (
      <div className="flex-1 min-h-56 flex flex-col items-center justify-center gap-1 text-center">
        <span
          className="w-2.5 h-2.5 rounded-full"
          style={{ background: color }}
        />
        <p className="text-sm" style={{ color: "var(--color-ink)" }}>
          No {label.toLowerCase()} in these {data.length} days
        </p>
        <p className="text-xs" style={{ color: "var(--color-ink-mute)" }}>
          The chart fills in as activity is recorded.
        </p>
      </div>
    );
  }

  return (
    <SizedChart height={260}>
      {(width) => (
        <AreaChart width={width} height={260} data={data} margin={{ top: 10, right: 10, bottom: 0, left: -8 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.5} />
              <stop offset="100%" stopColor={color} stopOpacity={0.04} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
          <XAxis
            dataKey="day"
            tickFormatter={shortDay}
            tick={axisTick}
            axisLine={{ stroke: "var(--viz-axis)" }}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={28}
          />
          <YAxis allowDecimals={false} tickFormatter={compactNumber} tick={axisTick} axisLine={false} tickLine={false} width={40} />
          <ReferenceLine
            y={avg}
            stroke={color}
            strokeDasharray="4 4"
            strokeOpacity={0.7}
            label={{ value: `avg ${format(avg)}`, position: "insideTopRight", fontSize: 10, fill: "var(--color-ink-mute)" }}
          />
          <Tooltip
            cursor={{ stroke: color, strokeWidth: 1, strokeOpacity: 0.5 }}
            content={(p) =>
              p.active && p.payload?.length ? (
                <TooltipBox heading={shortDay(String(p.label))} label={label} value={format(Number(p.payload[0].value ?? 0))} color={color} />
              ) : null
            }
          />
          <Area
            // Straight segments: with only a few busy days a smoothed curve dips below
            // zero and blurs the spike; straight lines show each day exactly.
            type="linear"
            dataKey={metric as string}
            stroke={color}
            strokeWidth={2.5}
            fill={`url(#${gradientId})`}
            dot={{ r: data.length > 14 ? 2.5 : 3.5, fill: color, stroke: "var(--color-canvas)", strokeWidth: 1.5 }}
            activeDot={{ r: 5, stroke: "var(--color-canvas)", strokeWidth: 2, fill: color }}
            isAnimationActive={false}
          />
        </AreaChart>
      )}
    </SizedChart>
  );
}

/**
 * Measures its own width and hands the chart exact pixels. Recharts' auto-sizing
 * left the trend chart blank in some browsers (it measured 0 and drew nothing);
 * here the chart always draws, at a fallback width until the first measurement.
 */
export function SizedChart({ height, children }: { height: number; children: (width: number) => React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="w-full min-w-0 overflow-hidden" style={{ height }}>
      {width > 0 && children(width)}
    </div>
  );
}
