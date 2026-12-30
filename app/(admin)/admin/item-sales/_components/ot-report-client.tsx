"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Printer, Search } from "lucide-react";
import { exportOtCsv, getOtReport, type OtFilters, type OtPeriod, type OtReport } from "@/app/actions/ot-report";
import type { OtRow } from "@/lib/reports/ot-report";
import { PrintModal } from "@/app/(employee)/employee/_components/bill-ticket";
import {
  StationTicket,
  VoidTicket,
} from "@/app/(employee)/employee/session/(split)/[id]/_components/print-tickets";
import { useRealtime } from "@/lib/realtime/use-realtime";
import { formatTime } from "@/lib/format-time";

const PERIODS: { key: Exclude<OtPeriod, "custom">; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
  { key: "year", label: "This Year" },
  { key: "all", label: "All Time" },
];
const PAGE = 50;
const MAX_ROWS = 500;

const FIELD: React.CSSProperties = {
  background: "var(--color-canvas)",
  borderColor: "var(--color-hairline)",
  color: "var(--color-ink)",
};

function dayLabel(day: string, r: OtReport): string {
  if (day === r.businessToday) return "Today";
  if (day === r.businessYesterday) return "Yesterday";
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function OtCard({ row, onPrint }: { row: OtRow; onPrint: () => void }) {
  const isVoid = row.kind === "void";
  const cancelled = row.items.reduce((s, i) => s + i.cancelled, 0);
  const lines = isVoid
    ? row.voidLines.map((l) => ({ id: l.cancellation_id, text: `${l.qty}× ${l.item_name}`, note: null }))
    : row.items.map((i) => ({ id: i.id, text: `${i.quantity}× ${i.item_name}`, note: i.notes }));
  const meta = [
    row.station,
    formatTime(row.printed_at),
    row.waiter && `Waiter: ${row.waiter}`,
    row.printed_by && row.printed_by !== row.waiter && `Printed by ${row.printed_by}`,
  ].filter(Boolean);

  return (
    <div className="rounded-xl border px-4 py-3 flex items-start gap-3" style={FIELD}>
      <div
        className="w-11 h-10 rounded-lg flex items-center justify-center text-xs font-medium shrink-0"
        style={{
          background: "var(--color-canvas-soft)",
          color: isVoid ? "var(--color-ruby)" : "var(--color-ink-mute)",
        }}
      >
        {row.code}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium flex flex-wrap items-center gap-x-2">
          <span className="tabular-nums">{row.number.value}</span>
          <span className="font-normal">{row.location}</span>
          {row.customer_name && (
            <span className="text-xs font-normal" style={{ color: "var(--color-ink-mute)" }}>{row.customer_name}</span>
          )}
          {isVoid && <span className="text-xs" style={{ color: "var(--color-ruby)" }}>Cancellation</span>}
        </p>
        <p className="text-xs mt-0.5" style={{ color: "var(--color-ink-mute)" }}>{meta.join(" · ")}</p>
        <p className="text-sm mt-1.5" style={{ overflowWrap: "anywhere" }}>
          {lines.length === 0 && <span style={{ color: "var(--color-ink-mute)" }}>No items recorded</span>}
          {lines.map((l, i) => (
            <span key={l.id}>
              {i > 0 && ", "}
              {l.text}
              {l.note && <span style={{ color: "var(--color-ink-mute)" }}> ({l.note})</span>}
            </span>
          ))}
        </p>
        {row.orderNotes.map((n) => (
          <p key={n} className="text-xs mt-1 italic" style={{ color: "var(--color-ink-mute)", overflowWrap: "anywhere" }}>Note: {n}</p>
        ))}
        {cancelled > 0 && (
          <p className="text-xs mt-1" style={{ color: "var(--color-ruby)" }}>{cancelled} cancelled later</p>
        )}
      </div>
      <button
        type="button"
        onClick={onPrint}
        title="Print OT"
        aria-label={`Print ${row.number.value}`}
        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
        style={{ background: "var(--color-canvas-soft)", color: "var(--color-ink-mute)" }}
      >
        <Printer size={14} />
      </button>
    </div>
  );
}

/** The same ticket the kitchen or bar was handed, from the same component. */
function OtPrint({ row, restaurant, onClose }: { row: OtRow; restaurant: OtReport["restaurant"]; onClose: () => void }) {
  const shared = {
    session: {
      type: row.session_type,
      table_number: null,
      room_number: null,
      customer_name: row.customer_name,
      customer_phone: row.customer_phone,
      waiterByOrderId: row.waiterByOrderId,
      notesByOrderId: row.notesByOrderId,
    },
    restaurant: { ...restaurant, address: null, contact_phone: null, pan_vat_number: null },
    staffName: row.printed_by ?? "",
    at: new Date(row.printed_at),
    name: row.station,
    number: row.number,
    location: row.location,
  };
  return (
    <PrintModal open onClose={onClose} title={`${row.number.value} — reprint`} paperWidthMm={restaurant.paper_width_mm} printLabel="Print again">
      {row.kind === "void" ? (
        <VoidTicket {...shared} lines={row.voidLines} />
      ) : (
        <StationTicket {...shared} items={row.items} />
      )}
    </PrintModal>
  );
}

/** Loads today's OTs when the tab is first opened, so Item Sales itself stays as quick as before. */
export function OtReportSection() {
  const [initial, setInitial] = useState<OtReport | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    getOtReport({ period: "today" }).then(setInitial, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  if (initial) return <OtReportClient initial={initial} />;
  return (
    <p className="text-sm py-12 text-center" style={{ color: "var(--color-ink-mute)" }} role="status">
      {failed ? (
        <>
          Could not load OTs.{" "}
          <button type="button" onClick={load} className="underline" style={{ color: "var(--color-ink)" }}>
            Try again
          </button>
        </>
      ) : (
        "Loading OTs…"
      )}
    </p>
  );
}

export function OtReportClient({ initial }: { initial: OtReport }) {
  const [report, setReport] = useState(initial);
  const [filters, setFilters] = useState<OtFilters>({ period: "today" });
  const [limit, setLimit] = useState(PAGE);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [printing, setPrinting] = useState<OtRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [loading, startTransition] = useTransition();
  const latest = useRef(0);

  const load = useCallback((f: OtFilters, n: number) => {
    const request = ++latest.current;
    startTransition(async () => {
      try {
        const next = await getOtReport({ ...f, limit: n });
        if (request !== latest.current) return; // a newer filter was chosen meanwhile
        setReport(next);
        setError(null);
      } catch {
        if (request === latest.current) setError("Could not load OTs. Check the connection and try again.");
      }
    });
  }, []);

  const apply = useCallback(
    (change: OtFilters) => {
      const next = { ...filters, ...change };
      setFilters(next);
      setLimit(PAGE);
      load(next, PAGE);
    },
    [filters, load]
  );

  // Search as the number is typed, once typing pauses.
  useEffect(() => {
    if (search === (filters.search ?? "")) return;
    const timer = setTimeout(() => apply({ search }), 350);
    return () => clearTimeout(timer);
  }, [search, filters.search, apply]);

  // A ticket printed at any till appears here at once.
  useRealtime(["orders"], useCallback(() => load(filters, limit), [load, filters, limit]));

  const exportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      const res = await exportOtCsv(filters);
      if ("error" in res) return setError(res.error);
      const url = URL.createObjectURL(new Blob([res.csv], { type: "text/csv;charset=utf-8;" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError("Could not export OTs. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const groups: { day: string; rows: OtRow[] }[] = [];
  for (const r of report.rows) {
    const last = groups[groups.length - 1];
    if (last?.day === r.business_date) last.rows.push(r);
    else groups.push({ day: r.business_date, rows: [r] });
  }

  const custom = filters.period === "custom";

  return (
    <div className="max-w-3xl" style={{ color: "var(--color-ink)" }}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <p className="text-sm" style={{ color: "var(--color-ink-mute)" }}>
          Every KOT, BOT and cancellation ticket that was issued.{loading && " Updating…"}
        </p>
        <button
          type="button"
          onClick={exportCsv}
          disabled={exporting}
          className="text-sm px-3 py-1.5 rounded-lg font-medium border shrink-0 disabled:opacity-50"
          style={FIELD}
        >
          {exporting ? "Exporting…" : "Export CSV"}
        </button>
      </div>

      <div className="grid gap-3 mb-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))" }}>
        {PERIODS.map((p) => {
          const active = filters.period === p.key;
          return (
            <button
              key={p.key}
              type="button"
              aria-pressed={active}
              onClick={() => apply({ period: p.key, from: null, to: null })}
              className="rounded-xl border px-4 py-3 text-left"
              style={{
                background: active ? "var(--fill-sales)" : "var(--color-canvas)",
                borderColor: active ? "var(--fill-sales)" : "var(--color-hairline)",
                boxShadow: active ? "var(--shadow-card-lg)" : "var(--shadow-card)",
              }}
            >
              <p className="text-xs mb-1" style={{ color: active ? "rgba(255,255,255,0.75)" : "var(--color-ink-mute)" }}>{p.label}</p>
              <p className="text-lg font-medium tabular-nums" style={{ color: active ? "#fff" : "var(--color-ink)" }}>
                {report.overview[p.key]}
              </p>
            </button>
          );
        })}
      </div>

      <div
        className="rounded-xl border px-4 py-3 mb-3 flex flex-wrap items-end gap-3"
        style={{ background: "var(--color-canvas)", borderColor: custom ? "var(--color-primary)" : "var(--color-hairline)" }}
      >
        <label className="flex-1 min-w-[130px] text-xs" style={{ color: "var(--color-ink-mute)" }}>
          From
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)}
            className="block w-full text-sm rounded-lg border px-2.5 py-1.5 mt-1" style={FIELD} />
        </label>
        <label className="flex-1 min-w-[130px] text-xs" style={{ color: "var(--color-ink-mute)" }}>
          To
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)}
            className="block w-full text-sm rounded-lg border px-2.5 py-1.5 mt-1" style={FIELD} />
        </label>
        <button
          type="button"
          // One date alone means that single day.
          onClick={() => apply({ period: "custom", from: from || to, to: to || from })}
          disabled={!from && !to}
          className="text-sm px-4 py-1.5 rounded-lg font-medium disabled:opacity-50"
          style={{ background: "var(--color-primary)", color: "#fff" }}
        >
          Apply
        </button>
      </div>

      <div className="flex flex-wrap gap-3 mb-4">
        <div className="relative flex-1 min-w-[160px]">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--color-ink-mute)" }} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find an OT number"
            aria-label="Find an OT number"
            className="w-full text-sm rounded-lg border pl-8 pr-3 py-1.5"
            style={FIELD}
          />
        </div>
        <select
          value={filters.workstationId ?? ""}
          onChange={(e) => apply({ workstationId: e.target.value || null })}
          aria-label="Station"
          className="text-sm rounded-lg border px-2.5 py-1.5"
          style={FIELD}
        >
          <option value="">All stations</option>
          {report.stations.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
        <select
          value={filters.kind ?? ""}
          onChange={(e) => apply({ kind: (e.target.value || null) as OtFilters["kind"] })}
          aria-label="Ticket type"
          className="text-sm rounded-lg border px-2.5 py-1.5"
          style={FIELD}
        >
          <option value="">Orders and cancellations</option>
          <option value="order">Orders only</option>
          <option value="void">Cancellations only</option>
        </select>
      </div>

      {error && <p role="alert" className="text-sm mb-4" style={{ color: "var(--color-ruby)" }}>{error}</p>}

      <p className="text-sm mb-4" style={{ color: "var(--color-ink-mute)" }}>
        <span style={{ color: "var(--color-ink)", fontWeight: 500 }}>{report.total}</span> OT{report.total === 1 ? "" : "s"}
        {report.cancellations > 0 && !filters.kind && `, including ${report.cancellations} cancellation${report.cancellations === 1 ? "" : "s"}`}
      </p>

      {report.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed px-6 py-12 text-center text-sm"
          style={{ ...FIELD, color: "var(--color-ink-mute)" }}>
          {filters.search?.trim() && filters.period !== "all"
            ? "No OT with that number in this period. Try All Time."
            : "No OTs match these filters."}
        </p>
      ) : (
        <div className="flex flex-col gap-4" style={{ opacity: loading ? 0.6 : 1 }}>
          {groups.map((g) => (
            <section key={g.day}>
              <h2 className="text-xs font-medium mb-2 px-1">{dayLabel(g.day, report)}</h2>
              <div className="flex flex-col gap-2">
                {g.rows.map((r) => (
                  <OtCard key={r.id} row={r} onPrint={() => setPrinting(r)} />
                ))}
              </div>
            </section>
          ))}
          {report.rows.length < report.total &&
            (report.rows.length < MAX_ROWS ? (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  const next = Math.min(MAX_ROWS, limit + PAGE);
                  setLimit(next);
                  load(filters, next);
                }}
                className="text-sm py-2 rounded-lg border disabled:opacity-50"
                style={FIELD}
              >
                Show more ({report.total - report.rows.length} left)
              </button>
            ) : (
              <p className="text-xs text-center" style={{ color: "var(--color-ink-mute)" }}>
                Showing the newest {MAX_ROWS}. Pick a shorter period, or export the CSV for all of them.
              </p>
            ))}
        </div>
      )}

      {printing && <OtPrint row={printing} restaurant={report.restaurant} onClose={() => setPrinting(null)} />}
    </div>
  );
}
