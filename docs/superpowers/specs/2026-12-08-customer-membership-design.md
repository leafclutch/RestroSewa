# Customer Membership — Design

Date: 2026-12-08 · Status: approved by owner 2026-12-08

## Intent

Let a restaurant reward its regulars with a lifetime membership that gives a fixed
percentage off their bill. The cashier applies it at payment by typing the customer's
phone number; new customers can sign up from the same payment screen. The restaurant's
admin decides the percentage and whether sign-ups need approval.

## Goals

- Per-restaurant feature, switched on by the superadmin.
- A restaurant-wide member discount %, default 10, editable by the admin.
- Cashier applies a membership on the payment screen by phone number; the discount
  still needs the restaurant's discount PIN.
- Cashier can submit a new membership application from the payment screen.
- Admin chooses Manual accept or Auto accept for applications, changeable any time.
- Admin (and staff with the Membership permission) see and manage members and requests.
- Printed bill labels the line as `Discount 10% (Membership discount)`.

## Non-goals (v1)

- Expiry, renewal, or membership fees — memberships are lifetime and free.
- Per-member or tiered percentages.
- Points, loyalty balances, customer-facing (QR menu) sign-up or member login.
- Sending email/SMS to members (email is collected, not used yet).
- Membership on credit-account settlements (see "Where membership applies").

## Anti-goals

- A membership must never bypass the discount PIN.
- A suspended, rejected or pending number must never get the discount.
- A restaurant without the feature must show no trace of it (no sidebar item, no
  payment buttons, no permission row).

## Decided by the owner

1. **Superadmin switch.** `Membership` is an on/off option in the create and edit
   restaurant forms, **off by default** — same pattern as the "Menu image" option
   (`restaurants.menu_images_enabled`, migration `20261208000000`).
2. **One % for all members** of a restaurant, default **10%**, admin-editable.
3. **Membership ID = phone number.** Unique per restaurant.
4. **Required fields:** name, phone, email. **Optional:** address, date of birth, notes
   (builder may add other optional fields if cheap; these three are the baseline).
5. **At payment:** a `Membership` option on the payment section. Cashier enters the
   phone number → the member's % is applied to the bill → the **discount PIN is still
   required** to close the bill.
6. **No Membership permission needed** for the cashier to apply a membership or submit
   an application — anyone who can take the payment can do both.
7. **Apply membership** button on the payment section opens a form (the fields above)
   and creates an application.
8. **Accept mode** set by the admin: **Manual** (admin, or staff with Manage
   Membership, accepts each request) or **Auto** (the application becomes an active
   member immediately). Switchable at any time.
9. **Lifetime** membership. Admin or staff with Manage Membership can **suspend** a
   member (and reactivate them).
10. **Admin sidebar** gets a **Membership** section. Staff with the permission see a
    Membership section on the staff dashboard.
11. **Bill print:** `Discount 10% (Membership discount)`.
12. **Room checkout needs no "Apply discounts" permission for a membership.** A
    membership discount needs only the discount PIN, on every checkout. Manual
    discounts keep their existing permission checks (`checkOutStay` in `rooms.ts`
    currently requires `APPLY_DISCOUNTS` for any discount — split that check into
    "membership discount: PIN only" and "manual discount: permission + PIN"; the folio
    UI shows the membership widget even when the manual discount field is hidden).
13. **At room checkout the member % applies to food & drinks only** — the restaurant
    orders charged to the folio — never to room nights or other extra charges.
14. **Rejected is not final.** Re-applying with a rejected phone reopens that same row
    as `pending` (or `active` under Auto accept) with the newly entered details.
    Admin/staff "Add member" on a rejected phone makes it `active` directly. Applying
    with a phone that is `pending`, `active` or `suspended` creates nothing and
    reports the current status.
15. **Settings are admin-only.** The discount % and Manual/Auto accept mode are
    changed only by the restaurant admin; staff with Manage Membership can accept,
    reject, suspend/reactivate, edit and add members, but never change settings.

## Approaches considered

- **A. One members table with a status (chosen).** Each phone number has exactly one
  row per restaurant whose status moves `pending → active ⇄ suspended`, or
  `pending → rejected`. The till's question — "is this number an active member?" — is
  one indexed lookup. Chosen by the owner.
- **B. Separate requests table + members table.** Cleaner members list, but duplicates
  every person and needs rules for duplicate/blocked applications. Rejected.

## Design

### Data

New table `public.memberships`:

| column | type | notes |
|---|---|---|
| id | uuid pk | |
| restaurant_id | uuid fk → restaurants, on delete cascade | |
| phone | text not null | normalized (digits only, see below) |
| name | text not null | |
| email | text not null | basic format check server-side |
| address, notes | text null | |
| date_of_birth | date null | |
| status | text not null | `pending` \| `active` \| `suspended` \| `rejected`, CHECK |
| applied_by | uuid → restaurant_users, null | who submitted |
| decided_by | uuid → restaurant_users, null | who accepted/rejected/suspended last |
| decided_at | timestamptz null | |
| created_at / updated_at | timestamptz | |

- `UNIQUE (restaurant_id, phone)`.
- RLS on, no policies; all access through server actions with the service role — the
  existing model (see `menu_images`).
- **Phone normalization:** strip everything but digits before storing and before every
  lookup, so `98-4123 4567` and `9841234567` are the same member. (Builder's call on
  whether to also strip a leading `977` country code — must be one shared helper.)

New columns on `restaurants`:
- `membership_enabled boolean not null default false` — superadmin switch.
- `membership_discount_percent numeric(5,2) not null default 10` (CHECK 0 < x ≤ 100).
- `membership_auto_accept boolean not null default false` — false = Manual.

New column(s) on `payments`:
- `membership_id uuid null → memberships (on delete set null)` — which member the
  discount was for. Lets reprints show the label and the Membership page show visits
  and total saved. (Builder may also snapshot the % if needed for reprints after the
  admin changes it; the stored `discount_amount` is already the source of truth for
  the money.)

### Rules at the till

- Typing a number looks it up (normalized). Results shown inline:
  - active → name + `10% member discount` applied.
  - pending → "Membership pending approval" — no discount.
  - suspended / rejected → "Membership suspended/not active" — no discount.
  - not found → "Not a member" + an **Apply membership** shortcut prefilled with the phone.
- A membership discount **replaces** the manual discount on that bill (the manual
  input is disabled while a member is applied; removing the member re-enables it).
- Discount PIN required exactly as today. If the restaurant has **no discount PIN
  configured**, membership discounts are off too (consistent with manual discounts),
  and the UI says so.
- **Server re-verifies** on bill close: the membership id belongs to this restaurant,
  is `active`, the feature is on, and `discount_amount` equals `% × base`
  (rounded the same way as `lib/billing/discount.ts` `resolveDiscount`), where base is
  the order total on a table/walk-in bill, and the food & drinks portion of the folio
  on a room checkout (decision 13). The client's figure is never trusted.
- **Apply membership** from the till: if Auto accept, the new member is `active`
  immediately and can be applied to the current bill; if Manual, it is `pending` and
  this bill gets no member discount. Re-application rules: see decision 14.

### Where membership applies

- Table bills and walk-in bills (`session-client.tsx` checkout → `closeSessionWithPayment`
  in `app/actions/pos.ts`), including a bill closed to credit through that same checkout.
- Room checkout (`folio-client.tsx` → `app/actions/rooms.ts`).
- **Not** on credit-account settlements (`credits-view.tsx`): those pay down a bill
  that was already closed; the membership should have been applied when it closed.
  (Builder's call — flagged here so it is a decision, not an omission.)

### Printed bill

`bill-ticket.tsx` currently prints `Discount (10%)`. When the payment has a
`membership_id`, print `Discount 10% (Membership discount)`. Same on reprints and the
unpaid-bill preview while a member is applied.

### Admin — Membership page (`/admin/membership`)

- Sidebar item **Membership**, shown only when `membership_enabled`.
- **Settings card (admin only, decision 15):** discount % and accept mode (Manual / Auto) toggle.
- **Requests tab:** pending applications with Accept / Reject. Hidden-but-empty when
  Auto (requests can still exist from before the switch; switching to Auto does NOT
  auto-accept old pending rows — they stay for a human — builder may offer an
  "accept all" button).
- **Members tab:** search by name/phone; columns name, phone, email, status, joined,
  visits, total saved; actions edit details, suspend / reactivate.
- Admin can also add a member directly (always active — the admin is the approver).

### Staff

- New permission pair in `lib/permissions.ts`: `view_membership`, `manage_membership`,
  as an `ACCESS_SECTIONS` entry `Membership` with levels None / View / Full. Hidden in
  the staff editor when the restaurant's `membership_enabled` is off (same mechanism
  as `roomsOnly`).
- View: see members and requests. Full: also accept/reject, suspend/reactivate, edit,
  add.
- A Membership section on the staff dashboard (`/employee/dashboard`), shown to holders.
- Applying a membership and submitting an application at the till need **no**
  membership permission — only the existing permission to take that payment.

### Superadmin

- Create and edit restaurant forms: **Membership** Enabled/Disabled, default Disabled
  (mirror the Menu image control added on 2026-12-08).
- Turning it off hides everything but keeps all member rows; turning it back on
  restores them.

### Reporting (small)

- Payments with a `membership_id` count in sales exactly as discounted payments do
  today — no change to sales math.
- Daily summary / Sales may show "of which membership discounts" — builder's call,
  not required for v1.

## Left to the builder

- Exact UI layout of the Membership page and the till widget (follow existing patterns
  in `session-client.tsx` and the admin pages).
- Realtime refresh topic for memberships (follow `RealtimeRefresh` usage).
- Migration naming, RPC changes needed to pass `membership_id` through the existing
  payment-recording function(s).
- Tests: discount verification, phone normalization, status gating.
