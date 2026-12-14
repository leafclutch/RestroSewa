// Superadmin usage analytics — the pure parts: which dates a period covers, and
// how the per-day rows from `superadmin_activity` roll up per restaurant.
//
// Days are Asia/Kathmandu CALENDAR days (a business-day rule with offset 0),
// never UTC days and never a restaurant's own closing hour: the superadmin
// compares restaurants side by side, so they must all be on one clock.
//
// Relative `.ts` import on purpose: this file runs under `node --test`, which
// resolves neither `@/` nor extensionless specifiers.
import { addBusinessDays, businessToday } from "./business-day.ts";

export type UsagePeriod = "today" | "7d" | "30d";

export const USAGE_PERIODS: { value: UsagePeriod; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
];

const PERIOD_DAYS: Record<UsagePeriod, number> = { today: 1, "7d": 7, "30d": 30 };

export function parseUsagePeriod(v: unknown): UsagePeriod {
  return v === "7d" || v === "30d" ? v : "today";
}

/**
 * The Kathmandu dates a period covers, ending today — both ends inclusive, which
 * is what `superadmin_activity(p_from, p_to)` takes. `days` lists every date in
 * order, so charts can show a bar for a day with no activity.
 */
export function usagePeriodRange(
  period: UsagePeriod,
  now: Date = new Date()
): { from: string; to: string; days: string[] } {
  const to = businessToday(0, now);
  const n = PERIOD_DAYS[period];
  const days = Array.from({ length: n }, (_, i) => addBusinessDays(to, i - (n - 1)));
  return { from: days[0], to, days };
}

/** One row of `superadmin_activity` — one restaurant, one day. */
export type ActivityDay = {
  restaurant_id: string;
  day: string;
  tables_opened: number;
  walk_ins_opened: number;
  room_service_opened: number;
  qr_sessions: number;
  bills: number;
  sales: number;
  items: number;
  check_ins: number;
};

export type ActivityTotals = Omit<ActivityDay, "restaurant_id" | "day"> & {
  /** Sessions a guest could have scanned for: tables + walk-ins + room service. */
  sessions: number;
  /** qr_sessions ÷ sessions, 0–100, rounded; null when there were no sessions. */
  qr_share: number | null;
};

const METRICS = [
  "tables_opened",
  "walk_ins_opened",
  "room_service_opened",
  "qr_sessions",
  "bills",
  "sales",
  "items",
  "check_ins",
] as const;

export function emptyTotals(): ActivityTotals {
  return {
    tables_opened: 0,
    walk_ins_opened: 0,
    room_service_opened: 0,
    qr_sessions: 0,
    bills: 0,
    sales: 0,
    items: 0,
    check_ins: 0,
    sessions: 0,
    qr_share: null,
  };
}

/**
 * Postgres numerics reach JS as strings through PostgREST — `sales` especially.
 * Coerce once here so nothing downstream concatenates "1200" + "300".
 */
export function normalizeActivityRow(r: Record<string, unknown>): ActivityDay {
  const n = (v: unknown) => {
    const x = Number(v);
    return Number.isFinite(x) ? x : 0;
  };
  return {
    restaurant_id: String(r.restaurant_id),
    day: String(r.day).slice(0, 10),
    tables_opened: n(r.tables_opened),
    walk_ins_opened: n(r.walk_ins_opened),
    room_service_opened: n(r.room_service_opened),
    qr_sessions: n(r.qr_sessions),
    bills: n(r.bills),
    sales: n(r.sales),
    items: n(r.items),
    check_ins: n(r.check_ins),
  };
}

/** Sum day rows into one total. Sales are rounded to paisa at the end only. */
export function sumActivity(rows: ActivityDay[]): ActivityTotals {
  const t = emptyTotals();
  for (const r of rows) for (const k of METRICS) t[k] += r[k];
  t.sales = Math.round(t.sales * 100) / 100;
  t.sessions = t.tables_opened + t.walk_ins_opened + t.room_service_opened;
  t.qr_share = t.sessions > 0 ? Math.round((t.qr_sessions / t.sessions) * 100) : null;
  return t;
}

/** Per-restaurant totals, keyed by restaurant id. */
export function totalsByRestaurant(rows: ActivityDay[]): Map<string, ActivityTotals> {
  const groups = new Map<string, ActivityDay[]>();
  for (const r of rows) {
    const g = groups.get(r.restaurant_id);
    if (g) g.push(r);
    else groups.set(r.restaurant_id, [r]);
  }
  const out = new Map<string, ActivityTotals>();
  for (const [id, g] of groups) out.set(id, sumActivity(g));
  return out;
}

/**
 * One entry per date in `days`, zero-filled where the function returned nothing —
 * a quiet day is a real zero on a chart, not a missing bar.
 */
export function fillDays(rows: ActivityDay[], days: string[]): (ActivityTotals & { day: string })[] {
  const byDay = new Map<string, ActivityDay[]>();
  for (const r of rows) {
    const g = byDay.get(r.day);
    if (g) g.push(r);
    else byDay.set(r.day, [r]);
  }
  return days.map((day) => ({ day, ...sumActivity(byDay.get(day) ?? []) }));
}

/**
 * Whole days since `last`, by Kathmandu date; null when there was never any
 * activity. 0 = active today.
 */
export function daysSince(last: string | Date | null, now: Date = new Date()): number | null {
  if (!last) return null;
  const a = businessToday(0, new Date(last));
  const b = businessToday(0, now);
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

/** A restaurant with no activity for this many days is flagged inactive. */
export const INACTIVE_AFTER_DAYS = 3;
