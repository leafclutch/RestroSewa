// Plain module (no "use client") on purpose: server components (the dashboard's stat
// tiles) need these strings too, and a value imported from a "use client" file reaches
// a server component as a client reference, not as the value.

export type MetricKey = "bills" | "sales" | "tables_opened" | "qr_sessions" | "items" | "check_ins";

/** One colour per usage metric — tokens in globals.css (light + dark), validated palette. */
export const METRIC_COLOR: Record<MetricKey, string> = {
  bills: "var(--metric-bills)",
  sales: "var(--metric-sales)",
  tables_opened: "var(--metric-tables)",
  qr_sessions: "var(--metric-qr)",
  items: "var(--metric-items)",
  check_ins: "var(--metric-checkins)",
};
