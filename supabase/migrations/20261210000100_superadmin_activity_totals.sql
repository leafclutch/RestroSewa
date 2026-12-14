-- One row per restaurant for a period — the superadmin dashboard's ranking.
--
-- Why not sum superadmin_activity's day rows in JS: PostgREST caps RPC results
-- at 1000 rows like any other response, and "30 days × every restaurant"
-- crosses that at ~34 restaurants — silently, with the busiest days simply
-- missing from the totals. The per-day function stays for one restaurant's
-- charts (at most 30 rows).
create or replace function public.superadmin_activity_totals(p_from date, p_to date)
returns table (
  restaurant_id       uuid,
  tables_opened       int,
  walk_ins_opened     int,
  room_service_opened int,
  qr_sessions         int,
  bills               int,
  sales               numeric,
  items               int,
  check_ins           int
)
language sql
stable
set search_path = public
as $$
  select a.restaurant_id,
         sum(a.tables_opened)::int,
         sum(a.walk_ins_opened)::int,
         sum(a.room_service_opened)::int,
         sum(a.qr_sessions)::int,
         sum(a.bills)::int,
         sum(a.sales)::numeric,
         sum(a.items)::int,
         sum(a.check_ins)::int
  from superadmin_activity(p_from, p_to) a
  group by a.restaurant_id;
$$;

revoke all on function public.superadmin_activity_totals(date, date) from public, anon, authenticated;
grant execute on function public.superadmin_activity_totals(date, date) to service_role;
