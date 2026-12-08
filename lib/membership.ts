import { resolveDiscount, formatPercent } from "./billing/discount.ts";

export type MembershipStatus = "pending" | "active" | "suspended" | "rejected";

/** Digits only; a leading Nepal country code (977) is dropped when 10 digits remain. */
export function normalizePhone(raw: string): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length === 13 && digits.startsWith("977") ? digits.slice(3) : digits;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateApplication(input: { name: string; phone: string; email: string }): string | null {
  if (!input.name?.trim()) return "Name is required.";
  if (!normalizePhone(input.phone)) return "Phone number is required.";
  if (!EMAIL_RE.test(input.email?.trim() ?? "")) return "Enter a valid email address.";
  return null;
}

/** Empty -> null (no date). Otherwise a real YYYY-MM-DD date that is not in the future, else undefined. */
export function parseDateOfBirth(raw: string, today: Date = new Date()): string | null | undefined {
  const v = (raw ?? "").trim();
  if (!v) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return undefined;
  if (v > today.toISOString().slice(0, 10)) return undefined;
  return v;
}

export function applicationOutcome(
  existing: MembershipStatus | null,
  autoAccept: boolean,
  byManager: boolean,
): { action: "create" | "reopen" | "none"; status: MembershipStatus | null } {
  if (existing === null || existing === "rejected") {
    return {
      action: existing === null ? "create" : "reopen",
      status: autoAccept || byManager ? "active" : "pending",
    };
  }
  return { action: "none", status: existing };
}

export function membershipDiscount(base: number, percent: number): number {
  return resolveDiscount(String(percent), "percent", base);
}

export function resolveMembershipDiscount(
  m: { status: MembershipStatus; restaurant_id: string } | null,
  ctx: { restaurantId: string; enabled: boolean; percent: number; base: number },
): { ok: true; discount: number } | { ok: false; error: string } {
  if (!ctx.enabled) return { ok: false, error: "Membership is not enabled." };
  if (!m || m.restaurant_id !== ctx.restaurantId) return { ok: false, error: "Member not found." };
  if (m.status !== "active") return { ok: false, error: "Membership is not active." };
  return { ok: true, discount: membershipDiscount(ctx.base, ctx.percent) };
}

/**
 * The printed bill line for a member's discount, e.g. "Discount 10%". The bill prints
 * "(Membership discount)" on a small line underneath — together they were too wide for the paper.
 * `base` is what the member percent was taken OF: the bill subtotal for a table / walk-in
 * bill, the food & drinks total for a room bill (never the whole folio).
 */
export function membershipDiscountLabel(discount: number, base: number): string {
  return `Discount ${formatPercent(discount, base)}`;
}
