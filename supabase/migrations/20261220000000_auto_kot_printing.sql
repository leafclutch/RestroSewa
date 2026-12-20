-- ============================================================================
-- Mobile-Triggered Automatic KOT/BOT Printing
--
-- Adds:
--   1. print_agents         — registered restaurant PCs running the local agent
--   2. printers             — configured physical thermal printers (USB/spooler or LAN TCP 9100)
--   3. workstation_printers — workstation -> printer routing (supports multi-printer & KOT/Void)
--   4. print_jobs           — durable print queue & audit history with idempotency + leases
--   5. Realtime triggers    — notifies `rs_events` with topic `print_jobs` / `workstations`
--   6. Atomic RPCs          — enqueue_order_print_jobs, enqueue_void_print_jobs,
--                             claim_print_jobs, ack_print_job, fail_print_job,
--                             retry_print_job, cancel_print_job
--
-- Preserves existing `order_tickets`, `workstations.ot_next`, and
-- `session_order_items.ticket_id` semantics by delegating ticket creation to
-- `generate_order_ticket` / `generate_void_ticket` inside the same transaction.
-- ============================================================================

-- ── 0. Per-restaurant superadmin feature switch (off by default) ──────────────
-- Only restaurants explicitly enabled by a superadmin (when creating or editing
-- the business) see the Auto-Print & Printers tabs, can pair print agents, or
-- enqueue automatic KOT/BOT print jobs.
alter table public.restaurants
  add column if not exists auto_kot_print_enabled boolean not null default false;

-- ── 1. Registered local print agents ─────────────────────────────────────────
create table if not exists print_agents (
  id                  uuid primary key default gen_random_uuid(),
  restaurant_id       uuid not null references restaurants(id) on delete cascade,
  name                text not null,
  token_hash          text unique,
  token_prefix        text,
  pairing_code_hash   text unique,
  pairing_expires_at  timestamptz,
  is_active           boolean not null default true,
  revoked_at          timestamptz,
  last_seen_at        timestamptz,
  agent_version       text,
  hostname            text,
  os_info             text,
  discovered_printers jsonb not null default '[]'::jsonb,
  created_by          uuid references restaurant_users(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists print_agents_restaurant_idx
  on print_agents(restaurant_id);

-- ── 2. Configured printers ───────────────────────────────────────────────────
create table if not exists printers (
  id                uuid primary key default gen_random_uuid(),
  restaurant_id     uuid not null references restaurants(id) on delete cascade,
  agent_id          uuid not null references print_agents(id) on delete cascade,
  name              text not null,
  driver_type       text not null default 'os_spooler'
                    check (driver_type in ('os_spooler', 'network_escpos')),
  device_identifier text not null,
  paper_width_mm    smallint not null default 80
                    check (paper_width_mm in (58, 80)),
  copies            smallint not null default 1
                    check (copies between 1 and 3),
  cut_paper         boolean not null default true,
  beep              boolean not null default false,
  is_default        boolean not null default false,
  is_active         boolean not null default true,
  last_status       text not null default 'unknown'
                    check (last_status in ('online', 'offline', 'error', 'unknown')),
  last_error        text,
  last_checked_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists printers_restaurant_idx
  on printers(restaurant_id);

create index if not exists printers_agent_idx
  on printers(agent_id);

create unique index if not exists printers_one_default_per_restaurant_uq
  on printers(restaurant_id)
  where is_default = true;

-- ── 3. Workstation -> Printer routing ────────────────────────────────────────
create table if not exists workstation_printers (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references restaurants(id) on delete cascade,
  workstation_id uuid not null references workstations(id) on delete cascade,
  printer_id     uuid not null references printers(id) on delete cascade,
  ticket_kind    text not null default 'all'
                 check (ticket_kind in ('all', 'order', 'void')),
  copies         smallint not null default 1
                 check (copies between 1 and 3),
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  unique (workstation_id, printer_id, ticket_kind)
);

create index if not exists workstation_printers_restaurant_idx
  on workstation_printers(restaurant_id, workstation_id);

-- ── 4. Durable print queue & history ─────────────────────────────────────────
create table if not exists print_jobs (
  id               uuid primary key default gen_random_uuid(),
  restaurant_id    uuid not null references restaurants(id) on delete cascade,
  agent_id         uuid references print_agents(id) on delete set null,
  printer_id       uuid references printers(id) on delete set null,
  order_ticket_id  uuid references order_tickets(id) on delete set null,
  session_id       uuid references sessions(id) on delete set null,
  workstation_id   uuid references workstations(id) on delete set null,
  job_type         text not null
                   check (job_type in ('kot', 'void', 'test', 'reprint')),
  status           text not null default 'pending'
                   check (status in (
                     'pending',
                     'processing',
                     'printed',
                     'failed',
                     'retry_required',
                     'cancelled',
                     'expired'
                   )),
  idempotency_key  text not null,
  payload          jsonb not null,
  attempts         smallint not null default 0,
  max_attempts     smallint not null default 5,
  next_retry_at    timestamptz not null default now(),
  lease_expires_at timestamptz,
  expires_at       timestamptz,
  claimed_at       timestamptz,
  printed_at       timestamptz,
  last_error       text,
  triggered_by     uuid references restaurant_users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (restaurant_id, idempotency_key)
);

create index if not exists print_jobs_agent_queue_idx
  on print_jobs(agent_id, status, next_retry_at, created_at)
  where status in ('pending', 'retry_required', 'processing');

create index if not exists print_jobs_restaurant_recent_idx
  on print_jobs(restaurant_id, created_at desc);

create index if not exists print_jobs_session_idx
  on print_jobs(session_id)
  where session_id is not null;

create index if not exists print_jobs_ticket_idx
  on print_jobs(order_ticket_id)
  where order_ticket_id is not null;

-- ── 5. Security: RLS deny-by-default + service_role-only grants ──────────────
alter table print_agents enable row level security;
alter table printers enable row level security;
alter table workstation_printers enable row level security;
alter table print_jobs enable row level security;

revoke all on table print_agents, printers, workstation_printers, print_jobs
  from anon, authenticated;

grant select, insert, update, delete
  on table print_agents, printers, workstation_printers, print_jobs
  to service_role;

-- ── 6. Realtime triggers (`rs_events`) ───────────────────────────────────────
-- Print jobs notify on insert and meaningful state transitions (not lease tweaks).
drop trigger if exists rs_ev_print_jobs on print_jobs;
create trigger rs_ev_print_jobs
  after insert or update of status, attempts, last_error, printed_at or delete
  on print_jobs
  for each row execute function rs_notify_change('print_jobs');

-- Agents & printers notify `workstations` on config/status changes, deliberately
-- excluding routine `last_seen_at` / `last_checked_at` heartbeat ticks so admin
-- pages don't refetch every 30 seconds.
drop trigger if exists rs_ev_print_agents_ins_del on print_agents;
create trigger rs_ev_print_agents_ins_del
  after insert or delete on print_agents
  for each row execute function rs_notify_change('workstations');

drop trigger if exists rs_ev_print_agents_upd on print_agents;
create trigger rs_ev_print_agents_upd
  after update on print_agents
  for each row
  when (
    old.name is distinct from new.name
    or old.is_active is distinct from new.is_active
    or old.revoked_at is distinct from new.revoked_at
    or (old.token_hash is null) is distinct from (new.token_hash is null)
    or old.discovered_printers is distinct from new.discovered_printers
  )
  execute function rs_notify_change('workstations');

drop trigger if exists rs_ev_printers_ins_del on printers;
create trigger rs_ev_printers_ins_del
  after insert or delete on printers
  for each row execute function rs_notify_change('workstations');

drop trigger if exists rs_ev_printers_upd on printers;
create trigger rs_ev_printers_upd
  after update on printers
  for each row
  when (
    old.name is distinct from new.name
    or old.agent_id is distinct from new.agent_id
    or old.driver_type is distinct from new.driver_type
    or old.device_identifier is distinct from new.device_identifier
    or old.paper_width_mm is distinct from new.paper_width_mm
    or old.copies is distinct from new.copies
    or old.is_default is distinct from new.is_default
    or old.is_active is distinct from new.is_active
    or old.last_status is distinct from new.last_status
    or old.last_error is distinct from new.last_error
  )
  execute function rs_notify_change('workstations');

drop trigger if exists rs_ev_workstation_printers on workstation_printers;
create trigger rs_ev_workstation_printers
  after insert or update or delete on workstation_printers
  for each row execute function rs_notify_change('workstations');

-- ── 7. Atomic RPC: Enqueue Order KOT/BOT Print Jobs ──────────────────────────
-- Resolves active paired printer(s) for `(p_restaurant_id, p_workstation_id)`.
-- If NO active paired printer resolves, returns 0 rows WITHOUT issuing an
-- `order_ticket` or stamping `session_order_items.ticket_id`, preserving the
-- manual browser printing workflow for unrouted stations.
--
-- Otherwise, delegates to `generate_order_ticket` inside the same transaction
-- (preserving the `sessions` -> `workstations` lock order and `ot_next` numbering),
-- snapshots the stamped items into each job's immutable `payload`, and inserts
-- idempotent `print_jobs` rows.
create or replace function enqueue_order_print_jobs(
  p_restaurant_id  uuid,
  p_session_id     uuid,
  p_workstation_id uuid,
  p_item_ids       uuid[],
  p_triggered_by   uuid default null,
  p_payload_base   jsonb default '{}'::jsonb,
  p_ttl_minutes    integer default 30
) returns setof print_jobs
language plpgsql
as $$
declare
  v_printers jsonb;
  v_ticket   order_tickets;
  v_items    jsonb;
  v_expires  timestamptz;
  v_route    record;
  v_job      print_jobs;
  v_payload  jsonb;
begin
  -- 1. Resolve explicit workstation -> printer routes first.
  if p_workstation_id is not null then
    select jsonb_agg(
             jsonb_build_object(
               'printer_id',        p.id,
               'agent_id',          p.agent_id,
               'printer_name',      p.name,
               'driver_type',       p.driver_type,
               'device_identifier', p.device_identifier,
               'paper_width_mm',    p.paper_width_mm,
               'copies',            greatest(1, least(3, coalesce(wp.copies, p.copies, 1))),
               'cut_paper',         p.cut_paper,
               'beep',              p.beep
             )
             order by p.name, p.id
           )
      into v_printers
      from (
        select distinct on (wp.printer_id)
               wp.printer_id, wp.copies
          from workstation_printers wp
         where wp.restaurant_id = p_restaurant_id
           and wp.workstation_id = p_workstation_id
           and wp.is_active = true
           and wp.ticket_kind in ('all', 'order')
         order by wp.printer_id,
                  case wp.ticket_kind when 'order' then 0 else 1 end
      ) wp
      join printers p     on p.id = wp.printer_id
      join print_agents a on a.id = p.agent_id
     where p.restaurant_id = p_restaurant_id
       and p.is_active = true
       and a.restaurant_id = p_restaurant_id
       and a.is_active = true
       and a.revoked_at is null
       and a.token_hash is not null;
  end if;

  -- 2. Fall back to the restaurant's default printer if no explicit route matched.
  if v_printers is null or jsonb_array_length(v_printers) = 0 then
    select jsonb_agg(
             jsonb_build_object(
               'printer_id',        p.id,
               'agent_id',          p.agent_id,
               'printer_name',      p.name,
               'driver_type',       p.driver_type,
               'device_identifier', p.device_identifier,
               'paper_width_mm',    p.paper_width_mm,
               'copies',            greatest(1, least(3, coalesce(p.copies, 1))),
               'cut_paper',         p.cut_paper,
               'beep',              p.beep
             )
           )
      into v_printers
      from printers p
      join print_agents a on a.id = p.agent_id
     where p.restaurant_id = p_restaurant_id
       and p.is_default = true
       and p.is_active = true
       and a.restaurant_id = p_restaurant_id
       and a.is_active = true
       and a.revoked_at is null
       and a.token_hash is not null;
  end if;

  if v_printers is null or jsonb_array_length(v_printers) = 0 then
    return;
  end if;

  -- 3. Issue the order_ticket & stamp session_order_items.ticket_id atomically.
  begin
    v_ticket := generate_order_ticket(
      p_session_id,
      p_workstation_id,
      p_item_ids,
      p_triggered_by
    );
  exception
    when others then
      if sqlerrm in ('NO_NEW_ITEMS', 'SESSION_NOT_FOUND') then
        return;
      end if;
      raise;
  end;

  -- Defensive cross-tenant guard (session must belong to p_restaurant_id).
  if v_ticket.restaurant_id <> p_restaurant_id then
    raise exception 'TENANT_MISMATCH';
  end if;

  -- 4. Snapshot the stamped items (active_quantity) onto the immutable payload.
  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id',        soi.id,
               'item_name', soi.item_name,
               'quantity',  coalesce(soi.active_quantity, soi.quantity),
               'notes',     soi.notes,
               'is_custom', coalesce(soi.is_custom, false)
             )
             order by soi.created_at, soi.id
           ),
           '[]'::jsonb
         )
    into v_items
    from session_order_items soi
   where soi.ticket_id = v_ticket.id
     and coalesce(soi.active_quantity, soi.quantity) > 0;

  if jsonb_array_length(v_items) = 0 then
    return;
  end if;

  v_expires := case
    when p_ttl_minutes is not null and p_ttl_minutes > 0
      then now() + make_interval(mins => p_ttl_minutes)
    else null
  end;

  -- 5. Insert one idempotent print_job per resolved target printer.
  for v_route in
    select * from jsonb_to_recordset(v_printers) as r(
      printer_id        uuid,
      agent_id          uuid,
      printer_name      text,
      driver_type       text,
      device_identifier text,
      paper_width_mm    smallint,
      copies            smallint,
      cut_paper         boolean,
      beep              boolean
    )
  loop
    v_payload := coalesce(p_payload_base, '{}'::jsonb) || jsonb_build_object(
      'kind',              'order',
      'ticket_id',         v_ticket.id,
      'ot_number',         v_ticket.ot_number,
      'prefix',            v_ticket.prefix,
      'workstation_id',    v_ticket.workstation_id,
      'workstation_name',  coalesce(v_ticket.workstation_name, p_payload_base->>'workstation_name', 'General'),
      'printed_at',        v_ticket.printed_at,
      'items',             v_items,
      'printer', jsonb_build_object(
        'id',                v_route.printer_id,
        'name',              v_route.printer_name,
        'driver_type',       v_route.driver_type,
        'device_identifier', v_route.device_identifier,
        'paper_width_mm',    v_route.paper_width_mm,
        'copies',            v_route.copies,
        'cut_paper',         v_route.cut_paper,
        'beep',              v_route.beep
      )
    );

    insert into print_jobs (
      restaurant_id,
      agent_id,
      printer_id,
      order_ticket_id,
      session_id,
      workstation_id,
      job_type,
      status,
      idempotency_key,
      payload,
      expires_at,
      triggered_by
    )
    values (
      p_restaurant_id,
      v_route.agent_id,
      v_route.printer_id,
      v_ticket.id,
      p_session_id,
      v_ticket.workstation_id,
      'kot',
      'pending',
      'ticket:' || v_ticket.id::text || ':printer:' || v_route.printer_id::text,
      v_payload,
      v_expires,
      p_triggered_by
    )
    on conflict (restaurant_id, idempotency_key) do nothing
    returning * into v_job;

    if v_job.id is not null then
      return next v_job;
    end if;
  end loop;
end;
$$;

revoke all on function enqueue_order_print_jobs(uuid, uuid, uuid, uuid[], uuid, jsonb, integer) from public;
grant execute on function enqueue_order_print_jobs(uuid, uuid, uuid, uuid[], uuid, jsonb, integer) to service_role;

-- ── 8. Atomic RPC: Enqueue Void Cancellation Print Jobs ──────────────────────
create or replace function enqueue_void_print_jobs(
  p_restaurant_id    uuid,
  p_session_id       uuid,
  p_workstation_id   uuid,
  p_cancellation_ids uuid[],
  p_triggered_by     uuid default null,
  p_payload_base     jsonb default '{}'::jsonb,
  p_ttl_minutes      integer default 30
) returns setof print_jobs
language plpgsql
as $$
declare
  v_printers jsonb;
  v_ticket   order_tickets;
  v_lines    jsonb;
  v_expires  timestamptz;
  v_route    record;
  v_job      print_jobs;
  v_payload  jsonb;
begin
  if p_workstation_id is not null then
    select jsonb_agg(
             jsonb_build_object(
               'printer_id',        p.id,
               'agent_id',          p.agent_id,
               'printer_name',      p.name,
               'driver_type',       p.driver_type,
               'device_identifier', p.device_identifier,
               'paper_width_mm',    p.paper_width_mm,
               'copies',            greatest(1, least(3, coalesce(wp.copies, p.copies, 1))),
               'cut_paper',         p.cut_paper,
               'beep',              p.beep
             )
             order by p.name, p.id
           )
      into v_printers
      from (
        select distinct on (wp.printer_id)
               wp.printer_id, wp.copies
          from workstation_printers wp
         where wp.restaurant_id = p_restaurant_id
           and wp.workstation_id = p_workstation_id
           and wp.is_active = true
           and wp.ticket_kind in ('all', 'void')
         order by wp.printer_id,
                  case wp.ticket_kind when 'void' then 0 else 1 end
      ) wp
      join printers p     on p.id = wp.printer_id
      join print_agents a on a.id = p.agent_id
     where p.restaurant_id = p_restaurant_id
       and p.is_active = true
       and a.restaurant_id = p_restaurant_id
       and a.is_active = true
       and a.revoked_at is null
       and a.token_hash is not null;
  end if;

  if v_printers is null or jsonb_array_length(v_printers) = 0 then
    select jsonb_agg(
             jsonb_build_object(
               'printer_id',        p.id,
               'agent_id',          p.agent_id,
               'printer_name',      p.name,
               'driver_type',       p.driver_type,
               'device_identifier', p.device_identifier,
               'paper_width_mm',    p.paper_width_mm,
               'copies',            greatest(1, least(3, coalesce(p.copies, 1))),
               'cut_paper',         p.cut_paper,
               'beep',              p.beep
             )
           )
      into v_printers
      from printers p
      join print_agents a on a.id = p.agent_id
     where p.restaurant_id = p_restaurant_id
       and p.is_default = true
       and p.is_active = true
       and a.restaurant_id = p_restaurant_id
       and a.is_active = true
       and a.revoked_at is null
       and a.token_hash is not null;
  end if;

  if v_printers is null or jsonb_array_length(v_printers) = 0 then
    return;
  end if;

  begin
    v_ticket := generate_void_ticket(
      p_session_id,
      p_workstation_id,
      p_cancellation_ids,
      p_triggered_by
    );
  exception
    when others then
      if sqlerrm in ('NO_VOID_ITEMS', 'SESSION_NOT_FOUND') then
        return;
      end if;
      raise;
  end;

  if v_ticket.restaurant_id <> p_restaurant_id then
    raise exception 'TENANT_MISMATCH';
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id',        ev.id,
               'item_name', soi.item_name,
               'quantity',  ev.qty,
               'notes',     null,
               'is_custom', coalesce(soi.is_custom, false)
             )
             order by ev.cancelled_at, ev.id
           ),
           '[]'::jsonb
         )
    into v_lines
    from session_order_item_cancellations ev
    join session_order_items soi on soi.id = ev.order_item_id
   where ev.void_ticket_id = v_ticket.id;

  if jsonb_array_length(v_lines) = 0 then
    return;
  end if;

  v_expires := case
    when p_ttl_minutes is not null and p_ttl_minutes > 0
      then now() + make_interval(mins => p_ttl_minutes)
    else null
  end;

  for v_route in
    select * from jsonb_to_recordset(v_printers) as r(
      printer_id        uuid,
      agent_id          uuid,
      printer_name      text,
      driver_type       text,
      device_identifier text,
      paper_width_mm    smallint,
      copies            smallint,
      cut_paper         boolean,
      beep              boolean
    )
  loop
    v_payload := coalesce(p_payload_base, '{}'::jsonb) || jsonb_build_object(
      'kind',              'void',
      'ticket_id',         v_ticket.id,
      'ot_number',         v_ticket.ot_number,
      'prefix',            v_ticket.prefix,
      'workstation_id',    v_ticket.workstation_id,
      'workstation_name',  coalesce(v_ticket.workstation_name, p_payload_base->>'workstation_name', 'General'),
      'printed_at',        v_ticket.printed_at,
      'items',             v_lines,
      'printer', jsonb_build_object(
        'id',                v_route.printer_id,
        'name',              v_route.printer_name,
        'driver_type',       v_route.driver_type,
        'device_identifier', v_route.device_identifier,
        'paper_width_mm',    v_route.paper_width_mm,
        'copies',            v_route.copies,
        'cut_paper',         v_route.cut_paper,
        'beep',              v_route.beep
      )
    );

    insert into print_jobs (
      restaurant_id,
      agent_id,
      printer_id,
      order_ticket_id,
      session_id,
      workstation_id,
      job_type,
      status,
      idempotency_key,
      payload,
      expires_at,
      triggered_by
    )
    values (
      p_restaurant_id,
      v_route.agent_id,
      v_route.printer_id,
      v_ticket.id,
      p_session_id,
      v_ticket.workstation_id,
      'void',
      'pending',
      'ticket:' || v_ticket.id::text || ':printer:' || v_route.printer_id::text,
      v_payload,
      v_expires,
      p_triggered_by
    )
    on conflict (restaurant_id, idempotency_key) do nothing
    returning * into v_job;

    if v_job.id is not null then
      return next v_job;
    end if;
  end loop;
end;
$$;

revoke all on function enqueue_void_print_jobs(uuid, uuid, uuid, uuid[], uuid, jsonb, integer) from public;
grant execute on function enqueue_void_print_jobs(uuid, uuid, uuid, uuid[], uuid, jsonb, integer) to service_role;

-- ── 9. Atomic RPC: Claim Jobs (FOR UPDATE SKIP LOCKED + lease) ───────────────
create or replace function claim_print_jobs(
  p_agent_id      uuid,
  p_limit         integer default 10,
  p_lease_seconds integer default 45
) returns setof print_jobs
language plpgsql
as $$
declare
  v_limit integer := greatest(1, least(50, coalesce(p_limit, 10)));
  v_lease integer := greatest(15, least(300, coalesce(p_lease_seconds, 45)));
begin
  -- 1. Expire overdue waiting jobs so an offline PC never floods the kitchen hours later.
  update print_jobs
     set status           = 'expired',
         lease_expires_at = null,
         last_error       = coalesce(last_error, 'Expired before print agent came online'),
         updated_at       = now()
   where agent_id = p_agent_id
     and status in ('pending', 'retry_required')
     and expires_at is not null
     and expires_at <= now();

  -- 2. Fail any leased jobs that exhausted attempts without ack.
  update print_jobs
     set status           = 'failed',
         lease_expires_at = null,
         last_error       = coalesce(last_error, 'Print agent did not acknowledge within lease timeout'),
         updated_at       = now()
   where agent_id = p_agent_id
     and status = 'processing'
     and lease_expires_at is not null
     and lease_expires_at <= now()
     and attempts >= max_attempts;

  -- 3. Atomically claim pending / retry_required / expired-lease jobs.
  return query
  with picked as (
    select pj.id
      from print_jobs pj
     where pj.agent_id = p_agent_id
       and (
         (
           pj.status in ('pending', 'retry_required')
           and pj.next_retry_at <= now()
           and (pj.expires_at is null or pj.expires_at > now())
         )
         or (
           pj.status = 'processing'
           and pj.lease_expires_at is not null
           and pj.lease_expires_at <= now()
           and pj.attempts < pj.max_attempts
           and (pj.expires_at is null or pj.expires_at > now())
         )
       )
     order by pj.created_at asc, pj.id asc
     limit v_limit
     for update skip locked
  )
  update print_jobs pj
     set status           = 'processing',
         attempts         = pj.attempts + 1,
         claimed_at       = now(),
         lease_expires_at = now() + make_interval(secs => v_lease),
         updated_at       = now()
    from picked
   where pj.id = picked.id
  returning pj.*;
end;
$$;

revoke all on function claim_print_jobs(uuid, integer, integer) from public;
grant execute on function claim_print_jobs(uuid, integer, integer) to service_role;

-- ── 10. Atomic RPCs: Ack, Fail, Retry, Cancel ────────────────────────────────
create or replace function ack_print_job(
  p_agent_id uuid,
  p_job_id   uuid
) returns print_jobs
language plpgsql
as $$
declare
  v_job print_jobs;
begin
  update print_jobs
     set status           = 'printed',
         printed_at       = coalesce(printed_at, now()),
         lease_expires_at = null,
         last_error       = null,
         updated_at       = now()
   where id = p_job_id
     and agent_id = p_agent_id
     and status in ('processing', 'pending', 'retry_required', 'printed')
  returning * into v_job;

  if v_job.id is null then
    raise exception 'PRINT_JOB_NOT_FOUND';
  end if;

  return v_job;
end;
$$;

revoke all on function ack_print_job(uuid, uuid) from public;
grant execute on function ack_print_job(uuid, uuid) to service_role;

create or replace function fail_print_job(
  p_agent_id  uuid,
  p_job_id    uuid,
  p_error     text,
  p_retryable boolean default true
) returns print_jobs
language plpgsql
as $$
declare
  v_job          print_jobs;
  v_backoff_secs integer;
begin
  select * into v_job
    from print_jobs
   where id = p_job_id
     and agent_id = p_agent_id
   for update;

  if v_job.id is null then
    raise exception 'PRINT_JOB_NOT_FOUND';
  end if;

  -- Never overwrite a terminal printed/cancelled job.
  if v_job.status in ('printed', 'cancelled') then
    return v_job;
  end if;

  if p_retryable
     and v_job.attempts < v_job.max_attempts
     and (v_job.expires_at is null or v_job.expires_at > now())
  then
    v_backoff_secs := least(120, (5 * power(3, greatest(v_job.attempts - 1, 0)))::integer);
    update print_jobs
       set status           = 'retry_required',
           next_retry_at    = now() + make_interval(secs => v_backoff_secs),
           lease_expires_at = null,
           last_error       = left(coalesce(nullif(btrim(p_error), ''), 'Printer reported an error'), 500),
           updated_at       = now()
     where id = v_job.id
    returning * into v_job;
  else
    update print_jobs
       set status           = 'failed',
           lease_expires_at = null,
           last_error       = left(coalesce(nullif(btrim(p_error), ''), 'Print job failed'), 500),
           updated_at       = now()
     where id = v_job.id
    returning * into v_job;
  end if;

  return v_job;
end;
$$;

revoke all on function fail_print_job(uuid, uuid, text, boolean) from public;
grant execute on function fail_print_job(uuid, uuid, text, boolean) to service_role;

create or replace function retry_print_job(
  p_restaurant_id uuid,
  p_job_id        uuid,
  p_triggered_by  uuid default null,
  p_ttl_minutes   integer default 30
) returns print_jobs
language plpgsql
as $$
declare
  v_job     print_jobs;
  v_printer record;
begin
  select * into v_job
    from print_jobs
   where id = p_job_id
     and restaurant_id = p_restaurant_id
   for update;

  if v_job.id is null then
    raise exception 'PRINT_JOB_NOT_FOUND';
  end if;

  if v_job.status = 'printed' then
    raise exception 'PRINT_JOB_ALREADY_PRINTED';
  end if;

  -- Refresh current printer routing info if printer still exists & active.
  if v_job.printer_id is not null then
    select p.id, p.agent_id, p.name, p.driver_type, p.device_identifier,
           p.paper_width_mm, p.copies, p.cut_paper, p.beep,
           p.is_active as printer_active,
           a.is_active as agent_active, a.revoked_at, a.token_hash
      into v_printer
      from printers p
      join print_agents a on a.id = p.agent_id
     where p.id = v_job.printer_id
       and p.restaurant_id = p_restaurant_id;

    if v_printer.id is null
       or not v_printer.printer_active
       or not v_printer.agent_active
       or v_printer.revoked_at is not null
       or v_printer.token_hash is null
    then
      raise exception 'PRINTER_UNAVAILABLE';
    end if;
  elsif v_job.agent_id is null then
    raise exception 'PRINTER_UNAVAILABLE';
  end if;

  update print_jobs
     set agent_id         = coalesce(v_printer.agent_id, agent_id),
         status           = 'pending',
         attempts         = 0,
         next_retry_at    = now(),
         lease_expires_at = null,
         expires_at       = case
                              when p_ttl_minutes is not null and p_ttl_minutes > 0
                                then now() + make_interval(mins => p_ttl_minutes)
                              else null
                            end,
         last_error       = null,
         triggered_by     = coalesce(p_triggered_by, triggered_by),
         payload          = case
                              when v_printer.id is not null then
                                jsonb_set(
                                  payload,
                                  '{printer}',
                                  jsonb_build_object(
                                    'id',                v_printer.id,
                                    'name',              v_printer.name,
                                    'driver_type',       v_printer.driver_type,
                                    'device_identifier', v_printer.device_identifier,
                                    'paper_width_mm',    v_printer.paper_width_mm,
                                    'copies',            coalesce((payload->'printer'->>'copies')::smallint, v_printer.copies, 1),
                                    'cut_paper',         v_printer.cut_paper,
                                    'beep',              v_printer.beep
                                  ),
                                  true
                                )
                              else payload
                            end,
         updated_at       = now()
   where id = v_job.id
  returning * into v_job;

  return v_job;
end;
$$;

revoke all on function retry_print_job(uuid, uuid, uuid, integer) from public;
grant execute on function retry_print_job(uuid, uuid, uuid, integer) to service_role;

create or replace function cancel_print_job(
  p_restaurant_id uuid,
  p_job_id        uuid
) returns print_jobs
language plpgsql
as $$
declare
  v_job print_jobs;
begin
  update print_jobs
     set status           = 'cancelled',
         lease_expires_at = null,
         updated_at       = now()
   where id = p_job_id
     and restaurant_id = p_restaurant_id
     and status in ('pending', 'retry_required', 'failed', 'expired')
  returning * into v_job;

  if v_job.id is null then
    raise exception 'PRINT_JOB_NOT_FOUND';
  end if;

  return v_job;
end;
$$;

revoke all on function cancel_print_job(uuid, uuid) from public;
grant execute on function cancel_print_job(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
