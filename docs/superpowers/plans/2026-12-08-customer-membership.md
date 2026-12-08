# Customer Membership Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per-restaurant lifetime customer memberships: cashier applies a member's % discount at payment by phone number (discount PIN still required), cashier can submit applications, admin manages members/requests and the %/accept-mode.

**Architecture:** One `memberships` table (status `pending|active|suspended|rejected`, unique per restaurant+phone). Pure rules in `lib/membership.ts` (unit-tested). Server actions in `app/actions/membership.ts`. The two checkout actions (`closeSessionWithPayment`, `checkOutRoom`) re-derive the membership discount server-side and stamp `payments.membership_id` after the existing write. One shared client component renders the management UI for both `/admin/membership` and the staff dashboard section.

**Tech Stack:** Next.js App Router server actions, Supabase (service-role client, RLS on/no policies), `node --test` for `lib/**/*.test.ts`, `scripts/migrate.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-08-customer-membership-design.md` (read it — decisions 1–15 are binding).

## Global Constraints

- Feature switch: `restaurants.membership_enabled boolean NOT NULL DEFAULT false`. When false: no sidebar item, no payment-screen buttons, no permission row, every membership action refuses.
- Default percent `10`; valid range `0 < p ≤ 100`.
- Required: name, phone, email. Optional: address, date_of_birth, notes.
- Membership ID = phone, normalized with ONE helper (`normalizePhone`), used on write AND lookup.
- Membership discount ALWAYS requires the discount PIN (`verify_discount_pin`). No PIN configured ⇒ membership discounts off.
- Applying a membership / submitting an application at the till needs NO membership permission — only the checkout's existing permission (`CLOSE_BILLS`). At room checkout, a membership discount does NOT need `APPLY_DISCOUNTS`; a manual discount still does.
- Room checkout: member % applies to `folio.foodTotal` only.
- Membership discount replaces the manual discount on that bill (never both).
- Settings (% and accept mode) are `restaurant_admin` only.
- Print label exactly: `Discount 10% (Membership discount)` (the % from `formatPercent`).
- RLS on, no policies, `GRANT ALL … TO service_role` — same as `menu_images`.
- No `Co-Authored-By`/Claude lines in commits. The owner commits; each task ends with the `git add` list + message for them.
- Apply migrations to dev (`node scripts/migrate.mjs up`) and prod (`node scripts/migrate.mjs up --prod --yes`) only when the owner says so.

## Review Focus

1. **Tampered checkout form** (client sends `membership_id` of a suspended/pending/other-restaurant member, or a larger discount): server must refuse — tested in Task 1 (`resolveMembershipDiscount`) and enforced in Tasks 5/6.
2. **Phone typed with spaces/dashes/+977** at lookup vs at signup must find the same member — `normalizePhone` tests in Task 1.
3. **Feature switched off mid-shift** with a member applied in an open checkout tab: server must refuse the membership discount — Task 5/6 verification checks `membership_enabled`.
4. **Re-apply with a rejected / suspended / pending phone** must follow decision 14 exactly — `applicationOutcome` tests in Task 1.
5. **Admin changes the % while a bill is open**: server uses the CURRENT %, and the client must show the server's error, not silently close at the old % — Task 5 step.

---

### Task 1: Schema + pure membership rules

**Files:**
- Create: `supabase/migrations/20261209000000_memberships.sql`
- Create: `lib/membership.ts`
- Test: `lib/membership.test.ts`

**Interfaces:**
- Produces (`lib/membership.ts`):
  - `type MembershipStatus = "pending" | "active" | "suspended" | "rejected"`
  - `normalizePhone(raw: string): string` — digits only; strips a leading `977` when the remainder is 10 digits.
  - `validateApplication(input: { name: string; phone: string; email: string }): string | null` — error message or null.
  - `applicationOutcome(existing: MembershipStatus | null, autoAccept: boolean, byManager: boolean): { action: "create" | "reopen" | "none"; status: MembershipStatus | null }`
  - `membershipDiscount(base: number, percent: number): number` — `resolveDiscount(String(percent), "percent", base)` from `lib/billing/discount.ts`.
  - `resolveMembershipDiscount(m: { status: MembershipStatus; restaurant_id: string } | null, ctx: { restaurantId: string; enabled: boolean; percent: number; base: number }): { ok: true; discount: number } | { ok: false; error: string }`

Migration contents: table `public.memberships` per spec "Data" (+ `updated_at`), `UNIQUE (restaurant_id, phone)`, CHECK on status, index `(restaurant_id, status)`, RLS on, grant to service_role; `restaurants` gets `membership_enabled` (default false), `membership_discount_percent numeric(5,2) NOT NULL DEFAULT 10 CHECK (> 0 AND <= 100)`, `membership_auto_accept boolean NOT NULL DEFAULT false`; `payments` gets `membership_id uuid REFERENCES memberships(id) ON DELETE SET NULL`. Add `memberships` to the realtime admin topics the same way `20261011100000_realtime_admin_topics.sql` added `menu_images` (topic name `membership`).

- [ ] **Step 1: Write failing tests** in `lib/membership.test.ts`:
  - `normalizePhone("98-4123 4567") === "9841234567"`, `normalizePhone("+977 9841234567") === "9841234567"`, `normalizePhone("01-4412345") === "014412345"`.
  - `validateApplication({name:"",phone:"9841234567",email:"a@b.co"})` is non-null; same for empty phone, `email:"nope"`; valid input → `null`.
  - `applicationOutcome(null,false,false)` → `{action:"create",status:"pending"}`; `(null,true,false)` → `active`; `(null,false,true)` → `active` (manager add is always active); `("rejected",false,false)` → `{action:"reopen",status:"pending"}`; `("rejected",false,true)` → `reopen/active`; `("pending",true,false)`, `("active",…)`, `("suspended",…)` → `{action:"none",status:<existing>}`.
  - `membershipDiscount(1234, 10) === 123.4`; `membershipDiscount(99.99, 12.5) === 12.5` (rounded to 2dp as `resolveDiscount` does).
  - `resolveMembershipDiscount`: null → error; status `suspended`/`pending`/`rejected` → error; other restaurant_id → error; `enabled:false` → error; active+match → `{ok:true, discount: membershipDiscount(base, percent)}`.
- [ ] **Step 2:** `npm test` → new tests FAIL (module missing).
- [ ] **Step 3:** Implement `lib/membership.ts` and the migration.
- [ ] **Step 4:** `npm test` → PASS. `npx tsc --noEmit -p .` → clean.
- [ ] **Step 5:** Apply to dev: `node scripts/migrate.mjs up` → "applied 1 migration(s)".
- [ ] **Step 6:** Commit list: migration, `lib/membership.ts`, `lib/membership.test.ts` — "Adds memberships table and membership rules".

### Task 2: Superadmin switch + restaurant config

**Files:**
- Modify: `app/actions/restaurants.ts` (type, both selects, create, update — mirror `menu_images_enabled`)
- Modify: `app/(superadmin)/superadmin/restaurants/new/page.tsx` (Enabled/Disabled card "Membership", default Disabled — copy the "Menu image" card)
- Modify: `app/(superadmin)/superadmin/restaurants/[id]/_components/edit-restaurant-form.tsx` (switch "Membership enabled", copy the Menu image switch)
- Modify: `lib/restaurant-info.ts` — `RestaurantConfig` gains `membershipEnabled: boolean; membershipPercent: number; membershipAutoAccept: boolean` read from the new columns.

**Interfaces:**
- Produces: `getRestaurantConfig(id).membershipEnabled / .membershipPercent / .membershipAutoAccept`.

- [ ] **Step 1:** Implement; `updateRestaurant` also `revalidateRestaurantInfo(id)` (already there) so the config cache picks it up.
- [ ] **Step 2:** `npx tsc --noEmit -p .` clean. Manually: create a restaurant with Membership Enabled → DB row has `membership_enabled = true`; edit → toggle off → false.
- [ ] **Step 3:** Commit — "Adds Membership option to create/edit restaurant".

### Task 3: Permissions

**Files:**
- Modify: `lib/permissions.ts`
- Modify: `app/(superadmin)/superadmin/restaurants/[id]/_components/permission-picker.tsx` and any other `ACCESS_SECTIONS` filter that honours `roomsOnly` (grep `roomsOnly`, incl. `lib/permissions.ts:~423`)
- Test: `lib/permissions.test.ts`

**Interfaces:**
- Produces: `PERMISSIONS.VIEW_MEMBERSHIP = "view_membership"`, `PERMISSIONS.MANAGE_MEMBERSHIP = "manage_membership"`; `AccessSection.membershipOnly?: boolean`; ACCESS_SECTIONS entry `{ key: "membership", label: "Membership", area: "front", membershipOnly: true, levels: [NONE, view:[VIEW_MEMBERSHIP], full:[VIEW_MEMBERSHIP, MANAGE_MEMBERSHIP]] }`; `NAV_ACCESS.canSeeMembership(u)` (either key), `NAV_ACCESS.canManageMembership(u)` (manage key). Every filter that takes `includeRooms` also takes `includeMembership`.

- [ ] **Step 1: Failing tests:** staff with `["view_membership"]` → `canSeeMembership` true, `canManageMembership` false; `["view_membership","manage_membership"]` → both true; `restaurant_admin` → both true; the section is excluded when `includeMembership` is false.
- [ ] **Step 2:** `npm test` → FAIL. **Step 3:** implement. **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit — "Adds Membership staff permission".

### Task 4: Membership server actions

**Files:**
- Create: `app/actions/membership.ts`

**Interfaces (all `"use server"`, return `{ error: string } | …`):**
- `lookupMembership(phone: string): Promise<{ id: string; name: string; status: MembershipStatus; percent: number } | { notFound: true } | { error: string }>` — needs `CLOSE_BILLS` (till use), feature on.
- `applyForMembership(formData: FormData): Promise<{ error: string } | { status: MembershipStatus; id: string }>` — needs `CLOSE_BILLS` OR `MANAGE_MEMBERSHIP`; uses `validateApplication` + `applicationOutcome(existing, config.membershipAutoAccept, byManager = hasPermission(MANAGE_MEMBERSHIP) && formData.get("direct") === "true")`; `action:"none"` returns `{ error: "This number is already a member (status: <status>)." }`.
- `listMemberships(): Promise<MembershipRow[]>` — `canSeeMembership`. `MembershipRow` = table columns + `visits: number; total_saved: number` (aggregated from `payments` where `membership_id = id`).
- `setMembershipStatus(id: string, to: "active" | "rejected" | "suspended"): Promise<{ error: string } | null>` — `canManageMembership`; allowed transitions: pending→active|rejected, active→suspended, suspended→active, rejected→active. Sets `decided_by/decided_at`.
- `updateMembership(formData: FormData)` — `canManageMembership`; edits name/email/address/dob/notes (phone change allowed, normalized, unique-violation → readable error).
- `updateMembershipSettings(formData: FormData)` — `ru.role === "restaurant_admin"` ONLY; `percent` in (0,100], `auto_accept` boolean; `revalidateRestaurantInfo`.
- Every action: refuse with `"Membership is not enabled for this restaurant."` when `config.membershipEnabled` is false; scope every query by `ru.restaurant_id`; revalidate `/admin/membership` and `/employee/dashboard`; emit the `membership` realtime topic the way `menu-images.ts`/other actions do.

- [ ] **Step 1:** Implement. **Step 2:** `npx tsc --noEmit -p .` clean.
- [ ] **Step 3:** Commit — "Adds membership server actions".

### Task 5: Membership at table / walk-in checkout

**Files:**
- Create: `app/(employee)/employee/_components/membership-checkout.tsx` — client widget: phone input + "Apply" (calls `lookupMembership`), status line per spec "Rules at the till", "Remove", and "Apply membership" button opening a dialog form (name*, phone* prefilled, email*, address, dob, notes → `applyForMembership`). Props: `{ base: number; onApplied(m: { id: string; name: string; percent: number } | null): void }`. Shared with Task 6.
- Modify: `app/(employee)/employee/session/(split)/[id]/_components/session-client.tsx` — render the widget only when `config.membershipEnabled`; when a member is applied: discount = `membershipDiscount(orderTotal, percent)`, manual discount input disabled, PIN field shown (same field), hidden inputs `membership_id`; when no discount PIN configured show "Set a discount PIN in Settings to use membership discounts" and disable Apply.
- Modify: `app/actions/pos.ts` `closeSessionWithPayment`:
  - read `membership_id`; if present: load member, `getRestaurantConfig`, compute base server-side from `getSessionDetail(sessionId).total`, `resolveMembershipDiscount(...)`; refuse on error; refuse if `|discount − expected| > 0.01` with `"The membership discount changed. Re-apply the membership."`; PIN check unchanged.
  - after the payment is written (both the full-pay insert and `close_bill_with_credit`), `update payments set membership_id = … where session_id = sessionId and restaurant_id = ru.restaurant_id`.

- [ ] **Step 1:** Implement. **Step 2:** `npx tsc --noEmit -p .` clean; `npm test` PASS.
- [ ] **Step 3: Manual check on dev** (`npm run dev`, restaurant with membership on, discount PIN set): active member → 10% applied, PIN required, payment row has `membership_id`; suspended number → "Membership suspended" and no discount; change % in DB to 15 mid-checkout → close shows the "changed" error.
- [ ] **Step 4:** Commit — "Adds membership discount to table and walk-in checkout".

### Task 6: Membership at room checkout

**Files:**
- Modify: `app/(employee)/employee/room/[stayId]/_components/folio-client.tsx` — same widget, base = `folio.foodTotal`; shown even when the manual discount field is hidden (no `APPLY_DISCOUNTS`).
- Modify: `app/actions/rooms.ts` `checkOutRoom` (~L1090–1215): if `membership_id` present → skip the `APPLY_DISCOUNTS` check, keep PIN check, after `loadFolioInputs` compute the folio once without discount to get `foodTotal`, require `discountRaw` ≈ `membershipDiscount(foodTotal, percent)` via `resolveMembershipDiscount`; manual path unchanged. After `check_out_room` succeeds, stamp `payments.membership_id` for this stay's checkout payment (by `room_stay_id` + latest `created_at`).

- [ ] **Step 1:** Implement. **Step 2:** tsc clean.
- [ ] **Step 3: Manual check:** stay with 2 nights + food 1000 → member discount 100 (not 10% of nights); cashier without `apply_discounts` can apply a member but not a manual discount.
- [ ] **Step 4:** Commit — "Adds membership discount to room checkout".

### Task 7: Printed bill label

**Files:**
- Modify: `app/(employee)/employee/_components/bill-ticket.tsx` — new prop `membershipDiscount?: boolean`; when true and `discount > 0` the line label is `` `Discount ${formatPercent(discount, subtotal)} (Membership discount)` ``.
- Modify: the bill-data loaders that feed it — `app/actions/pos.ts` (~L2820 select) and `app/actions/rooms.ts` (~L756 select) add `membership_id` and pass `membershipDiscount: !!membership_id`; the unpaid-bill preview in `session-client.tsx`/`folio-client.tsx` passes `true` while a member is applied.

- [ ] **Step 1:** Implement. **Step 2:** tsc clean. **Step 3:** Manual: closed member bill prints and reprints `Discount 10% (Membership discount)`; a manual-discount bill still prints `Discount (10%)`.
- [ ] **Step 4:** Commit — "Prints membership discount label on bills".

### Task 8: Admin Membership page + sidebar + staff dashboard section

**Files:**
- Create: `app/(admin)/admin/membership/page.tsx` — `requireRestaurantAdmin()`; `notFound()` when `!config.membershipEnabled`; `<RealtimeRefresh topics={["membership"]} />`; renders `<MembershipManager canManage canEditSettings settings={…} rows={await listMemberships()} />`.
- Create: `app/(admin)/admin/membership/_components/membership-manager.tsx` — client: Settings card (only when `canEditSettings`: percent input + Manual/Auto toggle → `updateMembershipSettings`), tabs **Requests** (pending; Accept/Reject) and **Members** (search name/phone; columns name, phone, email, status, joined, visits, total saved; Edit, Suspend/Reactivate; Rejected rows get "Accept"), "Add member" button (dialog → `applyForMembership` with `direct=true`). Props: `{ rows: MembershipRow[]; canManage: boolean; canEditSettings: boolean; settings: { percent: number; autoAccept: boolean } }`.
- Modify: `app/(admin)/admin/_components/admin-sidebar.tsx` — item `{ label: "Membership", href: "/admin/membership", icon: IdCard }` after Tables, filtered out when membership is off (same way `showRooms` filters Rooms; pass a `showMembership` prop from `app/(admin)/layout.tsx`).
- Modify: `app/(employee)/employee/dashboard/page.tsx` + `_components/staff-dashboard.tsx` — `SectionKey` gains `"membership"`; section shown when `config.membershipEnabled && NAV_ACCESS.canSeeMembership(ru)`, body `<MembershipManager canManage={NAV_ACCESS.canManageMembership(ru)} canEditSettings={false} … />`; add to `SCROLLABLE`.

- [ ] **Step 1:** Implement. **Step 2:** tsc clean; `npm test` PASS.
- [ ] **Step 3: Manual:** Manual mode → till application appears in Requests, Accept → active, usable at till; switch to Auto → new application is active immediately; staff with View sees list without buttons; staff with Full can accept/suspend but sees no Settings card; restaurant with membership off → no sidebar item, `/admin/membership` 404s.
- [ ] **Step 4:** Commit — "Adds Membership admin page and staff dashboard section".

### Task 9: Ship

- [ ] Run `npm test` and `npx tsc --noEmit -p .` — both clean.
- [ ] Ask the owner before `node scripts/migrate.mjs up --prod --yes`; then verify on prod that `membership_enabled` is false for all 19 restaurants.
