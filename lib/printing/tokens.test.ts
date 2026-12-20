import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractBearerToken,
  generateAgentToken,
  generatePairingCode,
  normalizePairingCode,
  safeHashEqual,
  sha256Hex,
} from "./tokens.ts";

test("generateAgentToken produces rs_pa_ prefixed high-entropy token and matching SHA-256 hash", () => {
  const t1 = generateAgentToken();
  const t2 = generateAgentToken();
  assert.ok(t1.raw.startsWith("rs_pa_"));
  assert.equal(t1.raw.length, 6 + 64);
  assert.equal(t1.hash, sha256Hex(t1.raw));
  assert.equal(t1.prefix, t1.raw.slice(0, 14));
  assert.notEqual(t1.raw, t2.raw);
  assert.equal(safeHashEqual(t1.hash, sha256Hex(t1.raw)), true);
  assert.equal(safeHashEqual(t1.hash, t2.hash), false);
});

test("generatePairingCode produces unambiguous HRS-XXXX-XXXX code normalizing hyphens/case", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");
  const p = generatePairingCode(now);
  assert.match(p.displayCode, /^HRS-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
  assert.equal(normalizePairingCode(p.displayCode.toLowerCase().replace(/-/g, " ")), p.normalized);
  assert.equal(p.hash, sha256Hex(p.normalized));
  assert.equal(Date.parse(p.expiresAt) - now, 10 * 60 * 1000);
});

test("extractBearerToken parses case-insensitive Bearer headers cleanly", () => {
  assert.equal(extractBearerToken("Bearer rs_pa_abc123"), "rs_pa_abc123");
  assert.equal(extractBearerToken("bearer rs_pa_abc123"), "rs_pa_abc123");
  assert.equal(extractBearerToken("Basic abc"), null);
  assert.equal(extractBearerToken(null), null);
});
