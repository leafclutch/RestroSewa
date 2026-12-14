# Plan — Superadmin usage analytics (per-restaurant activity + server load)

**Status:** agreed in brainstorming 2026-12-09, NOT started. Scheduled to start 2026-12-10.
When work begins, move the in-flight state into `current-task.md` (its current contents are the
old August unit-wise-cancellation task — check whether its "production migrations pending" note is
still true before overwriting it; archive to `completed.md` if done).

## Why (owner's words, paraphrased)
See **which restaurants actively use the system**, **which have more footfall**, and **which load
our server** — so we can **charge them accordingly** and **keep the server running smoothly**.

## Decisions already made (do not re-ask)
1. **Footfall = activity counts, NOT head counts.** No "number of guests" field for tables.
   Track: tables opened, bills made, customers using QR ordering, "and so on".
2. **"Server RAM per restaurant" cannot be measured** — all restaurants share one Node process on
   the VPS (Coolify, OVHcloud). Fair stand-ins: **number of requests per restaurant** (+ server
   time if feasible, see Open item A). Explained to and accepted by the owner.
3. **Activity metrics come from existing data** → history works back to day one.
   **Server-load metrics are new tracking** → only count from deploy day onward.
4. Charts: add **Recharts** (no chart library installed yet). Load the `dataviz` skill before
   writing any chart code.
5. Days are **Asia/Kathmandu** days (`APP_TIME_ZONE` in `lib/format-time.ts`), never UTC days.

## Part 1 — Activity metrics (existing data, no new tracking)

Per restaurant, per day:

| Metric | Source |
|---|---|
| Tables opened | `sessions` where `type='table'`, by `opened_at` |
| Walk-ins opened | `sessions` walk-in type (see `20260716160000_walk_in_slots.sql`) |
| Bills made | `payments` count, by payment time |
| Sales amount | `payments.total_amount` (exclude reversed/voided if such a flag exists — check) |
| **QR sessions** | sessions having ≥1 `session_orders` row with `created_by IS NULL` (guest QR orders insert `created_by: null`, `app/actions/customer.ts:185`; staff orders always set it) |
| QR share % | QR sessions ÷ (tables + walk-ins opened) |
| Items ordered | `session_order_items.active_quantity` sum (NOT `quantity` — cancelled units must not count) |
| Room check-ins | `room_stays` by check-in time — hotel types only (`hasRooms(normalizeBusinessType(type))`) |
| Last activity | max of latest session `opened_at` / payment time |

⚠️ Verify before trusting `created_by IS NULL` = QR: grep every `.from("session_orders").insert`
and confirm no staff/system path inserts with a null `created_by` (room-service via QR is fine —
it is still the guest ordering by QR).

**Implementation:** one SQL function (service_role only), e.g.
`superadmin_activity(p_from date, p_to date, p_restaurant uuid default null)` returning one row per
restaurant per day. Aggregating in SQL, not in JS, because PostgREST can't aggregate across
restaurants and the row counts are large. Check indexes exist for `(restaurant_id, opened_at)` on
sessions and the payment-time column on payments; add them in the migration if missing.

## Part 2 — Server load (new tracking)

### Where to count (important — the obvious place is wrong)
- **NOT in `proxy.ts`.** Its matcher deliberately excludes `api` and `c/` (guest QR pages), and it
  only knows the auth user id, not the restaurant. It also returns before the page renders, so it
  can't time the work.
- **Count where the restaurant is already resolved:**
  - Staff/admin: `getCurrentStaff()` in `lib/auth/current-user.ts:135` — it is React `cache()`d,
    so it runs once per request (page render or server action) and knows `restaurant_id`.
  - Guests (QR): the customer actions in `app/actions/customer.ts` (`ensureCustomerSession`,
    `submitCustomerOrder`, `getCustomerOrderFeed`, `getCustomerActivationState`, …) and the
    `/c/[slug]` page — they resolve the restaurant from the slug/session.
  - `/api/realtime` (SSE) and `/api/floor`: count connections opened, per restaurant, as a separate
    "live connections" figure — an open SSE stream is a long-lived load, not one request.
- Record a **kind** per hit: `staff` | `admin` | `guest` | `realtime`, so the superadmin sees
  whether load is staff usage or customer QR traffic.

### How to store (cheap by design)
- In-memory counter in the Node process: `Map<restaurantId|hour|kind, {count, ms}>`.
- Flush every **60 s** with ONE upsert (`on conflict … do update set count = count + excluded.count`)
  into a new table, e.g. `restaurant_usage_hourly (restaurant_id, hour timestamptz, kind text,
  requests int, server_ms bigint, primary key (restaurant_id, hour, kind))`. RLS on, service_role
  only, `on delete cascade` from restaurants.
- Never `await` the counter on the request path; a failed flush logs and drops — analytics must
  never slow or break a till.
- Losing up to 60 s of counts on a container restart is accepted.
- Retention: hourly rows are tiny (restaurants × 24 × kinds per day); no pruning needed for now.

### Open item A — server time
Request COUNT is solid. Per-request server TIME is not free: nothing wraps a whole render/action.
Options to decide tomorrow (recommend starting with counts only, then add time if cheap):
- Time server actions via a small wrapper used by the heavy actions (pos, rooms, analytics).
- Or `instrumentation.ts` + AsyncLocalStorage to time whole requests — check it works with the
  Next version in use (`next: latest`) before committing to it.
If time is added later, the `server_ms` column is already there.

### Open item B — VPS totals
Per-restaurant share is only meaningful next to the box's total. Optional: show total requests
across all restaurants and each restaurant's **% share**; actual RAM/CPU stays in Coolify.

## Part 3 — Screens

### Superadmin dashboard (`app/(superadmin)/superadmin/dashboard/page.tsx`)
Add a **"Usage" ranking table** above/beside the restaurant cards:
- Columns: Restaurant · Tables opened · Bills · QR sessions (and QR %) · Sales · Requests ·
  Server share % · Last active.
- Period switch: **Today / 7 days / 30 days**. Sortable by any column.
- Highlight inactive restaurants (no activity in N days) — the "who isn't using it" view.

### Restaurant detail (`app/(superadmin)/superadmin/restaurants/[id]/page.tsx`)
New **Analytics** section (page is `max-w-2xl` today — widen or give the section full width):
- Daily bars: tables opened / bills / QR sessions.
- Line: requests per day (split by kind: staff / admin / guest).
- Small stat tiles for the selected period: tables, bills, QR %, sales, items, check-ins
  (hotels), last active.
- Same Today / 7 / 30 day switch.

## Build order (suggested tasks)
1. Migration: `superadmin_activity` SQL function (+ any missing indexes). Unit-test the pure
   date-range helper (Kathmandu day bounds) with `node --test`.
2. Server action(s) in a new `app/actions/superadmin-analytics.ts`, guarded by
   `requireSuperAdmin()`.
3. Dashboard ranking table (activity columns only) — usable on its own.
4. `npm i recharts`; restaurant detail Analytics section (activity charts).
5. Migration: `restaurant_usage_hourly`. `lib/usage/counter.ts` (buffer + 60 s flush), unit-test
   the buffering/merge logic.
6. Hook the counter into `getCurrentStaff`, the customer actions/page, and the realtime routes.
7. Add Requests / Server share columns + requests chart.
8. Verify: `npx tsc --noEmit -p .`, `npm test`, `npm run build`; check counts on dev by clicking
   around as staff and as a QR guest and reading the table.
9. Migrations to dev first; **prod (`.env.hrestrosewa`) only when the owner says so.**

## Working rules for this task
- Owner commits themselves — end each finished step with grouped `git add` commands + message;
  no Claude attribution lines.
- Ask targeted questions instead of re-guessing when feedback is vague.
