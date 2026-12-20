import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// Unambiguous alphabet for human-typed 10-minute pairing codes (no 0/O, 1/I/L).
const PAIRING_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export const PAIRING_TTL_MS = 10 * 60 * 1000;

export function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export function safeHashEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Generate a high-entropy bearer token for a Print Agent (`rs_pa_<64 hex>`). */
export function generateAgentToken(): { raw: string; hash: string; prefix: string } {
  const hex = randomBytes(32).toString("hex");
  const raw = `rs_pa_${hex}`;
  return {
    raw,
    hash: sha256Hex(raw),
    prefix: raw.slice(0, 14),
  };
}

export function normalizePairingCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Generate a human-readable one-time pairing code (`HRS-XXXX-XXXX`, 10-min TTL). */
export function generatePairingCode(nowMs = Date.now()): {
  displayCode: string;
  normalized: string;
  hash: string;
  expiresAt: string;
} {
  const bytes = randomBytes(8);
  let chars = "";
  for (let i = 0; i < 8; i++) {
    chars += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  const displayCode = `HRS-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
  const normalized = normalizePairingCode(displayCode);
  return {
    displayCode,
    normalized,
    hash: sha256Hex(normalized),
    expiresAt: new Date(nowMs + PAIRING_TTL_MS).toISOString(),
  };
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const m = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  return m ? m[1] : null;
}
