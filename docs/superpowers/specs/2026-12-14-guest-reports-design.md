# Guest "Review us" + "Report a problem" — design

**Date:** 2026-12-14 · **Status:** approved by owner · **Size:** small feature

## Why
Restaurants want more Google reviews, and want to hear about problems from guests directly, while
the guest is still there, instead of finding them on Google afterwards. The QR menu is already in
every guest's hand.

## What
1. **Admin → Settings: "Google review link" card.** The admin pastes their Google review URL.
   Stored as `restaurants.settings.google_review_url` (jsonb, like `currency`), so there's **no
   migration for this part**. It must be an `http(s)://` URL; saving an empty value clears it.
2. **QR info card (InfoSheet): two buttons below "Request bill".**
   - **Review us**: opens the link in a new tab (`rel="noopener noreferrer"`). Hidden when no link is set.
   - **Report a problem**: a sheet with complaint (required, 1–1000 chars), name (optional, ≤80)
     and phone (optional, ≤20, digits / + / spaces / -). Success: "Thanks — the manager has been
     notified." Shown **only with a table or room context**, because a report must say where it came from.
3. **Storage: new table `guest_reports`**: `restaurant_id` (cascade), `table_id` / `room_id`
   (set null), `location_label` text snapshot ("Table 5" / "Room 101", survives a rename or
   delete), `message`, `name`, `phone`, `status` `new|resolved`, `resolved_by` → restaurant_users
   (set null), `resolved_at`, `created_at`. RLS on, service_role only (as `memberships`).
4. **Admin sidebar: "Reports"**, after Membership. Admin role only (`restaurant_admin`), like Membership.
   - Red count of `status='new'`, counted fresh in `(admin)/layout.tsx` the way `membershipPending` is.
   - Push to admins on each new report, after the response (the `notifyMembershipRequest` pattern).
   - A realtime topic keeps the count and the page live, as the "membership" topic does.
   - `/admin/reports` page: newest first, New / Resolved tabs, each row showing the date and time
     (Asia/Kathmandu), table or room, name, a tap-to-call phone link and the message, plus
     **Mark resolved** (and Reopen on the Resolved tab).

## Guards (server side)
- The restaurant must be live (`is_active`). Same rule as the other guest writes.
- The table or room must belong to that restaurant. The label is resolved on the server; the client never sends it.
- Rate limit: at most **3 reports per table/room per hour**. Over the limit gives a friendly error.
- Inputs trimmed and length-checked on the server. The DB CHECKs are the backstop.

## Approaches considered
- **New `guest_reports` table + membership-style badge/push. CHOSEN.**
- Reuse the staff `notifications` table: rejected. That panel holds short-lived call-waiter / bill
  requests that staff clear, so complaints would be lost, and it has no resolved state or name/phone.
- Email the owner instead of an admin page: rejected. The owner asked for a sidebar section and a red count.

## Non-goals
Replying to the guest, star ratings inside the app, staff (non-admin) access to reports, and
reports without a table/room.

## Rollout
Migration to DEV first. Production only when the owner says so. The owner commits.
