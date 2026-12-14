"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDown, ArrowUp } from "lucide-react";
import type { UsageRankingRow } from "@/app/actions/superadmin-analytics";
import { RestaurantLogo } from "@/components/branding/restaurant-logo";
import { currencyFormatter } from "@/lib/currency";
import { INACTIVE_AFTER_DAYS } from "@/lib/usage-analytics";
import { idleLabel } from "../../_components/period-switch";

type SortKey =
  | "name"
  | "tables_opened"
  | "walk_ins_opened"
  | "bills"
  | "qr_sessions"
  | "items"
  | "sales"
  | "idle_days";

// "wide" columns only show from xl (1280px): between lg and xl the sidebar leaves ~800px,
// and the money + last-active columns matter more than walk-ins and items.
const COLUMNS: { key: SortKey; label: string; numeric: boolean; wide?: boolean }[] = [
  { key: "name", label: "Restaurant", numeric: false },
  { key: "tables_opened", label: "Tables", numeric: true },
  { key: "walk_ins_opened", label: "Walk-ins", numeric: true, wide: true },
  { key: "bills", label: "Bills", numeric: true },
  { key: "qr_sessions", label: "QR sessions", numeric: true },
  { key: "items", label: "Items", numeric: true, wide: true },
  { key: "sales", label: "Sales", numeric: true },
  { key: "idle_days", label: "Last active", numeric: true },
];

function sortValue(r: UsageRankingRow, key: SortKey): number | string {
  if (key === "name") return r.name.toLowerCase();
  // Never-used sorts as the most idle.
  if (key === "idle_days") return r.idle_days ?? Number.POSITIVE_INFINITY;
  return r.totals[key];
}

const isIdle = (r: UsageRankingRow) => r.idle_days === null || r.idle_days >= INACTIVE_AFTER_DAYS;

function IdleBadge({ r }: { r: UsageRankingRow }) {
  if (!isIdle(r)) {
    return <span style={{ color: "var(--color-ink)" }}>{idleLabel(r.idle_days)}</span>;
  }
  // Status colour never alone: icon + words.
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap" style={{ color: "var(--color-ruby)" }}>
      <AlertTriangle size={12} strokeWidth={2} className="shrink-0" />
      {r.idle_days === null ? "Never used" : idleLabel(r.idle_days)}
    </span>
  );
}

function QrCell({ r }: { r: UsageRankingRow }) {
  return (
    <>
      {r.totals.qr_sessions.toLocaleString()}
      {r.totals.qr_share !== null && (
        <span className="ml-1 text-xs" style={{ color: "var(--color-ink-mute)" }}>
          {r.totals.qr_share}%
        </span>
      )}
    </>
  );
}

export function UsageRanking({ rows }: { rows: UsageRankingRow[] }) {
  const [sortKey, setSortKey] = useState<SortKey>("bills");
  const [desc, setDesc] = useState(true);

  const sorted = useMemo(() => {
    const out = [...rows];
    out.sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      const c = va < vb ? -1 : va > vb ? 1 : a.name.localeCompare(b.name);
      return desc ? -c : c;
    });
    return out;
  }, [rows, sortKey, desc]);

  function sortBy(key: SortKey) {
    if (key === sortKey) setDesc((d) => !d);
    else {
      setSortKey(key);
      // Text and "last active" read naturally ascending; counts biggest-first.
      setDesc(key !== "name" && key !== "idle_days");
    }
  }

  if (rows.length === 0) return null;

  return (
    <>
      {/* Phones / small tablets: one card per restaurant */}
      <div className="lg:hidden">
        <label className="flex items-center justify-end gap-2 text-xs mb-2" style={{ color: "var(--color-ink-mute)" }}>
          Sort by
          <select
            value={`${sortKey}:${desc ? "desc" : "asc"}`}
            onChange={(e) => {
              const [k, d] = e.target.value.split(":");
              setSortKey(k as SortKey);
              setDesc(d === "desc");
            }}
            className="rounded-md border px-2 py-1 text-xs"
            style={{ borderColor: "var(--color-hairline)", background: "var(--color-canvas)", color: "var(--color-ink)" }}
          >
            <option value="bills:desc">Most bills</option>
            <option value="tables_opened:desc">Most tables</option>
            <option value="qr_sessions:desc">Most QR sessions</option>
            <option value="items:desc">Most items</option>
            <option value="sales:desc">Highest sales</option>
            <option value="idle_days:desc">Least active</option>
            <option value="name:asc">Name A–Z</option>
          </select>
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {sorted.map((r) => {
            const money = currencyFormatter(r.currency).money;
            return (
              <Link
                key={r.id}
                href={`/superadmin/restaurants/${r.id}`}
                className="rounded-xl border px-4 py-3 min-w-0"
                style={{
                  background: "var(--color-canvas)",
                  borderColor: isIdle(r) ? "color-mix(in srgb, var(--color-ruby) 45%, transparent)" : "var(--color-hairline)",
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <RestaurantLogo name={r.name} logoUrl={r.logo_url} size={28} />
                  <p className="flex-1 min-w-0 text-sm font-medium truncate" style={{ color: "var(--color-ink)" }}>
                    {r.name}
                  </p>
                  <span className="text-xs shrink-0">
                    <IdleBadge r={r} />
                  </span>
                </div>
                <dl className="grid grid-cols-[1fr_1fr_1.1fr_minmax(0,1.7fr)] gap-2 mt-3 text-sm">
                  {[
                    ["Tables", r.totals.tables_opened.toLocaleString()],
                    ["Bills", r.totals.bills.toLocaleString()],
                    ["QR", <QrCell key="qr" r={r} />],
                    ["Sales", money(r.totals.sales)],
                  ].map(([label, value], i) => (
                    <div key={i} className="min-w-0">
                      <dt className="text-xs" style={{ color: "var(--color-ink-mute)", fontSize: 10.5 }}>{label}</dt>
                      <dd className="truncate tabular-nums" style={{ color: "var(--color-ink)" }}>{value}</dd>
                    </div>
                  ))}
                </dl>
              </Link>
            );
          })}
        </div>
      </div>

      {/* Desktop: full sortable table */}
      <div
        className="hidden lg:block rounded-xl border overflow-x-auto"
        style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
      >
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: "1px solid var(--color-hairline)" }}>
              {COLUMNS.map((c) => {
                const active = c.key === sortKey;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={active ? (desc ? "descending" : "ascending") : "none"}
                    className={`px-3 xl:px-4 py-2.5 font-normal ${c.numeric ? "text-right" : "text-left"} ${c.wide ? "hidden xl:table-cell" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => sortBy(c.key)}
                      className={`inline-flex items-center gap-1 text-xs uppercase whitespace-nowrap ${c.numeric ? "flex-row-reverse" : ""}`}
                      style={{
                        color: active ? "var(--color-ink)" : "var(--color-ink-mute)",
                        letterSpacing: "0.06em",
                        fontSize: 10.5,
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      {active ? (desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />) : <span className="w-[11px]" />}
                      {c.label}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const money = currencyFormatter(r.currency).money;
              const idle = isIdle(r);
              return (
                <tr
                  key={r.id}
                  className="transition-colors hover:bg-[var(--color-canvas-soft)]"
                  style={{
                    borderBottom: "1px solid var(--color-hairline)",
                    background: idle ? "color-mix(in srgb, var(--color-ruby) 5%, transparent)" : undefined,
                  }}
                >
                  <td className="px-3 xl:px-4 py-2.5 max-w-[280px]">
                    <Link href={`/superadmin/restaurants/${r.id}`} className="flex items-center gap-2.5 min-w-0">
                      <RestaurantLogo name={r.name} logoUrl={r.logo_url} size={24} />
                      <span className="truncate" style={{ color: "var(--color-ink)" }}>{r.name}</span>
                      {!r.is_active && (
                        <span className="text-xs shrink-0" style={{ color: "var(--color-ink-mute)" }}>(disabled)</span>
                      )}
                    </Link>
                  </td>
                  <td className="px-3 xl:px-4 py-2.5 text-right tabular-nums" style={{ color: "var(--color-ink)" }}>{r.totals.tables_opened.toLocaleString()}</td>
                  <td className="hidden xl:table-cell px-4 py-2.5 text-right tabular-nums" style={{ color: "var(--color-ink)" }}>{r.totals.walk_ins_opened.toLocaleString()}</td>
                  <td className="px-3 xl:px-4 py-2.5 text-right tabular-nums" style={{ color: "var(--color-ink)" }}>{r.totals.bills.toLocaleString()}</td>
                  <td className="px-3 xl:px-4 py-2.5 text-right tabular-nums whitespace-nowrap" style={{ color: "var(--color-ink)" }}><QrCell r={r} /></td>
                  <td className="hidden xl:table-cell px-4 py-2.5 text-right tabular-nums" style={{ color: "var(--color-ink)" }}>{r.totals.items.toLocaleString()}</td>
                  <td className="px-3 xl:px-4 py-2.5 text-right tabular-nums whitespace-nowrap" style={{ color: "var(--color-ink)" }}>{money(r.totals.sales)}</td>
                  <td className="px-3 xl:px-4 py-2.5 text-right text-xs whitespace-nowrap"><IdleBadge r={r} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
