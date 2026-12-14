import { test } from "node:test";
import assert from "node:assert/strict";
import {
  usagePeriodRange,
  parseUsagePeriod,
  normalizeActivityRow,
  sumActivity,
  totalsByRestaurant,
  fillDays,
  daysSince,
  type ActivityDay,
} from "./usage-analytics.ts";

// Kathmandu is UTC+5:45. 18:15Z is local midnight.
const JUST_BEFORE_MIDNIGHT = new Date("2026-12-10T18:14:59Z"); // 23:59:59 on the 10th
const JUST_AFTER_MIDNIGHT = new Date("2026-12-10T18:15:00Z"); // 00:00 on the 11th

test("today is the Kathmandu date, not the UTC date", () => {
  assert.deepEqual(usagePeriodRange("today", JUST_BEFORE_MIDNIGHT), {
    from: "2026-12-10",
    to: "2026-12-10",
    days: ["2026-12-10"],
  });
  // Still the 10th in UTC, already the 11th in Kathmandu.
  assert.equal(usagePeriodRange("today", JUST_AFTER_MIDNIGHT).to, "2026-12-11");
});

test("7 and 30 days end today, both ends inclusive", () => {
  const w = usagePeriodRange("7d", JUST_BEFORE_MIDNIGHT);
  assert.equal(w.from, "2026-12-04");
  assert.equal(w.to, "2026-12-10");
  assert.equal(w.days.length, 7);
  const m = usagePeriodRange("30d", new Date("2026-03-01T06:00:00Z"));
  assert.equal(m.from, "2026-01-31");
  assert.equal(m.to, "2026-03-01");
  assert.equal(m.days.length, 30);
  assert.ok(m.days.includes("2026-02-28"));
  assert.ok(!m.days.includes("2026-02-29"), "2026 is not a leap year");
});

test("crosses a year boundary", () => {
  const w = usagePeriodRange("7d", new Date("2027-01-02T06:00:00Z"));
  assert.deepEqual(w.days, [
    "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02",
  ]);
});

test("unknown period falls back to today", () => {
  assert.equal(parseUsagePeriod("7d"), "7d");
  assert.equal(parseUsagePeriod("30d"), "30d");
  assert.equal(parseUsagePeriod("365d"), "today");
  assert.equal(parseUsagePeriod(undefined), "today");
});

const row = (rid: string, day: string, over: Partial<ActivityDay> = {}): ActivityDay => ({
  restaurant_id: rid,
  day,
  tables_opened: 0,
  walk_ins_opened: 0,
  room_service_opened: 0,
  qr_sessions: 0,
  bills: 0,
  sales: 0,
  items: 0,
  check_ins: 0,
  ...over,
});

test("numeric strings from PostgREST are coerced, not concatenated", () => {
  const a = normalizeActivityRow({ restaurant_id: "r", day: "2026-12-10", sales: "1200.50", bills: "3" });
  const b = normalizeActivityRow({ restaurant_id: "r", day: "2026-12-11", sales: "300", bills: 2 });
  const t = sumActivity([a, b]);
  assert.equal(t.sales, 1500.5);
  assert.equal(t.bills, 5);
  assert.equal(a.tables_opened, 0, "missing fields read as zero");
});

test("QR share is over all session kinds, and null with no sessions", () => {
  const t = sumActivity([
    row("r", "2026-12-10", { tables_opened: 6, walk_ins_opened: 3, room_service_opened: 1, qr_sessions: 4 }),
  ]);
  assert.equal(t.sessions, 10);
  assert.equal(t.qr_share, 40);
  assert.equal(sumActivity([row("r", "2026-12-10", { bills: 2 })]).qr_share, null);
});

test("sales sum without float drift", () => {
  const t = sumActivity([0.1, 0.2, 0.3].map((s, i) => row("r", `2026-12-1${i}`, { sales: s })));
  assert.equal(t.sales, 0.6);
});

test("totals are per restaurant", () => {
  const m = totalsByRestaurant([
    row("a", "2026-12-09", { bills: 2 }),
    row("b", "2026-12-09", { bills: 5 }),
    row("a", "2026-12-10", { bills: 3 }),
  ]);
  assert.equal(m.get("a")?.bills, 5);
  assert.equal(m.get("b")?.bills, 5);
  assert.equal(m.size, 2);
});

test("fillDays zero-fills quiet days and keeps order", () => {
  const out = fillDays([row("a", "2026-12-10", { bills: 4 })], ["2026-12-09", "2026-12-10", "2026-12-11"]);
  assert.deepEqual(out.map((d) => [d.day, d.bills]), [
    ["2026-12-09", 0],
    ["2026-12-10", 4],
    ["2026-12-11", 0],
  ]);
});

test("daysSince counts Kathmandu dates, not 24h blocks", () => {
  // 23:50 on the 9th → 00:10 on the 10th is 20 minutes but one day.
  assert.equal(daysSince("2026-12-09T18:05:00Z", new Date("2026-12-09T18:25:00Z")), 1);
  assert.equal(daysSince("2026-12-10T05:00:00Z", new Date("2026-12-10T10:00:00Z")), 0);
  assert.equal(daysSince(null), null);
});
