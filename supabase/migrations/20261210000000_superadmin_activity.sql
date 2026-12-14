-- Superadmin usage analytics, part 1: per-restaurant ACTIVITY from data the app
-- already writes (plan: memory-bank/plan-superadmin-usage-analytics.md).
--
-- "Footfall" here means activity counts — tables opened, bills, QR use — not
-- head counts. Days are Asia/Kathmandu CALENDAR days, not each restaurant's
-- business day: the superadmin compares restaurants side by side, and a
-- per-restaurant closing hour would put their columns on different clocks.

-- ── 1. Which orders came from a guest's QR scan ────────────────────────────────
-- The guest path (app/actions/customer.ts) is the only insert with a null
-- created_by; every staff path stamps the staffer. But created_by is
-- ON DELETE SET NULL and staff are hard-deleted (app/actions/staff.ts), so
-- "created_by is null" on its own would quietly turn a deleted waiter's orders
-- into QR orders. The flag is decided ONCE, at insert, by a trigger — so it is
-- right for the currently deployed build too, and a later staff delete cannot
-- move it.
alter table public.session_orders
  add column if not exists via_qr boolean not null default false;

-- Backfill: the best history allows. Orders of staff ALREADY deleted before
-- today are indistinguishable from guest orders and are counted as QR; every
-- order from here on is exact.
update public.session_orders set via_qr = true where created_by is null and not via_qr;

create or replace function public.session_orders_mark_qr()
returns trigger
language plpgsql
as $$
begin
  if new.created_by is null then
    new.via_qr := true;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_session_orders_mark_qr on public.session_orders;
create trigger trg_session_orders_mark_qr
  before insert on public.session_orders
  for each row execute function public.session_orders_mark_qr();

-- ── 2. Indexes for "this restaurant, this time range" ─────────────────────────
-- Each table had restaurant_id and the timestamp indexed only separately (or not
-- at all). These also make the max() in superadmin_last_activity an index probe.
create index if not exists sessions_restaurant_opened_idx
  on public.sessions (restaurant_id, opened_at);
create index if not exists payments_restaurant_created_idx
  on public.payments (restaurant_id, created_at);
create index if not exists session_orders_restaurant_created_idx
  on public.session_orders (restaurant_id, created_at);
create index if not exists room_stays_restaurant_check_in_idx
  on public.room_stays (restaurant_id, check_in_at);

-- ── 3. Activity per restaurant per day ─────────────────────────────────────────
-- p_from / p_to are Kathmandu dates, BOTH inclusive. Aggregated here rather than
-- in JS because PostgREST cannot group across restaurants and caps responses at
-- 1000 rows, which would silently undercount a busy month.
--
-- A day appears only if something happened on it; the caller fills gaps.
--   qr_sessions   sessions opened that day with ≥1 guest QR order (any type)
--   bills         payments rows (a table bill or a room checkout)
--   sales         payments.total_amount — the bill value, whatever the tender
--   items         units ordered, net of cancellations (active_quantity)
--   check_ins     room stays begun (zero for restaurants without rooms)
create or replace function public.superadmin_activity(
  p_from date,
  p_to date,
  p_restaurant uuid default null
)
returns table (
  restaurant_id       uuid,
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
  with b as (
    select (p_from::timestamp       at time zone 'Asia/Kathmandu') as t0,
           ((p_to + 1)::timestamp   at time zone 'Asia/Kathmandu') as t1
  ),
  s as (
    select se.restaurant_id as rid,
           (se.opened_at at time zone 'Asia/Kathmandu')::date as d,
           count(*) filter (where se.type = 'table')        as tables_opened,
           count(*) filter (where se.type = 'walk_in')      as walk_ins_opened,
           count(*) filter (where se.type = 'room_service') as room_service_opened,
           count(*) filter (where exists (
             select 1 from session_orders o where o.session_id = se.id and o.via_qr
           )) as qr_sessions
    from sessions se, b
    where se.opened_at >= b.t0 and se.opened_at < b.t1
      and (p_restaurant is null or se.restaurant_id = p_restaurant)
    group by 1, 2
  ),
  p as (
    select pa.restaurant_id as rid,
           (pa.created_at at time zone 'Asia/Kathmandu')::date as d,
           count(*) as bills,
           coalesce(sum(coalesce(pa.total_amount, pa.amount)), 0) as sales
    from payments pa, b
    where pa.created_at >= b.t0 and pa.created_at < b.t1
      and (p_restaurant is null or pa.restaurant_id = p_restaurant)
    group by 1, 2
  ),
  i as (
    select o.restaurant_id as rid,
           (o.created_at at time zone 'Asia/Kathmandu')::date as d,
           coalesce(sum(it.active_quantity), 0) as items
    from session_orders o
    join session_order_items it on it.order_id = o.id, b
    where o.created_at >= b.t0 and o.created_at < b.t1
      and (p_restaurant is null or o.restaurant_id = p_restaurant)
    group by 1, 2
  ),
  r as (
    select rs.restaurant_id as rid,
           (rs.check_in_at at time zone 'Asia/Kathmandu')::date as d,
           count(*) as check_ins
    from room_stays rs, b
    where rs.check_in_at >= b.t0 and rs.check_in_at < b.t1
      and (p_restaurant is null or rs.restaurant_id = p_restaurant)
    group by 1, 2
  ),
  k as (
    select rid, d from s union
    select rid, d from p union
    select rid, d from i union
    select rid, d from r
  )
  select k.rid, k.d,
         coalesce(s.tables_opened, 0)::int,
         coalesce(s.walk_ins_opened, 0)::int,
         coalesce(s.room_service_opened, 0)::int,
         coalesce(s.qr_sessions, 0)::int,
         coalesce(p.bills, 0)::int,
         coalesce(p.sales, 0)::numeric,
         coalesce(i.items, 0)::int,
         coalesce(r.check_ins, 0)::int
  from k
  left join s on s.rid = k.rid and s.d = k.d
  left join p on p.rid = k.rid and p.d = k.d
  left join i on i.rid = k.rid and i.d = k.d
  left join r on r.rid = k.rid and r.d = k.d
  order by k.rid, k.d;
$$;

-- ── 4. When each restaurant last did anything, all time ────────────────────────
-- Separate from the ranged function so "inactive for N days" works even when
-- the last activity is outside the selected period. One row per restaurant;
-- null = never used.
create or replace function public.superadmin_last_activity()
returns table (restaurant_id uuid, last_activity timestamptz)
language sql
stable
set search_path = public
as $$
  select re.id,
         greatest(
           (select max(se.opened_at)   from sessions se   where se.restaurant_id = re.id),
           (select max(pa.created_at)  from payments pa   where pa.restaurant_id = re.id),
           (select max(rs.check_in_at) from room_stays rs where rs.restaurant_id = re.id)
         )
  from restaurants re;
$$;

-- Cross-tenant figures: the superadmin server action (service role) only.
-- Functions are executable by PUBLIC by default, which would hand every
-- restaurant's sales to any signed-in staffer over PostgREST.
revoke all on function public.superadmin_activity(date, date, uuid) from public, anon, authenticated;
revoke all on function public.superadmin_last_activity() from public, anon, authenticated;
grant execute on function public.superadmin_activity(date, date, uuid) to service_role;
grant execute on function public.superadmin_last_activity() to service_role;
