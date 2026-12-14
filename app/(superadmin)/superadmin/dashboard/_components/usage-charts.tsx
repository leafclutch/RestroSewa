"use client";

// Dashboard charts: the platform-wide trend (all restaurants, day by day) beside a
// top-restaurants bar ranking, both driven by ONE metric switch so the two always
// talk about the same thing, in that metric's colour.
// Sales is deliberately not a metric: restaurants can bill in different currencies.

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { UsageRankingRow } from "@/app/actions/superadmin-analytics";
import type { ActivityTotals } from "@/lib/usage-analytics";
import {
  ChartCard,
  METRIC_COLOR,
  MetricSwitch,
  NameTick,
  TooltipBox,
  TrendChart,
} from "../../_components/chart-kit";

type Metric = "bills" | "tables_opened" | "qr_sessions" | "items";

const METRICS: { key: Metric; label: string }[] = [
  { key: "bills", label: "Bills" },
  { key: "tables_opened", label: "Tables" },
  { key: "qr_sessions", label: "QR sessions" },
  { key: "items", label: "Items" },
];

const TOP_N = 8;

export function UsageCharts({
  trend,
  rows,
}: {
  trend: (ActivityTotals & { day: string })[];
  rows: UsageRankingRow[];
}) {
  const router = useRouter();
  const [metric, setMetric] = useState<Metric>("bills");
  const label = METRICS.find((m) => m.key === metric)!.label;
  const color = METRIC_COLOR[metric];
  const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString();

  const trendTotal = trend.reduce((a, d) => a + d[metric], 0);
  const ranked = rows
    .map((r) => ({ id: r.id, name: r.name, value: r.totals[metric] }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
  const top = ranked.slice(0, TOP_N);

  return (
    <div className="flex flex-col gap-3">
      <MetricSwitch options={METRICS} value={metric} onChange={setMetric} />

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-3">
        {/* Trend: all restaurants, day by day */}
        <div className="xl:col-span-3 min-w-0">
          <ChartCard
            color={color}
            title={`${label} per day`}
            sub={`${trendTotal.toLocaleString()} across all restaurants · last ${trend.length} days`}
          >
            <TrendChart
              data={trend}
              metric={metric}
              label={label}
              format={fmt}
              gradientId="dash-trend-fill"
            />
          </ChartCard>
        </div>

        {/* Ranking: who carries the volume. Leader at full strength, the rest a step lighter. */}
        <div className="xl:col-span-2 min-w-0">
          <ChartCard
            color={color}
            title={`Top restaurants by ${label.toLowerCase()}`}
            sub={
              ranked.length > TOP_N
                ? `top ${TOP_N} of ${ranked.length}`
                : "selected period"
            }
          >
            {top.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-1 min-h-40 text-center">
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ background: color }}
                />
                <p className="text-sm" style={{ color: "var(--color-ink)" }}>
                  No {label.toLowerCase()} in this period
                </p>
              </div>
            ) : (
              <div
                className="w-full min-w-0"
                style={{ height: top.length * 36 + 8 }}
              >
                <ResponsiveContainer
                  width="100%"
                  height={top.length * 36 + 8}
                  initialDimension={{ width: 560, height: top.length * 36 + 8 }}
                >
                  <BarChart
                    data={top}
                    layout="vertical"
                    margin={{ top: 0, right: 48, bottom: 0, left: 0 }}
                    barCategoryGap={6}
                  >
                    <XAxis type="number" hide allowDecimals={false} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={124}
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
                            label={label}
                            value={Number(
                              p.payload[0].value ?? 0,
                            ).toLocaleString()}
                            color={color}
                          />
                        ) : null
                      }
                    />
                    <Bar
                      dataKey="value"
                      radius={[0, 6, 6, 0]}
                      maxBarSize={24}
                      isAnimationActive={false}
                      cursor="pointer"
                      onClick={(d) => {
                        const id = (d as { payload?: { id?: string } }).payload
                          ?.id;
                        if (id) router.push(`/superadmin/restaurants/${id}`);
                      }}
                    >
                      {top.map((r, i) => (
                        <Cell
                          key={r.id}
                          fill={color}
                          fillOpacity={
                            i === 0 ? 1 : Math.max(0.45, 0.85 - i * 0.06)
                          }
                        />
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
            )}
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
