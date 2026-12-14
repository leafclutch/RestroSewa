"use client";

// One restaurant's usage: figure tiles for the period, then three charts.
//   1. Trend — the chosen metric day by day. Always at least 7 days.
//   2. How guests came in — sessions by kind, plus the QR-ordering share.
//   3. Busiest weekdays — the chosen metric averaged per weekday.
// Charts 1 and 3 wear the chosen metric's colour. Sales is a metric here (unlike
// the dashboard) because one restaurant bills in one currency.

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { RestaurantUsage } from "@/app/actions/superadmin-analytics";
import { currencyFormatter } from "@/lib/currency";
import { idleLabel, StatTile } from "../../../_components/period-switch";
import {
  ChartCard,
  compactNumber,
  METRIC_COLOR,
  MetricSwitch,
  NameTick,
  TooltipBox,
  TrendChart,
  type MetricKey,
} from "../../../_components/chart-kit";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Weekday of a YYYY-MM-DD Nepal date — pure UTC maths on the date string. */
function weekdayOf(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

const axisTick = { fontSize: 10, fill: "var(--color-ink-mute)" };

// Session kinds are entities, not metrics: the palette's first three slots in fixed
// order (validated adjacent in both modes — blue next to violet, or magenta next to
// aqua, fails for colour-blind readers). Names + values are printed on the bars too.
const MIX_COLOR = {
  Tables: "var(--viz-1)",
  "Walk-ins": "var(--viz-2)",
  "Room service": "var(--viz-3)",
} as const;

export function UsageAnalytics({
  usage,
  currency,
  showRooms,
}: {
  usage: RestaurantUsage;
  currency: string;
  showRooms: boolean;
}) {
  const t = usage.totals;
  const money = currencyFormatter(currency).money;

  const metrics: { key: MetricKey; label: string }[] = [
    { key: "bills", label: "Bills" },
    { key: "sales", label: "Sales" },
    { key: "tables_opened", label: "Tables" },
    { key: "qr_sessions", label: "QR sessions" },
    { key: "items", label: "Items" },
    ...(showRooms ? [{ key: "check_ins" as const, label: "Check-ins" }] : []),
  ];
  const [metric, setMetric] = useState<MetricKey>("bills");
  const label = metrics.find((m) => m.key === metric)!.label;
  const color = METRIC_COLOR[metric];
  const fmt = (n: number) =>
    metric === "sales"
      ? money(Math.round(n))
      : (Math.round(n * 10) / 10).toLocaleString();

  const daily = usage.daily;
  const trendTotal = daily.reduce((a, d) => a + d[metric], 0);

  // Average per weekday across the window — each weekday occurs once (7 days) or 4–5 times (30).
  const weekdays = WEEKDAYS.map((name, i) => {
    const ds = daily.filter((d) => weekdayOf(d.day) === i);
    const avg = ds.length
      ? ds.reduce((a, d) => a + d[metric], 0) / ds.length
      : 0;
    return { name, avg };
  });
  const best = weekdays.reduce((a, w) => (w.avg > a.avg ? w : a), weekdays[0]);

  const mix = [
    { name: "Tables" as const, value: t.tables_opened },
    { name: "Walk-ins" as const, value: t.walk_ins_opened },
    ...(showRooms || t.room_service_opened > 0
      ? [{ name: "Room service" as const, value: t.room_service_opened }]
      : []),
  ];
  const qrPct = t.qr_share ?? 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 sm:gap-3">
        <StatTile
          label="Tables opened"
          value={t.tables_opened.toLocaleString()}
          sub={`${t.walk_ins_opened.toLocaleString()} walk-ins`}
          accent={METRIC_COLOR.tables_opened}
        />
        <StatTile
          label="Bills"
          value={t.bills.toLocaleString()}
          accent={METRIC_COLOR.bills}
        />
        <StatTile
          label="QR share"
          value={t.qr_share === null ? "—" : `${t.qr_share}%`}
          sub={`${t.qr_sessions.toLocaleString()} of ${t.sessions.toLocaleString()} sessions`}
          accent={METRIC_COLOR.qr_sessions}
        />
        <StatTile
          label="Sales"
          value={money(t.sales)}
          accent={METRIC_COLOR.sales}
        />
        <StatTile
          label="Items ordered"
          value={t.items.toLocaleString()}
          accent={METRIC_COLOR.items}
        />
        {showRooms ? (
          <StatTile
            label="Check-ins"
            value={t.check_ins.toLocaleString()}
            sub={`Last active: ${idleLabel(usage.idle_days)}`}
            accent={METRIC_COLOR.check_ins}
          />
        ) : (
          <StatTile label="Last active" value={idleLabel(usage.idle_days)} />
        )}
      </div>

      <div className="mt-2">
        <MetricSwitch options={metrics} value={metric} onChange={setMetric} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-3">
        {/* 1. Trend */}
        <div className="xl:col-span-3 min-w-0">
          <ChartCard
            color={color}
            title={`${label} per day`}
            sub={`${fmt(trendTotal)} · last ${daily.length} days`}
          >
            <TrendChart
              data={daily}
              metric={metric}
              label={label}
              format={fmt}
              gradientId="restaurant-trend-fill"
            />
          </ChartCard>
        </div>

        {/* 2. How guests came in (period totals) */}
        <div className="xl:col-span-2 min-w-0">
          <ChartCard title="How guests came in" sub="selected period">
            <div
              className="w-full min-w-0"
              style={{ height: mix.length * 38 + 8 }}
            >
              <ResponsiveContainer
                width="100%"
                height={mix.length * 38 + 8}
                initialDimension={{ width: 560, height: mix.length * 38 + 8 }}
              >
                <BarChart
                  data={mix}
                  layout="vertical"
                  margin={{ top: 0, right: 44, bottom: 0, left: 0 }}
                  barCategoryGap={8}
                >
                  <XAxis type="number" hide allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={92}
                    tick={<NameTick />}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--color-canvas-soft)" }}
                    content={(p) =>
                      p.active && p.payload?.length ? (
                        <TooltipBox
                          heading={String(p.label)}
                          label="Sessions"
                          value={Number(
                            p.payload[0].value ?? 0,
                          ).toLocaleString()}
                          color={MIX_COLOR[p.label as keyof typeof MIX_COLOR]}
                        />
                      ) : null
                    }
                  />
                  <Bar
                    dataKey="value"
                    radius={[0, 6, 6, 0]}
                    maxBarSize={24}
                    isAnimationActive={false}
                  >
                    {mix.map((m) => (
                      <Cell key={m.name} fill={MIX_COLOR[m.name]} />
                    ))}
                    <LabelList
                      dataKey="value"
                      position="right"
                      formatter={(v) => Number(v ?? 0).toLocaleString()}
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        fill: "var(--color-ink)",
                      }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* QR ordering share as a meter */}
            <div
              className="mt-4 pt-3 border-t"
              style={{ borderColor: "var(--color-hairline)" }}
            >
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span
                  className="inline-flex items-center gap-1.5"
                  style={{ color: "var(--color-ink)" }}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ background: METRIC_COLOR.qr_sessions }}
                  />
                  Ordered by QR
                </span>
                <span
                  className="tabular-nums"
                  style={{ color: "var(--color-ink-mute)" }}
                >
                  {t.qr_share === null ? (
                    "no sessions"
                  ) : (
                    <>
                      <strong
                        className="font-semibold"
                        style={{ color: "var(--color-ink)" }}
                      >
                        {qrPct}%
                      </strong>
                      {` · ${t.qr_sessions.toLocaleString()} of ${t.sessions.toLocaleString()}`}
                    </>
                  )}
                </span>
              </div>
              <div
                className="mt-2 h-3 rounded-full overflow-hidden"
                role="meter"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={qrPct}
                aria-label="Sessions ordered by QR"
                style={{
                  background:
                    "color-mix(in srgb, var(--metric-qr) 14%, var(--color-canvas))",
                }}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${qrPct}%`,
                    background: METRIC_COLOR.qr_sessions,
                  }}
                />
              </div>
            </div>
          </ChartCard>
        </div>

        {/* 3. Busiest weekdays — the busiest at full strength */}
        <div className="xl:col-span-5 min-w-0">
          <ChartCard
            color={color}
            title={`${label} by weekday`}
            sub={
              best.avg > 0
                ? `busiest: ${best.name} · average over last ${daily.length} days`
                : `average over last ${daily.length} days`
            }
          >
            <div className="w-full min-w-0" style={{ height: 192 }}>
              <ResponsiveContainer
                width="100%"
                height={192}
                initialDimension={{ width: 560, height: 192 }}
              >
                <BarChart
                  data={weekdays}
                  margin={{ top: 20, right: 8, bottom: 0, left: -8 }}
                  barCategoryGap="22%"
                >
                  <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
                  <XAxis
                    dataKey="name"
                    tick={axisTick}
                    axisLine={{ stroke: "var(--viz-axis)" }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={compactNumber}
                    tick={axisTick}
                    axisLine={false}
                    tickLine={false}
                    width={40}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--color-canvas-soft)" }}
                    content={(p) =>
                      p.active && p.payload?.length ? (
                        <TooltipBox
                          heading={`${p.label} (average)`}
                          label={label}
                          value={fmt(Number(p.payload[0].value ?? 0))}
                          color={color}
                        />
                      ) : null
                    }
                  />
                  <Bar
                    dataKey="avg"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={56}
                    isAnimationActive={false}
                  >
                    {weekdays.map((w) => (
                      <Cell
                        key={w.name}
                        fill={color}
                        fillOpacity={
                          w.name === best.name && best.avg > 0 ? 1 : 0.5
                        }
                      />
                    ))}
                    <LabelList
                      dataKey="avg"
                      position="top"
                      formatter={(v) =>
                        Number(v ?? 0) > 0
                          ? metric === "sales"
                            ? compactNumber(Number(v))
                            : fmt(Number(v))
                          : ""
                      }
                      style={{
                        fontSize: 10,
                        fontWeight: 600,
                        fill: "var(--color-ink)",
                      }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
