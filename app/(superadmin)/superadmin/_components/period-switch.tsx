import Link from "next/link";
import { USAGE_PERIODS, type UsagePeriod } from "@/lib/usage-analytics";

/**
 * Today / 7 days / 30 days as plain links (`?period=`), so the page stays a server
 * component, the choice survives a refresh, and back/forward work.
 */
export function PeriodSwitch({ basePath, current }: { basePath: string; current: UsagePeriod }) {
  return (
    <div
      role="tablist"
      aria-label="Period"
      className="inline-flex rounded-lg border p-0.5 shrink-0"
      style={{ borderColor: "var(--color-hairline)", background: "var(--color-canvas)" }}
    >
      {USAGE_PERIODS.map((p) => {
        const active = p.value === current;
        return (
          <Link
            key={p.value}
            role="tab"
            aria-selected={active}
            href={p.value === "today" ? basePath : `${basePath}?period=${p.value}`}
            scroll={false}
            className="px-3 py-1.5 rounded-md text-xs transition-colors whitespace-nowrap"
            style={{
              color: active ? "#ffffff" : "var(--color-ink-mute)",
              background: active ? "var(--color-primary)" : "transparent",
              fontWeight: active ? 500 : 400,
            }}
          >
            {p.label}
          </Link>
        );
      })}
    </div>
  );
}

/**
 * A small figure tile: label over value, optional muted sub-line. `accent` (a metric
 * colour) adds a soft tint and a dot that ties the tile to that metric's chart — the
 * figures themselves stay in text ink.
 */
export function StatTile({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  accent?: string;
}) {
  return (
    <div
      className="rounded-xl border px-4 py-3 min-w-0"
      style={{
        background: accent
          ? `linear-gradient(135deg, color-mix(in srgb, ${accent} 12%, var(--color-canvas)) 0%, var(--color-canvas) 70%)`
          : "var(--color-canvas)",
        borderColor: accent ? `color-mix(in srgb, ${accent} 35%, var(--color-hairline))` : "var(--color-hairline)",
      }}
    >
      <p className="flex items-center gap-1.5 text-xs uppercase min-w-0" style={{ color: "var(--color-ink-mute)", letterSpacing: "0.06em", fontSize: 10.5 }}>
        {accent && <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ background: accent }} />}
        <span className="truncate">{label}</span>
      </p>
      <p className="text-2xl mt-1 truncate" style={{ color: "var(--color-ink)", fontWeight: 500, letterSpacing: "-0.4px" }}>
        {value}
      </p>
      {sub != null && (
        <p className="text-xs mt-0.5 truncate" style={{ color: "var(--color-ink-mute)" }}>
          {sub}
        </p>
      )}
    </div>
  );
}

/** "Today", "Yesterday", "5 days ago", "Never". */
export function idleLabel(days: number | null): string {
  if (days === null) return "Never";
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
}
