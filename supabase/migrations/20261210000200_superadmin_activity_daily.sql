-- Platform-wide activity per day (all restaurants together) — the superadmin
-- dashboard's trend chart. One row per active day (at most 30 for the longest
-- period), so it never meets PostgREST's 1000-row cap the way per-restaurant
-- day rows would.
create or replace function public.superadmin_activity_daily(p_from date, p_to date)
returns table (
  day                 date,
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
  select a.day,
         sum(a.tables_opened)::int,
         sum(a.walk_ins_opened)::int,
         sum(a.room_service_opened)::int,
         sum(a.qr_sessions)::int,
         sum(a.bills)::int,
         -- Mixed currencies: summed only so the row shape matches; the UI never shows it.
         sum(a.sales)::numeric,
         sum(a.items)::int,
         sum(a.check_ins)::int
  from superadmin_activity(p_from, p_to) a
  group by a.day
  order by a.day;
$$;

revoke all on function public.superadmin_activity_daily(date, date) from public, anon, authenticated;
grant execute on function public.superadmin_activity_daily(date, date) to service_role;
