// Rules for what a guest may send from the QR menu ("Report a problem") and what an
// admin may save as the Google review link. Pure — no imports — so node --test can run it
// and the server action, the settings action and the form share one definition.

export const REPORT_LIMITS = { message: 1000, name: 80, phone: 20, perHour: 3 } as const;

export type ReportInput = { message: string; name: string | null; phone: string | null };

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Trimmed text, `null` for missing/blank, `undefined` for a non-string (refused). */
function text(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t === "" ? null : t;
}

export function parseReportInput(raw: { message?: unknown; name?: unknown; phone?: unknown }): Result<ReportInput> {
  const message = text(raw.message);
  const name = text(raw.name);
  const phone = text(raw.phone);

  if (!message) return { ok: false, error: "Please describe the problem." };
  if (message.length > REPORT_LIMITS.message)
    return { ok: false, error: `Please keep it under ${REPORT_LIMITS.message} characters.` };
  if (name === undefined || (name && name.length > REPORT_LIMITS.name))
    return { ok: false, error: `Name must be ${REPORT_LIMITS.name} characters or fewer.` };
  if (phone === undefined || (phone && !/^[0-9+\-\s()]+$/.test(phone)))
    return { ok: false, error: "Phone number can only contain digits, spaces, + and -." };
  if (phone && phone.length > REPORT_LIMITS.phone)
    return { ok: false, error: `Phone number must be ${REPORT_LIMITS.phone} characters or fewer.` };

  return { ok: true, value: { message, name, phone } };
}

const REVIEW_URL_MAX = 500;

/** The admin's Google review link: a full http(s) URL, or null to clear it. */
export function normalizeReviewUrl(raw: unknown): Result<string | null> {
  const v = text(raw);
  if (v === null) return { ok: true, value: null };
  if (v === undefined) return { ok: false, error: "The link must start with https://" };
  if (v.length > REVIEW_URL_MAX) return { ok: false, error: `The link must be ${REVIEW_URL_MAX} characters or fewer.` };

  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return { ok: false, error: "The link must start with https://" };
  }
  // Only web links: a `javascript:` URL here would run on every guest's phone.
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return { ok: false, error: "The link must start with https://" };
  return { ok: true, value: v };
}
