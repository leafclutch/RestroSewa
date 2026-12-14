import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReportInput, normalizeReviewUrl, REPORT_LIMITS } from "./guest-reports.ts";

// What a guest can send from the QR menu, and what an admin can save as the review link.
// The server trusts nothing from the phone, so these are the rules, tested directly.

test("a report is trimmed and blank name/phone become null", () => {
  assert.deepEqual(parseReportInput({ message: "  Cold soup  " }), {
    ok: true,
    value: { message: "Cold soup", name: null, phone: null },
  });
  assert.deepEqual(parseReportInput({ message: "Late", name: "  ", phone: "" }), {
    ok: true,
    value: { message: "Late", name: null, phone: null },
  });
});

test("a report needs a message", () => {
  assert.deepEqual(parseReportInput({ message: "   " }), { ok: false, error: "Please describe the problem." });
  assert.deepEqual(parseReportInput({}), { ok: false, error: "Please describe the problem." });
});

test("the message is capped at 1000 characters", () => {
  assert.equal(REPORT_LIMITS.message, 1000);
  assert.equal(parseReportInput({ message: "x".repeat(1000) }).ok, true);
  assert.equal(parseReportInput({ message: "x".repeat(1001) }).ok, false);
});

test("the name is capped at 80 characters", () => {
  assert.equal(parseReportInput({ message: "m", name: "n".repeat(80) }).ok, true);
  assert.equal(parseReportInput({ message: "m", name: "n".repeat(81) }).ok, false);
});

test("a phone may hold digits, spaces, + - and brackets only", () => {
  const ok = parseReportInput({ message: "m", phone: "+977 98-1234 5678" });
  assert.deepEqual(ok, { ok: true, value: { message: "m", name: null, phone: "+977 98-1234 5678" } });
  assert.equal(parseReportInput({ message: "m", phone: "(01) 4-123456" }).ok, true);
  assert.deepEqual(parseReportInput({ message: "m", phone: "abc" }), {
    ok: false,
    error: "Phone number can only contain digits, spaces, + and -.",
  });
  assert.equal(parseReportInput({ message: "m", phone: "1".repeat(21) }).ok, false);
});

test("non-string input is refused, not coerced", () => {
  assert.equal(parseReportInput({ message: 42 as unknown }).ok, false);
});

test("the rate limit is 3 reports per hour", () => {
  assert.equal(REPORT_LIMITS.perHour, 3);
});

test("a review link is trimmed", () => {
  assert.deepEqual(normalizeReviewUrl("  https://g.page/r/abc/review "), {
    ok: true,
    value: "https://g.page/r/abc/review",
  });
});

test("an empty review link clears it", () => {
  assert.deepEqual(normalizeReviewUrl(""), { ok: true, value: null });
  assert.deepEqual(normalizeReviewUrl("   "), { ok: true, value: null });
  assert.deepEqual(normalizeReviewUrl(null), { ok: true, value: null });
});

test("a review link must be a full http(s) URL", () => {
  assert.deepEqual(normalizeReviewUrl("g.page/r/abc"), { ok: false, error: "The link must start with https://" });
  assert.equal(normalizeReviewUrl("javascript:alert(1)").ok, false);
  assert.equal(normalizeReviewUrl("ftp://example.com").ok, false);
  assert.equal(normalizeReviewUrl("http://example.com/review").ok, true);
});

test("a review link is capped at 500 characters", () => {
  assert.equal(normalizeReviewUrl("https://x.co/" + "a".repeat(500)).ok, false);
});
