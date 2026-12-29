"use client";

import { useState, type ReactNode } from "react";
import { Activity, Settings2 } from "lucide-react";
import { STATUS_STYLE, cleaningFor, type StatusKey } from "@/lib/status-colors";
import { useCurrency } from "@/components/currency-provider";
import { useNow } from "@/lib/use-now";
import { formatShort } from "@/lib/format-time";
import { byNumber, type LiveRequest, type TableLive } from "@/lib/live-tables";
import type { RoomLive } from "@/app/actions/rooms";

const MUTE = { color: "var(--color-ink-mute)" } as const;

/** Live status first, with the page's existing management screen behind Setup. */
export function LiveSetupTabs({
  live,
  setup,
  startOnSetup,
}: {
  live: ReactNode;
  setup: ReactNode;
  /** Nothing to watch yet, so open where tables or rooms are added. */
  startOnSetup: boolean;
}) {
  const [tab, setTab] = useState<"live" | "setup">(startOnSetup ? "setup" : "live");
  const tabs = [
    { id: "live", label: "Live status", Icon: Activity },
    { id: "setup", label: "Setup", Icon: Settings2 },
  ] as const;

  return (
    <>
      <div
        className="inline-flex rounded-lg p-0.5 mb-6"
        role="tablist"
        style={{ background: "var(--color-canvas-soft)", border: "1px solid var(--color-hairline)" }}
      >
        {tabs.map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm transition-colors"
              style={{
                background: active ? "var(--color-canvas)" : "transparent",
                color: active ? "var(--color-ink)" : "var(--color-ink-mute)",
                boxShadow: active ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
              }}
            >
              <Icon size={14} strokeWidth={1.5} />
              {label}
            </button>
          );
        })}
      </div>
      {/* Both stay mounted, so a half-filled setup form survives a look at the live tab. */}
      <div hidden={tab !== "live"}>{live}</div>
      <div hidden={tab !== "setup"}>{setup}</div>
    </>
  );
}

// ─── Shared board ────────────────────────────────────────────────────────────

const OFF = { label: "Off", color: "var(--color-ink-mute)", soft: "var(--color-canvas-soft)" };
const styleFor = (state: string) =>
  state === "off" ? OFF : state === "available" ? { ...STATUS_STYLE.available, label: "Free" } : STATUS_STYLE[state as StatusKey];

const REQUEST_LABEL: Record<LiveRequest, string> = {
  bill: "Bill requested",
  waiter: "Waiter called",
  approval: "QR order waiting for approval",
};

type BoardItem = {
  id: string;
  number: string;
  state: string;
  requests: LiveRequest[];
  group: string;
  body: ReactNode;
};

/** Status counts that double as filters, then the cards under their group headings. */
function Board({ items, groups, states, noun }: {
  items: BoardItem[];
  groups: { id: string; name: string }[];
  states: string[];
  noun: string;
}) {
  const [picked, setPicked] = useState("all");
  const count = (key: string) =>
    key === "all" ? items.length
    : key === "attention" ? items.filter((i) => i.requests.length > 0).length
    : items.filter((i) => i.state === key).length;

  const chips = [
    { key: "all", label: "All", color: "var(--color-ink)" },
    ...states.map((s) => ({ key: s, label: styleFor(s).label, color: styleFor(s).color })),
    { key: "attention", label: "Needs attention", color: "var(--color-ruby)" },
  ].filter((c) => c.key === "all" || count(c.key) > 0);
  // The last cleaning table being wiped removes its chip; don't leave an empty board behind.
  const filter = chips.some((c) => c.key === picked) ? picked : "all";
  const shown = items.filter(
    (i) => filter === "all" || (filter === "attention" ? i.requests.length > 0 : i.state === filter)
  );

  if (items.length === 0) {
    return <p className="text-sm" style={MUTE}>No {noun} to show.</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        {chips.map((c) => {
          const on = filter === c.key;
          return (
            <button
              key={c.key}
              type="button"
              aria-pressed={on}
              onClick={() => setPicked(c.key)}
              className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm"
              style={{
                borderColor: on ? c.color : "var(--color-hairline)",
                background: on ? "var(--color-canvas-soft)" : "var(--color-canvas)",
                color: on ? "var(--color-ink)" : "var(--color-ink-mute)",
              }}
            >
              <span aria-hidden className="w-2 h-2 rounded-full" style={{ background: c.color }} />
              {c.label}
              <span className="font-semibold tabular">{count(c.key)}</span>
            </button>
          );
        })}
      </div>

      {groups.map((g) => {
        const cards = shown.filter((i) => i.group === g.id);
        if (cards.length === 0) return null;
        return (
          <section key={g.id}>
            <h2 className="text-xs uppercase tracking-wide font-medium mb-3" style={{ ...MUTE, letterSpacing: "0.06em" }}>
              {g.name}
            </h2>
            <div className="grid gap-3 items-start grid-cols-[repeat(auto-fill,minmax(min(100%,210px),1fr))]">
              {cards.map((i) => {
                const s = styleFor(i.state);
                return (
                  <article
                    key={i.id}
                    className="rounded-xl border px-4 py-3 flex flex-col gap-1.5"
                    style={{
                      background: "var(--color-canvas)",
                      borderColor: i.requests.length > 0 ? "var(--color-ruby)" : "var(--color-hairline)",
                      opacity: i.state === "off" ? 0.55 : 1,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-lg font-medium truncate" style={{ color: "var(--color-ink)" }}>{i.number}</h3>
                      <span
                        className="text-xs px-2 py-0.5 rounded-full border shrink-0"
                        style={{ color: s.color, background: s.soft, borderColor: s.color }}
                      >
                        {s.label}
                      </span>
                    </div>
                    {i.body}
                    {i.requests.map((r) => (
                      <p key={r} className="text-xs font-semibold" style={{ color: "var(--color-ruby)" }}>{REQUEST_LABEL[r]}</p>
                    ))}
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Detail({ children }: { children: ReactNode }) {
  return <p className="text-sm" style={{ ...MUTE, overflowWrap: "anywhere" }}>{children}</p>;
}

function Amount({ children }: { children: ReactNode }) {
  return <p className="text-base font-semibold tabular" style={{ color: "var(--color-ink)" }}>{children}</p>;
}

function itemsLine(items: number, pending: number): string {
  return `${items} item${items === 1 ? "" : "s"}${pending > 0 ? `, ${pending} pending` : ", all served"}`;
}

// ─── Tables ──────────────────────────────────────────────────────────────────

const UNGROUPED = "none";

export function TablesLive({ tables, groups }: { tables: TableLive[]; groups: { id: string; name: string }[] }) {
  const cur = useCurrency();
  const now = useNow();
  return (
    <Board
      noun="tables"
      states={["active", "available", "cleaning", "off"]}
      groups={[...groups, { id: UNGROUPED, name: "Ungrouped" }]}
      items={tables.map((t) => ({
        id: t.id,
        number: t.number,
        state: t.state,
        requests: t.requests,
        group: t.group_id ?? UNGROUPED,
        body:
          t.state === "active" ? (
            <>
              <Amount>{cur.money2(t.total)}</Amount>
              {/* The elapsed time is filled in on the client — see useNow. */}
              <Detail>Seated {now ? cleaningFor(t.since, now) : "…"}</Detail>
              <Detail>{t.items > 0 ? itemsLine(t.items, t.pending) : "No order yet"}</Detail>
              {t.waiter && <Detail>Waiter: {t.waiter}</Detail>}
            </>
          ) : t.state === "cleaning" ? (
            <Detail>Waiting {now ? cleaningFor(t.since, now) : "…"}</Detail>
          ) : null,
      }))}
    />
  );
}

// ─── Rooms ───────────────────────────────────────────────────────────────────

export function RoomsLive({ rooms, types }: { rooms: RoomLive[]; types: { id: string; name: string }[] }) {
  const cur = useCurrency();
  return (
    <Board
      noun="rooms"
      states={["occupied", "available", "cleaning", "maintenance"]}
      groups={types}
      items={[...rooms].sort(byNumber).map((r) => ({
        id: r.id,
        number: r.number,
        // A guest in the room always wins over the stored status.
        state: r.stay ? "occupied" : r.status,
        requests: r.requests,
        group: r.type_id,
        body: r.stay ? (
          <>
            <Amount>{cur.money2(r.stay.running_total)}</Amount>
            {r.advance > 0.005 && <Detail>Advance {cur.money2(r.advance)}</Detail>}
            <Detail>
              {r.stay.guest_name} · {r.stay.guest_count} guest{r.stay.guest_count === 1 ? "" : "s"}
            </Detail>
            <Detail>
              In {formatShort(r.stay.check_in_at)} · {r.stay.nights_so_far} night{r.stay.nights_so_far === 1 ? "" : "s"}
            </Detail>
            {r.stay.items_total > 0 && <Detail>Food: {itemsLine(r.stay.items_total, r.stay.items_pending)}</Detail>}
          </>
        ) : r.status === "available" ? (
          <Detail>{cur.money(r.base_price)} / night</Detail>
        ) : null,
      }))}
    />
  );
}
