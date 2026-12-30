# Order notes on KOT/BOT

**Why:** the kitchen needs requests such as "less spicy" or "less sugar" on the ticket.

**Design (approved 2026-12-29):** one optional note per order, up to 200 characters, typed in the
staff cart or the customer QR cart. Stored in the existing `session_orders.notes`; no migration.
Printed at the bottom of the OT as `NOTE: ...`, above the waiter.

- An order split across KOT and BOT prints the full note on both.
- One ticket covering several orders prints each distinct note on its own line.
- Also shown on the orders queue, table and room screens, reprints and the OTs report/CSV.
- Never on the customer bill or cancellation tickets.

**Approaches:** one note per order (picked: prints at the bottom, fewest taps); a note per dish
(clearer about which dish, more taps); appending to the waiter line so installed Print Agents need no
update (rejected: easy for the kitchen to miss).

**Print Agent:** the agent draws auto-printed tickets itself, so notes need v1.2.0. Older agents
ignore the new `order_notes` payload field and print as before, without the note.
