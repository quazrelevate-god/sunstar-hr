-- Applied to production on 2026-12-20 as migration "sunstar_client_fields".
--
-- Which boxes of the worker's form matter for a client. The owners marked
-- them in red on their per-client workbook (sunstar_December-2026, 13 Dec):
-- a manpower client needs Description / Client / Manpower, a GINCO villa job
-- needs Cluster / Villa / Bedroom / Description / Client and one count, and so
-- on. The phone form shows those boxes in red for the client being entered.
--
--   client_key   the client as typed, trimmed, single-spaced, lower case
--                (same rule as sunstar_invoice_profiles.client_key)
--   fields       columns of sunstar_work_entries to show in red
--   labels       what a box is called for this client, when it differs:
--                {"cluster":"Tower","villa":"Level"} for China Railway
--
-- Villa is compulsory only where it is in `fields` (a client with no row, or
-- with nothing marked, keeps the normal rule: Villa is compulsory).
-- Every signed-in employee may read this; only an admin may change it
-- (Admin portal > Worker Form). Additive: nothing else depends on it.

create table if not exists public.sunstar_client_fields (
  client_key   text primary key
                 check (client_key <> '' and client_key = lower(btrim(regexp_replace(client_key, '\s+', ' ', 'g')))),
  client_label text  not null check (length(btrim(client_label)) between 1 and 200),
  fields       text[] not null default '{}' check (cardinality(fields) <= 80),
  labels       jsonb  not null default '{}'::jsonb
                 check (jsonb_typeof(labels) = 'object' and length(labels::text) <= 4000),
  updated_at   timestamptz not null default now()
);

alter table public.sunstar_client_fields enable row level security;

drop policy if exists sunstar_client_fields_member_read  on public.sunstar_client_fields;
drop policy if exists sunstar_client_fields_admin_insert on public.sunstar_client_fields;
drop policy if exists sunstar_client_fields_admin_update on public.sunstar_client_fields;
drop policy if exists sunstar_client_fields_admin_delete on public.sunstar_client_fields;
create policy sunstar_client_fields_member_read on public.sunstar_client_fields
  for select to authenticated using (public.sunstar_member_id() is not null);
create policy sunstar_client_fields_admin_insert on public.sunstar_client_fields
  for insert to authenticated with check (public.sunstar_is_admin());
create policy sunstar_client_fields_admin_update on public.sunstar_client_fields
  for update to authenticated using (public.sunstar_is_admin()) with check (public.sunstar_is_admin());
create policy sunstar_client_fields_admin_delete on public.sunstar_client_fields
  for delete to authenticated using (public.sunstar_is_admin());

drop trigger if exists sunstar_client_fields_touch on public.sunstar_client_fields;
create trigger sunstar_client_fields_touch before update on public.sunstar_client_fields
  for each row execute function public.sunstar_touch_updated_at();

-- ---- The owners' red marks (never overwrites what an admin has since set) ----
with seed(client_label, fields, labels) as (values
  -- Manpower supply: no place to record, only the job, the client and the headcount.
  ('BEE CONNECT',                                array['description','client','total_manpower'], '{}'::jsonb),
  ('EJAI ELECTROMECHANICAL WORKS LLC',           array['description','client','total_manpower'], '{}'::jsonb),
  ('FACADE LIGHTING-MP',                         array['description','client','total_manpower'], '{}'::jsonb),
  ('MEPTRON- ELECTRICAL-CARLTON',                array['description','client','total_manpower'], '{}'::jsonb),
  ('MEPTRON- ELECTRICAL-NMC DIP',                array['description','client','total_manpower'], '{}'::jsonb),
  ('ZABEEL CONTRATING-AL NAHDHA',                array['description','client','total_manpower'], '{}'::jsonb),
  -- Started after the workbook (14-18 Dec); same kind of job, same marks.
  ('HAIL BUILDING CONT LLC',                     array['description','client','total_manpower'], '{}'::jsonb),
  ('MEPTRON- ELECTRICAL-CA OFFICE BUSINESS BAY', array['description','client','total_manpower'], '{}'::jsonb),
  ('ZABEEL CONTRATING-EMMAR- SOUTH',             array['description','client','total_manpower'], '{}'::jsonb),

  ('CARLTON TOWER -ELV',            array['villa','description','client','total_manpower'], '{"villa":"Level"}'::jsonb),
  ('CHINA RAILWAY - WIRING ACCESS', array['cluster','villa','description','client','final_fix_switch'],
     '{"cluster":"Tower","villa":"Level","final_fix_switch":"Wiring accessories qty"}'::jsonb),
  ('CHINA RAILWAY-GI',              array['cluster','villa','description','client','gi_conduiting'],
     '{"cluster":"Tower","villa":"Level","gi_conduiting":"GI conduit qty"}'::jsonb),
  ('BILT-PORTLAND DIFC-J268',       array['cluster','villa','bedroom_type','description','client','type_no_1_light'],
     '{"villa":"Flat no","bedroom_type":"Type of room","type_no_1_light":"Light wiring points"}'::jsonb),

  ('GINCO GB22-ROOF WIRING',             array['cluster','villa','bedroom_type','description','client','final_fix_socket'], '{}'::jsonb),
  ('GINCO -SHAIN- GB15- ROOF WIRING',    array['cluster','villa','bedroom_type','description','client','final_fix_socket'], '{}'::jsonb),
  ('GINCO -SHAIN- GB22- LIGHT FITTINGS', array['cluster','villa','bedroom_type','description','client','type_no_1_light'],  '{}'::jsonb),
  ('GINCO-PAWAN-GC05-LIGHT FITTINGS',    array['cluster','villa','bedroom_type','description','client','type_no_1_light'],  '{}'::jsonb),
  ('GINCO -SHAIN- GB22- SW/SO',          array['cluster','villa','bedroom_type','description','client','final_fix_switch'], '{}'::jsonb),
  ('GINCO-PAWAN-GC05-SW/SO',             array['cluster','villa','description','client','final_fix_switch'],                '{}'::jsonb),
  ('GINCO-ARIF-H171-LIGHT FITTINGS',     array['cluster','phase','villa','bedroom_type','description','client',
     'lt_d1','lt_d2_nrm','lt_d2_dim','lt_d3_nrm','lt_d3_dim','lt_d4_nrm','lt_d4_dim','lt_d5_nrm','lt_d5_dim',
     'lt_d6_dim','lt_dl','lt_dr','lt_st_dim','lt_chandelier'], '{}'::jsonb),
  ('GINCO-PALM JABEL ALI SLAB CONDUITING', array['cluster','phase','villa','description','client'],                '{}'::jsonb),
  ('GINGO-GRAND POLO CLUB',                array['cluster','villa','description','client'],                        '{}'::jsonb),
  ('GINGO-GRAND POLO CLUB-FF',             array['cluster','phase','villa','bedroom_type','description','client'], '{}'::jsonb),
  ('GINCO-SHAIN-GB15-MAIN CABLE',          array['cluster','villa','description','client'],                        '{}'::jsonb)
)
insert into public.sunstar_client_fields (client_key, client_label, fields, labels)
select lower(btrim(regexp_replace(client_label, '\s+', ' ', 'g'))), client_label, fields, labels from seed
on conflict (client_key) do nothing;
