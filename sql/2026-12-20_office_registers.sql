-- Applied to production on 2026-12-28 as migration "sunstar_registers_tools_transport_notes".
-- Before it ran, every sunstar_ table was copied to schema sunstar_backup_20261228 (row counts checked).
-- Everything here is additive: new, empty tables; nothing existing is changed.
--
-- The owners' request (WhatsApp + voice, 20 Dec 2026):
--   Inventory     tools/equipment list, wear & tear 0–100 %, lock to edit
--   Tool requests worker asks for a tool (qty, hours/day, dates) → admin
--                 "Approve & delivered" → admin "Handover" when it comes back
--                 (stock returns, wear & tear updated). Late returns stay queued.
--   Transport     same flow for vehicles (request → key given → handover),
--                 plus the monthly vehicle register (KM, petrol, workshop, fines)
--   Petty cash    admin-only list of cash in / cash out; NOT linked to Finance
--   Notes         daily notes on both home pages: site, text or voice, tick off
--                 (struck through, never deleted)
--   Client tags   Supplier / Subcontractor tag per client for the Daily Ratio

-- ============================================================ inventory
create table if not exists public.sunstar_inventory (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 160),   -- equipment name
  company     text not null default '' check (length(company) <= 160),
  address     text not null default '' check (length(address) <= 300),
  phone       text not null default '' check (length(phone) <= 60),
  website     text not null default '' check (length(website) <= 200),
  model_no    text not null default '' check (length(model_no) <= 80),
  quantity    integer not null default 0 check (quantity >= 0),              -- total owned
  wear_pct    integer not null default 0 check (wear_pct between 0 and 100),
  locked      boolean not null default false,
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.sunstar_tool_requests (
  id            uuid primary key default gen_random_uuid(),
  item_id       uuid not null references public.sunstar_inventory(id) on delete restrict,
  employee_id   uuid not null references public.sunstar_employees(id) on delete restrict,
  employee_name text not null default '' check (length(employee_name) <= 120),
  qty           integer not null check (qty between 1 and 1000),
  hours_per_day numeric(4,1) not null check (hours_per_day > 0 and hours_per_day <= 24),
  from_date     date not null,
  to_date       date not null,
  site          text not null default '' check (length(site) <= 200),
  note          text not null default '' check (length(note) <= 500),
  status        text not null default 'requested'
                  check (status in ('requested','delivered','returned','rejected','cancelled')),
  delivered_at  timestamptz,
  delivered_by  uuid references public.sunstar_employees(id),
  returned_at   timestamptz,
  returned_by   uuid references public.sunstar_employees(id),
  return_wear   integer check (return_wear between 0 and 100),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (to_date >= from_date)
);
create index if not exists sunstar_tool_requests_status on public.sunstar_tool_requests (status);
create index if not exists sunstar_tool_requests_item on public.sunstar_tool_requests (item_id, status);

-- ============================================================ transport
create table if not exists public.sunstar_vehicles (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(btrim(name)) between 1 and 120),   -- make & model
  plate            text not null default '' check (length(plate) <= 40),
  reg_expiry       date,
  insurance_expiry date,
  note             text not null default '' check (length(note) <= 500),
  sort             integer not null default 0,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists public.sunstar_vehicle_requests (
  id            uuid primary key default gen_random_uuid(),
  vehicle_id    uuid not null references public.sunstar_vehicles(id) on delete restrict,
  employee_id   uuid not null references public.sunstar_employees(id) on delete restrict,
  employee_name text not null default '' check (length(employee_name) <= 120),
  hours_per_day numeric(4,1) not null check (hours_per_day > 0 and hours_per_day <= 24),
  from_date     date not null,
  to_date       date not null,
  site          text not null default '' check (length(site) <= 200),
  purpose       text not null default '' check (length(purpose) <= 500),
  status        text not null default 'requested'
                  check (status in ('requested','delivered','returned','rejected','cancelled')),
  delivered_at  timestamptz,
  delivered_by  uuid references public.sunstar_employees(id),
  returned_at   timestamptz,
  returned_by   uuid references public.sunstar_employees(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (to_date >= from_date)
);
create index if not exists sunstar_vehicle_requests_status on public.sunstar_vehicle_requests (status);

-- The Monthly Vehicle Transportation & Maintenance Register (typed by the admin).
create table if not exists public.sunstar_vehicle_logs (
  id            uuid primary key default gen_random_uuid(),
  vehicle_id    uuid not null references public.sunstar_vehicles(id) on delete restrict,
  log_date      date not null,
  start_km      numeric(10,1) check (start_km >= 0),
  end_km        numeric(10,1) check (end_km >= 0),
  petrol_cost   numeric(12,2) check (petrol_cost >= 0),
  workshop_cost numeric(12,2) check (workshop_cost >= 0),
  repair_type   text not null default '' check (length(repair_type) <= 200),
  fine_date     date,
  fine_amount   numeric(12,2) check (fine_amount >= 0),
  fine_person   text not null default '' check (length(fine_person) <= 120),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists sunstar_vehicle_logs_vehicle_date on public.sunstar_vehicle_logs (vehicle_id, log_date);

-- =========================================================== petty cash
create table if not exists public.sunstar_petty_cash (
  id              uuid primary key default gen_random_uuid(),
  entry_date      date not null,
  voucher_no      integer check (voucher_no > 0),
  category        text not null default '' check (length(category) <= 80),
  description     text not null default '' check (length(description) <= 300),
  amount_received numeric(12,2) check (amount_received >= 0),
  paid_to         text not null default '' check (length(paid_to) <= 120),
  payment_mode    text not null default '' check (length(payment_mode) <= 40),
  expense_amount  numeric(12,2) check (expense_amount >= 0),
  contact         text not null default '' check (length(contact) <= 40),
  remarks         text not null default '' check (length(remarks) <= 200),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists sunstar_petty_cash_date on public.sunstar_petty_cash (entry_date);

-- ================================================================ notes
create table if not exists public.sunstar_notes (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid not null default public.sunstar_member_id() references public.sunstar_employees(id) on delete restrict,
  author_name text not null default '' check (length(author_name) <= 120),
  site        text not null default '' check (length(site) <= 200),
  body        text not null default '' check (length(body) <= 4000),
  audio_path  text check (audio_path is null or length(audio_path) <= 300),
  audio_secs  integer check (audio_secs between 0 and 600),
  done        boolean not null default false,
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (length(btrim(body)) > 0 or audio_path is not null)
);
create index if not exists sunstar_notes_author on public.sunstar_notes (author_id, created_at desc);

-- ========================================================== client tags
create table if not exists public.sunstar_client_tags (
  client_key   text primary key
                 check (client_key <> '' and client_key = lower(btrim(regexp_replace(client_key, '\s+', ' ', 'g')))),
  client_label text not null check (length(btrim(client_label)) between 1 and 200),
  kind         text not null check (kind in ('supplier','subcontractor')),
  updated_at   timestamptz not null default now()
);

-- ======================================================= security rules
-- Admin-only tables.
do $$
declare t text;
begin
  foreach t in array array['sunstar_inventory','sunstar_vehicles','sunstar_vehicle_logs','sunstar_petty_cash','sunstar_client_tags',
                           'sunstar_tool_requests','sunstar_vehicle_requests','sunstar_notes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.sunstar_touch_updated_at()', t || '_touch', t);
  end loop;
  foreach t in array array['sunstar_inventory','sunstar_vehicles','sunstar_vehicle_logs','sunstar_petty_cash','sunstar_client_tags'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.sunstar_is_admin()) with check (public.sunstar_is_admin())', t || '_admin_all', t);
  end loop;
  -- Requests: a worker sees and makes their own; the admin sees and moves all.
  foreach t in array array['sunstar_tool_requests','sunstar_vehicle_requests'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_cancel', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_update', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.sunstar_is_admin() or employee_id = public.sunstar_member_id())', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (employee_id = public.sunstar_member_id() and status = ''requested'' and delivered_at is null and returned_at is null)', t || '_insert', t);
    -- A worker may only withdraw a request that has not been handed out yet.
    execute format('create policy %I on public.%I for update to authenticated using (employee_id = public.sunstar_member_id() and status = ''requested'') with check (employee_id = public.sunstar_member_id() and status = ''cancelled'')', t || '_cancel', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.sunstar_is_admin()) with check (public.sunstar_is_admin())', t || '_admin_update', t);
  end loop;
end $$;

-- Notes: a worker sees and ticks their own; the admin sees and ticks everyone's. Nobody deletes.
drop policy if exists sunstar_notes_read   on public.sunstar_notes;
drop policy if exists sunstar_notes_insert on public.sunstar_notes;
drop policy if exists sunstar_notes_update on public.sunstar_notes;
create policy sunstar_notes_read on public.sunstar_notes for select to authenticated
  using (public.sunstar_is_admin() or author_id = public.sunstar_member_id());
create policy sunstar_notes_insert on public.sunstar_notes for insert to authenticated
  with check (author_id = public.sunstar_member_id());
create policy sunstar_notes_update on public.sunstar_notes for update to authenticated
  using (public.sunstar_is_admin() or author_id = public.sunstar_member_id())
  with check (public.sunstar_is_admin() or author_id = public.sunstar_member_id());

-- ==================================================== stock & handovers
-- What workers may see of the stores: name, model, wear and how many are free.
create or replace function public.sunstar_tool_stock()
returns table (id uuid, name text, model_no text, quantity integer, out_qty integer, available integer, wear_pct integer)
language sql stable security definer set search_path = public
as $$
  select i.id, i.name, i.model_no, i.quantity,
         coalesce(o.q, 0)::int, greatest(i.quantity - coalesce(o.q, 0), 0)::int, i.wear_pct
  from public.sunstar_inventory i
  left join (select item_id, sum(qty) q from public.sunstar_tool_requests where status = 'delivered' group by item_id) o
    on o.item_id = i.id
  where public.sunstar_member_id() is not null
  order by i.sort, i.name;
$$;

create or replace function public.sunstar_vehicle_status()
returns table (id uuid, name text, plate text, busy boolean)
language sql stable security definer set search_path = public
as $$
  select v.id, v.name, v.plate,
         exists (select 1 from public.sunstar_vehicle_requests r where r.vehicle_id = v.id and r.status = 'delivered')
  from public.sunstar_vehicles v
  where v.active and public.sunstar_member_id() is not null
  order by v.sort, v.name;
$$;

-- A request may never ask for more than is free right now.
create or replace function public.sunstar_tool_request_check()
returns trigger language plpgsql security definer set search_path = public
as $$
declare free int;
begin
  select greatest(i.quantity - coalesce((select sum(qty) from public.sunstar_tool_requests r
                                         where r.item_id = i.id and r.status = 'delivered'), 0), 0)
    into free from public.sunstar_inventory i where i.id = new.item_id;
  if free is null then raise exception 'That tool is not in the inventory'; end if;
  if new.qty > free then raise exception 'Only % available', free; end if;
  return new;
end $$;
drop trigger if exists sunstar_tool_request_check on public.sunstar_tool_requests;
create trigger sunstar_tool_request_check before insert on public.sunstar_tool_requests
  for each row execute function public.sunstar_tool_request_check();

-- "Approve & delivered": checked against stock at the moment of handing out.
create or replace function public.sunstar_tool_deliver(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r public.sunstar_tool_requests; total int; out_q int;
begin
  if not public.sunstar_is_admin() then raise exception 'Admins only'; end if;
  select * into r from public.sunstar_tool_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  select quantity into total from public.sunstar_inventory where id = r.item_id for update;
  select coalesce(sum(qty), 0) into out_q from public.sunstar_tool_requests where item_id = r.item_id and status = 'delivered';
  if r.qty > total - out_q then raise exception 'Only % in stock right now', greatest(total - out_q, 0); end if;
  update public.sunstar_tool_requests
     set status = 'delivered', delivered_at = now(), delivered_by = public.sunstar_member_id()
   where id = p_id;
end $$;

-- "Handover": the tool is back; stock is free again and the wear is recorded.
create or replace function public.sunstar_tool_return(p_id uuid, p_wear integer)
returns void language plpgsql security definer set search_path = public
as $$
declare r public.sunstar_tool_requests;
begin
  if not public.sunstar_is_admin() then raise exception 'Admins only'; end if;
  if p_wear is not null and (p_wear < 0 or p_wear > 100) then raise exception 'Wear must be 0–100'; end if;
  select * into r from public.sunstar_tool_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'delivered' then raise exception 'This tool was not handed out'; end if;
  update public.sunstar_tool_requests
     set status = 'returned', returned_at = now(), returned_by = public.sunstar_member_id(), return_wear = p_wear
   where id = p_id;
  if p_wear is not null then
    update public.sunstar_inventory set wear_pct = p_wear where id = r.item_id;
  end if;
end $$;

create or replace function public.sunstar_vehicle_deliver(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r public.sunstar_vehicle_requests;
begin
  if not public.sunstar_is_admin() then raise exception 'Admins only'; end if;
  select * into r from public.sunstar_vehicle_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  perform 1 from public.sunstar_vehicles where id = r.vehicle_id for update;
  if exists (select 1 from public.sunstar_vehicle_requests where vehicle_id = r.vehicle_id and status = 'delivered') then
    raise exception 'That vehicle is out — take its handover first';
  end if;
  update public.sunstar_vehicle_requests
     set status = 'delivered', delivered_at = now(), delivered_by = public.sunstar_member_id()
   where id = p_id;
end $$;

create or replace function public.sunstar_vehicle_return(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare r public.sunstar_vehicle_requests;
begin
  if not public.sunstar_is_admin() then raise exception 'Admins only'; end if;
  select * into r from public.sunstar_vehicle_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'delivered' then raise exception 'This vehicle was not handed out'; end if;
  update public.sunstar_vehicle_requests
     set status = 'returned', returned_at = now(), returned_by = public.sunstar_member_id()
   where id = p_id;
end $$;

revoke all on function public.sunstar_tool_stock(), public.sunstar_vehicle_status(),
  public.sunstar_tool_deliver(uuid), public.sunstar_tool_return(uuid, integer),
  public.sunstar_vehicle_deliver(uuid), public.sunstar_vehicle_return(uuid) from public, anon;
grant execute on function public.sunstar_tool_stock(), public.sunstar_vehicle_status(),
  public.sunstar_tool_deliver(uuid), public.sunstar_tool_return(uuid, integer),
  public.sunstar_vehicle_deliver(uuid), public.sunstar_vehicle_return(uuid) to authenticated;
revoke all on function public.sunstar_tool_request_check() from public, anon, authenticated;

-- ======================================================== voice notes
-- Private bucket; each person's recordings sit in a folder named by their
-- employee id. A worker hears their own; the admin hears all.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sunstar-notes', 'sunstar-notes', false, 5242880,
        array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac','audio/wav','audio/x-m4a'])
on conflict (id) do nothing;

drop policy if exists sunstar_notes_audio_insert on storage.objects;
drop policy if exists sunstar_notes_audio_read   on storage.objects;
create policy sunstar_notes_audio_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'sunstar-notes' and (storage.foldername(name))[1] = public.sunstar_member_id()::text);
create policy sunstar_notes_audio_read on storage.objects for select to authenticated
  using (bucket_id = 'sunstar-notes' and (public.sunstar_is_admin() or (storage.foldername(name))[1] = public.sunstar_member_id()::text));

-- ==================================================== starting vehicles
-- Toyota Rush from its licence card; HiAce plate from the owners' sheet;
-- Ashok Leyland from the loans list. Only when the list is still empty.
insert into public.sunstar_vehicles (name, plate, reg_expiry, insurance_expiry, note, sort)
select v.name, v.plate, v.reg_expiry, v.insurance_expiry, v.note, v.sort
from (values
  ('Toyota Rush – 2023',  'FF-84599', date '2027-02-24', date '2027-03-24', 'Registered 28/02/2026 · mortgaged to Emirates NBD (licence card)', 1),
  ('Toyota HiAce – 2015', 'L-34008',  null::date,        null::date,        'Fill in the dates from the licence card', 2),
  ('Ashok Leyland',       '',         null::date,        null::date,        'Fill in the plate and dates from the licence card', 3)
) as v(name, plate, reg_expiry, insurance_expiry, note, sort)
where not exists (select 1 from public.sunstar_vehicles);
