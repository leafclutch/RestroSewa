import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ROOM_DOUBLE_HOUR,
  DEFAULT_ROOM_NEW_DAY_HOUR,
  normalizeRoomHour,
  normalizeShiftHours,
  resolveRoomDayRule,
  roomNightBoundary,
  roomNights,
  type RoomDayRule,
  businessDate,
  businessDayBounds,
  businessDayRule,
  businessPeriodBounds,
  businessPeriodDateBounds,
  businessToday,
  earlyCloseWindow,
} from "./business-day.ts";

// Every case below is written in NEPAL wall-clock time, because that is the only
// clock the rule is stated in — "6 AM" and "noon" mean 6 AM and noon in Nepal, on
// a server that is almost certainly running UTC. `npt` converts, so the tests read
// as a receptionist would state them and still pin an exact absolute instant.
//
// Nepal Standard Time is UTC+05:45 with no DST, so this is exact, not approximate.
const npt = (day: string, hh: number, mm = 0) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - (5 * 60 + 45) * 60 * 1000);
};

/** The default rule: a room day starts at 6 AM, the price steps up at noon. */
const RULE: RoomDayRule = { newDayHour: 6, doubleHour: 12, shiftHours: 0 };

// ── The two cases the feature was specified from ─────────────────────────────
// These are the user's own worked examples, kept verbatim. If either ever fails,
// the feature is wrong no matter what the rest of the file says.

test("arriving in the evening: the price doubles at TOMORROW noon", () => {
  const checkIn = npt("2026-08-14", 20);
  assert.equal(
    roomNightBoundary(checkIn, 1, RULE).toISOString(),
    npt("2026-08-15", 12).toISOString()
  );
  assert.equal(roomNights(checkIn, npt("2026-08-15", 10), RULE), 1);
  assert.equal(roomNights(checkIn, npt("2026-08-15", 13), RULE), 2);
});

test("arriving at 3 AM is LAST night's guest: the price doubles at TODAY noon", () => {
  const checkIn = npt("2026-08-14", 3);
  assert.equal(
    roomNightBoundary(checkIn, 1, RULE).toISOString(),
    npt("2026-08-14", 12).toISOString()
  );
  assert.equal(roomNights(checkIn, npt("2026-08-14", 11), RULE), 1);
  assert.equal(roomNights(checkIn, npt("2026-08-14", 13), RULE), 2);
});

// ── The boundary itself ──────────────────────────────────────────────────────

test("two minutes either side of the new-day hour is a whole night apart", () => {
  // The entire point of the setting, and its sharpest edge: 05:59 belongs to the
  // previous room-day and so is already one night in by the time 06:01 arrives.
  const early = npt("2026-08-14", 5, 59);
  const late = npt("2026-08-14", 6, 1);
  const leaving = npt("2026-08-15", 10);

  assert.equal(roomNights(early, leaving, RULE), 2);
  assert.equal(roomNights(late, leaving, RULE), 1);
});

test("arriving exactly ON the new-day hour counts as the new day", () => {
  const checkIn = npt("2026-08-14", 6);
  assert.equal(
    roomNightBoundary(checkIn, 1, RULE).toISOString(),
    npt("2026-08-15", 12).toISOString()
  );
});

test("leaving exactly ON the boundary is the night it closes, not the next one", () => {
  // Matches the old 24-hour rule's "24h is one night, not two". A guest who walks
  // out as the clock strikes noon has not started another night.
  const checkIn = npt("2026-08-14", 20);
  assert.equal(roomNights(checkIn, npt("2026-08-15", 12), RULE), 1);
  assert.equal(roomNights(checkIn, npt("2026-08-15", 12, 1), RULE), 2);
});

test("a multi-night stay counts every boundary it crosses", () => {
  const checkIn = npt("2026-08-14", 20);
  assert.equal(roomNights(checkIn, npt("2026-08-16", 10), RULE), 2);
  assert.equal(roomNights(checkIn, npt("2026-08-17", 10), RULE), 3);
  assert.equal(roomNights(checkIn, npt("2026-08-24", 10), RULE), 10);
});

test("a stay always costs at least one night", () => {
  const checkIn = npt("2026-08-14", 20);
  assert.equal(roomNights(checkIn, npt("2026-08-14", 21), RULE), 1);
  // Nonsense inputs must not produce 0 or a negative charge.
  assert.equal(roomNights(checkIn, checkIn, RULE), 1);
  assert.equal(roomNights(checkIn, npt("2026-08-13", 10), RULE), 1);
  assert.equal(roomNights(checkIn, "not a date", RULE), 1);
});

// ── Date arithmetic across the awkward rollovers ─────────────────────────────
// The underlying maths is done on date STRINGS, so month and year ends are where
// a naive implementation breaks.

test("the boundary crosses a month end", () => {
  assert.equal(
    roomNightBoundary(npt("2026-08-31", 20), 1, RULE).toISOString(),
    npt("2026-09-01", 12).toISOString()
  );
});

test("the boundary crosses a year end", () => {
  assert.equal(
    roomNightBoundary(npt("2026-12-31", 20), 1, RULE).toISOString(),
    npt("2027-01-01", 12).toISOString()
  );
});

test("a 3 AM arrival on the 1st reaches back into the previous month", () => {
  // room-day is 31 July, so the first boundary is 1 August noon — the same day
  // they arrived, which is the surprising-but-correct half of the rule.
  assert.equal(
    roomNightBoundary(npt("2026-08-01", 3), 1, RULE).toISOString(),
    npt("2026-08-01", 12).toISOString()
  );
});

// ── The per-stay shift ───────────────────────────────────────────────────────

test("a shift pushes every boundary of the stay later", () => {
  const shifted: RoomDayRule = { ...RULE, shiftHours: 3 };
  const checkIn = npt("2026-08-14", 20);

  assert.equal(
    roomNightBoundary(checkIn, 1, shifted).toISOString(),
    npt("2026-08-15", 15).toISOString()
  );
  assert.equal(
    roomNightBoundary(checkIn, 2, shifted).toISOString(),
    npt("2026-08-16", 15).toISOString()
  );
});

test("a shift can save the guest a night", () => {
  const checkIn = npt("2026-08-14", 20);
  const leaving = npt("2026-08-15", 14); // 2 PM — past noon, before 3 PM

  assert.equal(roomNights(checkIn, leaving, RULE), 2);
  assert.equal(roomNights(checkIn, leaving, { ...RULE, shiftHours: 3 }), 1);
});

test("a shift is capped at 12 hours so it can never gift a whole night", () => {
  assert.equal(normalizeShiftHours(24), 12);
  assert.equal(normalizeShiftHours(13), 12);
  assert.equal(normalizeShiftHours(12), 12);
  assert.equal(normalizeShiftHours(-1), 0);
  assert.equal(normalizeShiftHours(1.5), 0);
  assert.equal(normalizeShiftHours(null), 0);
  assert.equal(normalizeShiftHours(undefined), 0);
  assert.equal(normalizeShiftHours("3"), 3);
});

// ── Degrading safely ─────────────────────────────────────────────────────────

test("a nonsense hour falls back to the default, never to midnight", () => {
  // Midnight would be the worst possible silent failure: every boundary moves
  // and nobody sees an error.
  for (const bad of [null, undefined, "noon", -1, 24, 99, 6.5, NaN, {}]) {
    assert.equal(normalizeRoomHour(bad, DEFAULT_ROOM_DOUBLE_HOUR), 12);
    assert.equal(normalizeRoomHour(bad, DEFAULT_ROOM_NEW_DAY_HOUR), 6);
  }
  assert.equal(normalizeRoomHour(0, 12), 0); // a real 0 is still a real hour
  assert.equal(normalizeRoomHour("14", 12), 14);
});

test("the check-in snapshot beats the live setting", () => {
  // The guarantee that stops an admin re-pricing a settled bill next March.
  const rule = resolveRoomDayRule({
    settings: { room_new_day_hour: 4, room_price_double_hour: 10 },
    stayNewDayHour: 6,
    stayDoubleHour: 12,
  });
  assert.deepEqual(rule, { newDayHour: 6, doubleHour: 12, shiftHours: 0 });
});

test("a stay with no snapshot follows the live setting", () => {
  // Which is what lets stays already in progress adopt the rule when it ships.
  const rule = resolveRoomDayRule({
    settings: { room_new_day_hour: 4, room_price_double_hour: 10 },
    stayNewDayHour: null,
    stayDoubleHour: null,
    shiftHours: 2,
  });
  assert.deepEqual(rule, { newDayHour: 4, doubleHour: 10, shiftHours: 2 });
});

test("no settings at all yields 6 AM / noon", () => {
  assert.deepEqual(resolveRoomDayRule({ settings: null }), {
    newDayHour: 6,
    doubleHour: 12,
    shiftHours: 0,
  });
  assert.deepEqual(resolveRoomDayRule({}), {
    newDayHour: 6,
    doubleHour: 12,
    shiftHours: 0,
  });
});

test("the two hours are independent — a hotel can run 4 AM / 11 AM", () => {
  const rule: RoomDayRule = { newDayHour: 4, doubleHour: 11, shiftHours: 0 };
  assert.equal(
    roomNightBoundary(npt("2026-08-14", 3), 1, rule).toISOString(),
    npt("2026-08-14", 11).toISOString()
  );
  assert.equal(
    roomNightBoundary(npt("2026-08-14", 5), 1, rule).toISOString(),
    npt("2026-08-15", 11).toISOString()
  );
});

// ── Closing hour on either side of midnight ──────────────────────────────────

test("closing at 2 AM keeps after-midnight sales on the night before", () => {
  const rule = businessDayRule({ business_closing_hour: 2 });
  assert.equal(businessDate(npt("2026-10-11", 1, 30), rule), "2026-10-10");
  assert.equal(businessDate(npt("2026-10-11", 2), rule), "2026-10-11");
});

test("closing at 10 PM sends later sales to tomorrow", () => {
  const rule = businessDayRule({ business_closing_hour: 22 });
  assert.equal(businessDate(npt("2026-10-11", 21, 59), rule), "2026-10-11");
  assert.equal(businessDate(npt("2026-10-11", 22), rule), "2026-10-12");
  assert.equal(businessDate(npt("2026-10-11", 9), rule), "2026-10-11");
  const { from, to } = businessDayBounds("2026-10-11", rule);
  assert.equal(from.toISOString(), npt("2026-10-10", 22).toISOString());
  assert.equal(to.toISOString(), npt("2026-10-11", 22).toISOString());
});

test("closing at 9 PM: This Month after 9 PM on the last day is already next month", () => {
  const rule = businessDayRule({ business_closing_hour: 21 });
  const { from } = businessPeriodBounds("month", rule, null, null, npt("2026-10-31", 21, 30));
  assert.equal(from.toISOString(), npt("2026-10-31", 21).toISOString());
});

// ── This Week: Sunday to Saturday ─────────────────────────────────────────────

test("This Week starts on Sunday, whichever day of the week it is", () => {
  const rule = businessDayRule({ business_closing_hour: 0 });
  // 27 Dec 2026 is a Sunday.
  for (const [day, sunday] of [
    ["2026-12-26", "2026-12-20"], // Saturday: last day of the week before
    ["2026-12-27", "2026-12-27"], // Sunday: a new week
    ["2026-12-29", "2026-12-27"],
    ["2027-01-02", "2026-12-27"], // Saturday, across the new year
    ["2027-01-03", "2027-01-03"],
  ]) {
    const now = npt(day, 12);
    const { from, to } = businessPeriodBounds("week", rule, null, null, now);
    assert.equal(from.toISOString(), npt(sunday, 0).toISOString(), day);
    assert.equal(to.toISOString(), businessDayBounds(day, rule).to.toISOString(), day);
    assert.equal(businessPeriodDateBounds("week", rule, now).from, sunday, day);
  }
});

test("Sunday 1 AM with a 3 AM close is still Saturday's week", () => {
  const rule = businessDayRule({ business_closing_hour: 3 });
  const week = (hh: number) =>
    businessPeriodBounds("week", rule, null, null, npt("2026-12-27", hh)).from.toISOString();
  assert.equal(week(1), npt("2026-12-20", 3).toISOString());
  assert.equal(week(3), npt("2026-12-27", 3).toISOString());
});

// ── Close today's business ────────────────────────────────────────────────────

test("an early close ends that day at the instant it was pressed", () => {
  const closedAt = npt("2026-10-11", 20, 5);
  const rule = businessDayRule({
    business_closing_hour: 22,
    business_early_closes: { "2026-10-11": closedAt.toISOString() },
  });
  assert.equal(businessDate(npt("2026-10-11", 20), rule), "2026-10-11");
  assert.equal(businessDate(npt("2026-10-11", 20, 5), rule), "2026-10-12");
  assert.equal(businessToday(rule, npt("2026-10-11", 20, 30)), "2026-10-12");

  const closed = businessDayBounds("2026-10-11", rule);
  assert.equal(closed.to.toISOString(), closedAt.toISOString());
  const next = businessDayBounds("2026-10-12", rule);
  assert.equal(next.from.toISOString(), closedAt.toISOString());
  // …and the day after it is back on the normal closing hour.
  assert.equal(next.to.toISOString(), npt("2026-10-12", 22).toISOString());
});

test("an early close works with a past-midnight closing hour too", () => {
  const closedAt = npt("2026-10-11", 23);
  const rule = businessDayRule({
    business_closing_hour: 3,
    business_early_closes: { "2026-10-11": closedAt.toISOString() },
  });
  assert.equal(businessDate(npt("2026-10-12", 1), rule), "2026-10-12");
  assert.equal(businessDate(npt("2026-10-12", 4), rule), "2026-10-12");
  assert.equal(businessDayBounds("2026-10-12", rule).to.toISOString(), npt("2026-10-13", 3).toISOString());
});

test("junk in the early-close map is ignored", () => {
  const rule = businessDayRule({
    business_closing_hour: 0,
    business_early_closes: { "2026-10-11": "nope", bad: "2026-10-11T00:00:00Z", x: 5 },
  });
  assert.deepEqual(rule.earlyCloses, {});
});

test("an early close stranded by a later closing-hour change is ignored", () => {
  // Closed at 8:05 PM under a midnight closing hour, then the hour moved to 6 PM:
  // 8:05 PM is now past the day's normal end, so the day just ends at 6 PM.
  const rule = businessDayRule({
    business_closing_hour: 18,
    business_early_closes: { "2026-10-11": npt("2026-10-11", 20, 5).toISOString() },
  });
  const bill = npt("2026-10-11", 19);
  const day = businessDate(bill, rule);
  const { from, to } = businessDayBounds(day, rule);
  assert.equal(day, "2026-10-12");
  assert.ok(bill >= from && bill < to, "the bill sits inside its own day's bounds");
});

// ── When "Close today's business" is allowed ─────────────────────────────────

test("5 PM closing: pressing Close at 6 PM is refused — the new day is an hour old", () => {
  const rule = businessDayRule({ business_closing_hour: 17 });
  const w = earlyCloseWindow(rule, npt("2026-10-11", 18));
  assert.equal(w.today, "2026-10-12"); // after 5 PM it is already tomorrow's day
  assert.equal(w.canClose, false);
  // Closable once it has been open six hours: 11 PM.
  assert.equal(w.closableFrom.toISOString(), npt("2026-10-11", 23).toISOString());
});

test("10 PM closing: closing early at 8 PM is allowed", () => {
  const rule = businessDayRule({ business_closing_hour: 22 });
  const w = earlyCloseWindow(rule, npt("2026-10-11", 20));
  assert.equal(w.today, "2026-10-11");
  assert.equal(w.canClose, true);
});

test("2 AM closing, closed at 10 PM: no second close until the new day is six hours old", () => {
  const rule = businessDayRule({
    business_closing_hour: 2,
    business_early_closes: { "2026-10-11": npt("2026-10-11", 22).toISOString() },
  });
  const soon = earlyCloseWindow(rule, npt("2026-10-11", 22, 5));
  assert.equal(soon.today, "2026-10-12");
  assert.equal(soon.canClose, false);
  assert.equal(soon.canReopen, true);
  // 4 AM: six hours in, and past the normal 2 AM start.
  const later = earlyCloseWindow(rule, npt("2026-10-12", 4));
  assert.equal(later.canClose, true);
  assert.equal(later.canReopen, false); // Saturday's normal end (2 AM) has passed
});
