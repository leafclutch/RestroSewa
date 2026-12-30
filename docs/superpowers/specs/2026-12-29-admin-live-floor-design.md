# Admin live status for tables and rooms

**Why:** Admin → Tables was setup only and Rooms showed just a dot, so an admin could not see
what state each table or room is in.

**Design (approved 2026-12-29):** both pages get two tabs. **Live status** opens first (Setup opens
first when there is nothing to show yet). **Setup** is the earlier page, unchanged.

- Table card: state (Active, Free, Cleaning, Off), running bill, time seated or waiting to be
  cleaned, items and how many are pending, waiter, bill requested / waiter called / QR order
  waiting for approval.
- Room card: state, guest, guest count, check-in, nights, running total, advance held, food pending,
  requests. The checked-in guests list with "Cancel stay" sits under the cards.
- Status counts are also the filters. Cards update live. View only.
- Staff with table or room management see only the groups and rooms assigned to them, like every
  other live screen (`lib/assignments.ts`). Only the owner sees everything.

**Rejected:** adding the details to the setup list, where edit, delete and QR buttons get in the way.
