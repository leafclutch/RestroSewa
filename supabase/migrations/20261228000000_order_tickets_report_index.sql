-- Admin → Reports → OTs lists a restaurant's tickets newest first and counts them per
-- period. Until now tickets were only ever read per session, so nothing indexed this.
create index if not exists order_tickets_restaurant_printed_idx
  on order_tickets (restaurant_id, printed_at desc, id desc);
