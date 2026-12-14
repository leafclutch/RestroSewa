# Guest "Review us" + "Report a problem" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Google-review link set in admin Settings, plus guest problem reports from the QR info card that reach admins as a red sidebar count, a push alert and a Reports page.

**Architecture:** Review link lives in `restaurants.settings.google_review_url` (jsonb, no migration). Reports get a new `guest_reports` table (service_role only, realtime trigger on topic `"reports"`), written by one guest server action and read and resolved by admin-only actions. Badge, push and realtime are copied from the membership-request pattern.

**Tech Stack:** Next.js App Router server actions, Supabase/PostgREST (service client), Postgres migration via `scripts/migrate.mjs`, `node --test` for pure logic.

**Spec:** `docs/superpowers/specs/2026-12-14-guest-reports-design.md`

## Global Constraints
- Complaint 1–1000 chars (trimmed); name optional ≤ 80; phone optional ≤ 20, only `0-9 + - space ( )`.
- Review URL must start with `http://` or `https://`, ≤ 500 chars. Empty means cleared, and the button is hidden.
- Rate limit: at most **3** reports per table/room per **60 minutes**.
- Reports only with a table or room context. Restaurant must be `is_active`.
- Times are shown in Asia/Kathmandu (use the existing `lib/format-time.ts` helpers).
- Admin role only (`restaurant_admin`) for the Reports page, badge and push.
- `lib/*.ts` files imported by tests use **relative** imports with `.ts` extensions (node --test can't resolve `@/`).
- Owner commits. **Do not run git commit / push.** Each task ends with the `git add` + message for the owner.
- Migrations: DEV only (`node scripts/migrate.mjs up`). Never `--prod`.

## Review Focus
1. **A guest who resubmits by double-tapping "Send":** must not create 2 reports. Disable the button while pending (Task 5) and count toward the rate limit (Task 4 test).
2. **A table deleted or renamed after a report:** the report still shows "Table 5". `location_label` is a snapshot (Task 2 column, Task 4 sets it).
3. **A review URL pasted with spaces, or without https (`g.page/r/...`):** the URL is trimmed and missing-scheme input is refused with a clear message, never saved broken (Task 1 tests).
4. **A table id from ANOTHER restaurant sent by a tampered client:** refused (Task 4 check that the table/room belongs to the restaurant).
5. **A paused restaurant:** report refused and the Review button still harmless (Task 4 uses `restaurantIsLive`).

---

### Task 1: Pure validation helpers

**Files:**
- Create: `lib/guest-reports.ts`
- Test: `lib/guest-reports.test.ts`

**Interfaces:**
- Produces:
  - `export const REPORT_LIMITS = { message: 1000, name: 80, phone: 20, perHour: 3 } as const`
  - `export type ReportInput = { message: string; name: string | null; phone: string | null }`
  - `export function parseReportInput(raw: { message?: unknown; name?: unknown; phone?: unknown }): { ok: true; value: ReportInput } | { ok: false; error: string }`. Trims all; empty name/phone become `null`.
  - `export function normalizeReviewUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string }`. Trims; `""` gives `{ok:true, value:null}`.

- [ ] **Step 1: Write failing tests** in `lib/guest-reports.test.ts` (`import { ... } from "./guest-reports.ts"`):
  - `parseReportInput({message:"  Cold soup  "})` → `{ok:true, value:{message:"Cold soup", name:null, phone:null}}`
  - empty / whitespace message → `ok:false`, error `"Please describe the problem."`
  - 1001-char message → `ok:false`; exactly 1000 → ok
  - `name:"  "` → `name:null`; 81-char name → `ok:false`
  - `phone:"+977 98-1234 5678"` → ok; `phone:"abc"` → `ok:false`, error `"Phone number can only contain digits, spaces, + and -."`
  - `normalizeReviewUrl("  https://g.page/r/abc/review ")` → `{ok:true, value:"https://g.page/r/abc/review"}`
  - `normalizeReviewUrl("")` → `{ok:true, value:null}`
  - `normalizeReviewUrl("g.page/r/abc")` → `ok:false`, error `"The link must start with https://"`
  - `normalizeReviewUrl("javascript:alert(1)")` → `ok:false`
- [ ] **Step 2:** `node --test lib/guest-reports.test.ts`, expect FAIL (module missing).
- [ ] **Step 3:** Implement both functions. Use `new URL()` plus a protocol check of `http:`/`https:` for the URL.
- [ ] **Step 4:** `node --test lib/guest-reports.test.ts`, expect all PASS. Then `npm test`: all pass.
- [ ] **Step 5: Hand-off:** `git add lib/guest-reports.ts lib/guest-reports.test.ts` · "Adds validation for guest reports and the Google review link"

### Task 2: `guest_reports` table (DEV)

**Files:**
- Create: `supabase/migrations/20261214000000_guest_reports.sql`

**Interfaces:**
- Produces table `public.guest_reports`:
  `id uuid pk default gen_random_uuid()`, `restaurant_id uuid not null → restaurants on delete cascade`,
  `table_id uuid → restaurant_tables on delete set null`, `room_id uuid → rooms on delete set null`,
  `location_label text not null`, `message text not null check (char_length(message) between 1 and 1000)`,
  `name text check (name is null or char_length(name) <= 80)`, `phone text check (phone is null or char_length(phone) <= 20)`,
  `status text not null default 'new' check (status in ('new','resolved'))`,
  `resolved_by uuid → restaurant_users on delete set null`, `resolved_at timestamptz`,
  `created_at timestamptz not null default now()`.
  Index `(restaurant_id, status, created_at desc)`. Index `(table_id, created_at)` and `(room_id, created_at)` for the rate limit.
  RLS enabled; `grant all … to service_role` only (copy `20261209000000_memberships.sql`).
  Trigger `rs_ev_guest_reports AFTER INSERT OR UPDATE OR DELETE … EXECUTE FUNCTION rs_notify_change('reports')`.

- [ ] **Step 1:** Write the migration (idempotent: `create table if not exists`, `drop trigger if exists`).
- [ ] **Step 2:** `node scripts/migrate.mjs up`. Expect `applied 1 migration(s)`, target DEV.
- [ ] **Step 3: Verify:** REST `GET /rest/v1/guest_reports?select=id&limit=1` returns 200 with the service key and 401 with the anon key.
- [ ] **Step 4: Hand-off:** `git add supabase/migrations/20261214000000_guest_reports.sql` · "Adds the guest_reports table"

### Task 3: Google review link setting

**Files:**
- Modify: `app/actions/settings.ts` (beside `getCurrencySetting` / `updateCurrencySetting`)
- Create: `app/(admin)/admin/settings/_components/review-link-client.tsx`
- Modify: `app/(admin)/admin/settings/page.tsx` (render after `<CurrencyClient>`)

**Interfaces:**
- Consumes: `normalizeReviewUrl` (Task 1).
- Produces: `getReviewLinkSetting(): Promise<string | null>` and `updateReviewLinkSetting(prev: ActionResult, formData: FormData): Promise<ActionResult>` (field `review_url`), with the same auth, jsonb merge and revalidation as `updateCurrencySetting`. The customer page reads `settings.google_review_url` directly.

- [ ] **Step 1:** Implement both actions. Write `settings.google_review_url` with a jsonb merge that never drops other keys (follow how `updateCurrencySetting` writes `currency`). On `ok:false` return `{ error }`.
- [ ] **Step 2:** `ReviewLinkClient({ url }: { url: string | null })`, modelled on `currency-client.tsx`:
  - Star icon and title "Google review link".
  - Help text: "Guests see a 'Review us' button on the QR menu that opens this link. Leave empty to hide it."
  - One `type="url"` input, a Save button, and saved/error states.
  - A "Test link" anchor (new tab) when a link is saved.
- [ ] **Step 3:** `npx tsc --noEmit -p .` must be clean. In dev, save a link, reload and see it persisted. Save garbage and see the error. Clear it and confirm the setting becomes null (check the DEV row via REST).
- [ ] **Step 4: Hand-off:** `git add app/actions/settings.ts "app/(admin)/admin/settings/_components/review-link-client.tsx" "app/(admin)/admin/settings/page.tsx"` · "Adds a Google review link setting for the QR menu"

### Task 4: Guest submit action + admin push

**Files:**
- Modify: `app/actions/customer.ts`
- Modify: `lib/push/send.ts`, `lib/push/categories.ts`

**Interfaces:**
- Consumes: `parseReportInput`, `REPORT_LIMITS` (Task 1); `guest_reports` (Task 2); the existing `restaurantIsLive(service, id)` in customer.ts.
- Produces:
  - `export async function submitGuestReport(restaurantId: string, tableId: string | null, roomId: string | null, raw: { message: string; name?: string; phone?: string }): Promise<{ error?: string }>`
  - `export async function notifyGuestReport(restaurantId: string, report: { location: string; message: string }): Promise<void>`. Never throws.
  - Category `reports: "Guest reports"` in `NOTIFICATION_CATEGORIES`; `guest_report: "reports"` in `CATEGORY_OF`.

- [ ] **Step 1:** `submitGuestReport` checks, in this order:
  1. Parse the input (return its error).
  2. Exactly one of tableId/roomId, else `"Scan the QR on your table to send a report."`
  3. `restaurantIsLive`, else the existing `PAUSED` text.
  4. Load the table (`restaurant_tables.number`) or room (`rooms.number`) **where `restaurant_id = restaurantId`**. Not found gives `"Invalid table."`
  5. Count rows for that table/room with `created_at > now - 60 min`. If `>= REPORT_LIMITS.perHour`, return `"You've sent several reports already — staff have been told. Please speak to a staff member."`
  6. Insert with `location_label` = `Table ${number}` / `Room ${number}`.
  7. `afterResponse(() => notifyGuestReport(restaurantId, { location, message }))`.
- [ ] **Step 2:** `notifyGuestReport`, modelled on `notifyMembershipRequest`:
  - Recipients are active admins only (`role === 'restaurant_admin'`), after `dropMuted(…, "reports")`.
  - Payload: `title: "New guest report"`, `body: "${location}: ${message truncated to 80 chars}"`, `tag: guest-report-${restaurantId}`, `url: "/admin/reports"`.
- [ ] **Step 3: Verify on DEV** with a throwaway script calling the action logic through the service key (or via the UI in Task 5):
  - A valid report inserts a row with the right label.
  - The 4th report within an hour is refused.
  - A table id from another restaurant is refused.
  - Delete the test rows afterwards.
- [ ] **Step 4:** `npx tsc --noEmit -p .` clean, and `npm test` passes.
- [ ] **Step 5: Hand-off:** `git add app/actions/customer.ts lib/push/send.ts lib/push/categories.ts` · "Lets guests send a problem report and alerts admins"

### Task 5: QR info card buttons + report sheet

**Files:**
- Modify: `app/(customer)/c/[slug]/page.tsx` (pass `googleReviewUrl={restaurant.settings?.google_review_url ?? null}`)
- Modify: `app/(customer)/c/[slug]/_components/customer-menu.tsx` (`InfoSheet` + new `ReportSheet`, and the prop through `CustomerMenu`)

**Interfaces:**
- Consumes: `submitGuestReport` (Task 4); `REPORT_LIMITS` (Task 1) for `maxLength`.
- Produces: `InfoSheet` gains `reviewUrl: string | null` and `onReport: (() => void) | null` (null means there's no table/room, so the button is hidden).

- [ ] **Step 1:** In `InfoSheet`, under "Request bill", add two rows in the same button style:
  - **"Review us"** (`Star` icon, amber-soft tile) as an `<a href target="_blank" rel="noopener noreferrer">`, only when `reviewUrl`.
  - **"Report a problem"** (`Flag` icon, danger-soft tile `var(--c-danger-bg)`/`var(--c-danger)`), only when `onReport`.
- [ ] **Step 2:** `ReportSheet({ open, onClose, restaurantId, tableId, roomId })` uses the existing `Sheet`/`SheetHeader`:
  - Title "Report a problem".
  - Textarea "What went wrong?" (required, maxLength 1000, with a counter).
  - "Your name (optional)" and "Phone (optional)" (`type="tel"`).
  - Send button disabled while pending or while the message is empty.
  - Shows the server error inline; on success the sheet body becomes "Thanks — the manager has been notified." with a Close button.
  - Form state resets when the sheet reopens.
- [ ] **Step 3:** Wire it up in `CustomerMenu`: `showReport` state. The info sheet's `onReport` closes the info sheet and opens the report sheet, and is `null` when neither `tableId` nor `roomId`.
- [ ] **Step 4: Verify in a browser on DEV** at 390 px, light and dark:
  - Both buttons render.
  - Review opens the link.
  - A report submits and shows the thanks state.
  - With no link set, Review is hidden.
  - The plain `/c/<slug>` link (no table) shows no Report button.
- [ ] **Step 5: Hand-off:** `git add "app/(customer)/c/[slug]/page.tsx" "app/(customer)/c/[slug]/_components/customer-menu.tsx"` · "Adds 'Review us' and 'Report a problem' to the QR info card"

### Task 6: Admin Reports page, sidebar item, red count, live updates

**Files:**
- Create: `app/actions/guest-reports.ts`
- Create: `app/(admin)/admin/reports/page.tsx`, `app/(admin)/admin/reports/_components/reports-client.tsx`
- Modify: `app/(admin)/admin/_components/admin-sidebar.tsx` (item after Membership, prop `reportsNew`)
- Modify: `app/(admin)/layout.tsx` (count `status='new'`, pass `reportsNew`, `<RealtimeRefresh topics={["reports"]} />` for admins)
- Modify: `lib/realtime/bus.ts`, `lib/realtime/use-realtime.ts` (add `"reports"` to `Topic`)

**Interfaces:**
- Consumes: `guest_reports` (Task 2).
- Produces:
  - `export type GuestReportRow = { id: string; created_at: string; location_label: string; message: string; name: string | null; phone: string | null; status: "new" | "resolved"; resolved_at: string | null; resolved_by_name: string | null }`
  - `export async function listGuestReports(status: "new" | "resolved"): Promise<GuestReportRow[]>`. Admin only (`requireRestaurantAdmin`), newest first, limit 200.
  - `export async function setGuestReportStatus(id: string, status: "new" | "resolved"): Promise<{ error: string } | null>`. Admin only, scoped by `restaurant_id`. Sets or clears `resolved_by`/`resolved_at`. Revalidates `/admin/reports` and the layout.

- [ ] **Step 1:** Implement the actions. The resolver name comes from an embed of `restaurant_users.display_name` via the `resolved_by` FK.
- [ ] **Step 2:** Page `/admin/reports?tab=new|resolved`:
  - Server component, guarded by `requireRestaurantAdmin`, with `<RealtimeRefresh topics={["reports"]} />`.
  - Each card shows:
    - the date and time in Kathmandu, as "14 Dec 2026, 7:42 PM";
    - the location as a chip;
    - the message, with line breaks kept;
    - the name, if given;
    - the phone, if given, as a `tel:` link;
    - a **Mark resolved** / **Reopen** button.
  - Empty states: "No new reports" and "Nothing resolved yet".
  - Responsive: one column on phones, cards with a max width on desktop.
- [ ] **Step 3:** Sidebar:
  - `{ label: "Reports", href: "/admin/reports", icon: MessageSquareWarning }` after Membership.
  - Admins only. It shows whenever `role === "restaurant_admin"`, independent of `membershipEnabled`.
  - Badge = `reportsNew`, mirroring `membershipPending`, including the phone drawer flag.
- [ ] **Step 4: Verify on DEV:**
  - Submit a report from the QR page. The admin sidebar shows **1** without a reload (realtime).
  - Mark it resolved. The count drops to 0 and the report moves to the Resolved tab.
  - A staff (non-admin) login doesn't see the item, and `/admin/reports` redirects.
- [ ] **Step 5:** `npx tsc --noEmit -p .`, `npm test`, `npm run build`: all clean.
- [ ] **Step 6: Hand-off:** `git add app/actions/guest-reports.ts "app/(admin)/admin/reports" "app/(admin)/admin/_components/admin-sidebar.tsx" "app/(admin)/layout.tsx" lib/realtime/bus.ts lib/realtime/use-realtime.ts` · "Adds the admin Reports page with a red count for new guest reports"

### Task 7: Wrap-up
- [ ] Remove all DEV test reports.
- [ ] Update `memory-bank/current-task.md` (feature, migration DEV-only, prod pending owner's go).
- [ ] Give the owner the full grouped commit list. Don't commit, push or migrate prod.
