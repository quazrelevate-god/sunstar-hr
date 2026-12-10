-- Applied to production on 2026-12-10 as migration "sunstar_invoice_profiles".
-- One invoice profile per work-entry client name: which invoice FORMAT that
-- client gets, the "To" block, project line, numbering and retention — so
-- picking a client in the Invoice preview brings up its exact layout.
-- Seeded from the owners' November 2026 sample invoices ("INVOICE LINK.xlsx").
--
-- format:
--   itemised  GINCO Emaar South table (scope / type / plot / villa / qty / rate / prev / current)
--   slab      GINCO slab work (floor type / bedroom / size+phase or zone / villa)
--   lights    GINCO light fixing, one block per villa with a row per light type
--   hours     manpower supply (hours x rate per hour)
--   proforma  China Railway progress proforma + one-page tax invoice
--   standard  the generic material-lines invoice (clients without a profile)
-- invoice_group: client names sharing a group may be invoiced together
--   (Meptron bills its three sites on one invoice).

create table if not exists public.sunstar_invoice_profiles (
  client_key      text primary key,          -- lower(btrim(name)) with single spaces
  client_label    text not null,
  format          text not null check (format in ('itemised', 'slab', 'lights', 'hours', 'proforma', 'standard')),
  bill_name       text not null default '',
  bill_address    text not null default '',
  bill_trn        text not null default '',  -- the whole line as printed, e.g. 'VAT # 100484592900003'
  project         text not null default '',
  last_invoice_no text not null default '',
  retention       numeric not null default 0 check (retention >= 0 and retention <= 100),
  invoice_group   text,
  settings        jsonb not null default '{}'::jsonb,
  updated_at      timestamptz not null default now()
);

alter table public.sunstar_invoice_profiles enable row level security;

drop policy if exists sunstar_invoice_profiles_admin_read   on public.sunstar_invoice_profiles;
drop policy if exists sunstar_invoice_profiles_admin_insert on public.sunstar_invoice_profiles;
drop policy if exists sunstar_invoice_profiles_admin_update on public.sunstar_invoice_profiles;
create policy sunstar_invoice_profiles_admin_read on public.sunstar_invoice_profiles
  for select using (public.sunstar_is_admin());
create policy sunstar_invoice_profiles_admin_insert on public.sunstar_invoice_profiles
  for insert with check (public.sunstar_is_admin());
create policy sunstar_invoice_profiles_admin_update on public.sunstar_invoice_profiles
  for update using (public.sunstar_is_admin()) with check (public.sunstar_is_admin());

drop trigger if exists sunstar_invoice_profiles_touch on public.sunstar_invoice_profiles;
create trigger sunstar_invoice_profiles_touch
  before update on public.sunstar_invoice_profiles
  for each row execute function public.sunstar_touch_updated_at();

with ginco as (select
  'GINCO ELECTROMECHANICAL CONTRACTING (L.L.C)'::text as n,
  E'P.O.BOX.112191,DUBAI - UAE.\nOFFICE#409,D.B.C.S BUILDING, UMM AL RAMOOL'::text as a,
  'VAT # 100484592900003'::text as t),
china as (select
  'M/S CHINA RAILWAY 18TH BUREAU GROUP LLC'::text as n, E'PO.BOX:48881\nDUBAI UAE'::text as a, 'TRN:100056590100003'::text as t,
  'PARK LANE- PROPSED B+G+6+NOS RESIDENTIAL TOWER DUBAI-UAE'::text as p),
seed(label, format, bill_name, bill_address, bill_trn, project, last_no, retention, grp, settings) as (
  -- A. GINCO itemised
  select 'GINCO-PAWAN-GC05-SW/SO', 'itemised', n, a, t, 'EMAAR SOUTH - GC05', '008', 10, null,
    '{"rowBy":"plot","qtyFrom":"villas","scopes":{"WIRING ACCESSORIES":"INSTALLATION INTERNAL WIRING ACCESSORIES(GF/FF/SF) EXCLUDE KITCHEN","WIRING ACCESSORIES · KITCHEN":"INSTALLATION INTERNAL WIRING ACCESSORIES FOR KITCHEN"},"rates":{"WIRING ACCESSORIES|3BR":360,"WIRING ACCESSORIES|4BR":425,"WIRING ACCESSORIES · KITCHEN|3BR":65,"WIRING ACCESSORIES · KITCHEN|4BR":70}}'::jsonb from ginco
  union all select 'GINCO-PAWAN-GC05-LIGHT FITTINGS', 'itemised', n, a, t, 'EMAAR SOUTH - GC05', '008', 10, null,
    '{"rowBy":"plot","qtyFrom":"villas","scopes":{"LIGHT FITTINGS":"INSTALLATION INTERNAL LIGHT FITTINGS (GF/FF/SF) EXCLUDE KITCHEN/VANITY LED LIGHTS"},"rates":{"LIGHT FITTINGS|3BR":220,"LIGHT FITTINGS|4BR":270}}'::jsonb from ginco
  union all select 'GINCO -SHAIN- GB15- SW/SO', 'itemised', n, a, t, 'EMAAR SOUTH - GB15', '003', 10, null,
    '{"rowBy":"villa","qtyFrom":"count","scopes":{"WIRING ACCESSORIES":"INSTALLATION INTERNAL WIRING ACCESSORIES"},"rates":{"WIRING ACCESSORIES|4BR":7,"WIRING ACCESSORIES|5BR":7}}'::jsonb from ginco
  union all select 'GINCO-SHAHIN-GB15-LIGHT FITTINGS', 'itemised', n, a, t, 'EMAAR SOUTH - GB15', '001', 10, null,
    '{"rowBy":"villa","qtyFrom":"count","scopes":{"LIGHT FITTINGS":"INSTALLATION INTERNAL LIGHT FITTINGS"},"rates":{"LIGHT FITTINGS|4BR":6,"LIGHT FITTINGS|5BR":6}}'::jsonb from ginco
  union all select 'GINCO -SHAIN- GB15- LIGHT FITTINGS', 'itemised', n, a, t, 'EMAAR SOUTH - GB15', '001', 10, null,
    '{"rowBy":"villa","qtyFrom":"count","scopes":{"LIGHT FITTINGS":"INSTALLATION INTERNAL LIGHT FITTINGS"},"rates":{"LIGHT FITTINGS|4BR":6,"LIGHT FITTINGS|5BR":6}}'::jsonb from ginco
  union all select 'GINCO -SHAIN- GB22- LIGHT FITTINGS', 'itemised', n, a, t, 'EMAAR SOUTH - GB22', '001', 10, null,
    '{"rowBy":"villa","qtyFrom":"count","scopes":{"LIGHT FITTINGS":"INSTALLATION INTERNAL LIGHT FITTINGS"},"rates":{"LIGHT FITTINGS|4BR":6,"LIGHT FITTINGS|5BR":6}}'::jsonb from ginco
  union all select 'GINCO -SHAIN- GB22- SW/SO', 'itemised', n, a, t, 'EMAAR SOUTH - GB22', '001', 10, null,
    '{"rowBy":"villa","qtyFrom":"count","scopes":{"WIRING ACCESSORIES":"INSTALLATION INTERNAL WIRING ACCESSORIES"},"rates":{"WIRING ACCESSORIES|4BR":7,"WIRING ACCESSORIES|5BR":7}}'::jsonb from ginco
  union all select 'GINCO GB22-ROOF WIRING', 'itemised', n, a, t, 'EMAAR SOUTH - GB22', '004', 10, null,
    '{"rowBy":"plot","qtyFrom":"villas","scopes":{"ROOF WIRING":"ROOF WIRING"},"rates":{"ROOF WIRING|4BR":250,"ROOF WIRING|5BR":250}}'::jsonb from ginco
  union all select 'GINCO -PRABHU- GB22- PLUMBING', 'itemised', n, a, t, 'EMAAR SOUTH - GB22', '003', 10, null,
    '{"rowBy":"villa","qtyFrom":"villas","floorCol":true,"scopes":{"PLUMBING FIRST FIX":"1st Fix Work (Pexpipe,Pex Elbow and Wall drain pipe for washbasin mixer, Disch washer wall CDP Pip, sink, Washing Machine)"},"rates":{"PLUMBING FIRST FIX|4BR":700,"PLUMBING FIRST FIX|5BR":700}}'::jsonb from ginco
  -- B. GINCO slab work
  union all select 'GINGO-GRAND POLO CLUB', 'slab', n, a, t, 'GRAND POLO CLUB & RESORT DEVELOPMENT-{phase}', '008', 10, null,
    '{"cols":"size_phase","split":true,"floors":{"FIRST FLOOR SLAB":"FF SLAB"},"lastNoBy":{"V.06":"008","V.07":"008","V.14":"005"},"rates":{"SOG|MEDIUM":500,"SOG|LARGE":625,"FF SLAB|LARGE":1650}}'::jsonb from ginco
  union all select 'GINGO-GRAND POLO CLUB-FF', 'slab', n, a, t, 'GRAND POLO CLUB & RESORT DEVELOPMENT-{phase}', '', 10, null,
    '{"cols":"size_phase","split":true,"floors":{"FIRST FLOOR SLAB":"FF SLAB"},"rates":{"FF SLAB|LARGE":1650}}'::jsonb from ginco
  union all select 'GINCO-PALM JABEL ALI SLAB CONDUITING', 'slab', n, a, t, 'PROJECT: PALM JABEL ALI VILLAS - FRONDS A, B, C & D', '001', 10, null,
    '{"cols":"zone","floors":{"SOG":"RAFT SLAB"},"rates":{"RAFT SLAB":1200,"FIRST FLOOR SLAB":2200,"SECOND FLOOR SLAB":1700,"ROOF FLOOR SLAB":700}}'::jsonb from ginco
  -- C. GINCO light fixing by light type
  union all select 'GINCO-ARIF-H171-LIGHT FITTINGS', 'lights', n, a, t, 'DISTRICT ONE WEST PHASE-1', '003', 10, null,
    '{"rates":{"lt_d1":10,"lt_d2_nrm":10,"lt_d2_dim":12,"lt_d3_nrm":10,"lt_d3_dim":12,"lt_d4_nrm":10,"lt_d4_dim":12,"lt_d5_nrm":10,"lt_d5_dim":12,"lt_d6_nrm":10,"lt_d6_dim":14,"lt_dl":10,"lt_dr":10,"lt_st_nrm":10,"lt_st_dim":12,"lt_chandelier":10}}'::jsonb from ginco
  -- D. China Railway (proforma first, tax invoice after approval)
  union all select 'CHINA RAILWAY - WIRING ACCESS', 'proforma', n, a, t, p, 'CR/10/26/002', 5, null,
    '{"lastProformaNo":"002","scope":"Final Fixing of Electrical Wiring Accessories - Installation & Termination of Switches and Sockets"}'::jsonb from china
  union all select 'CHINA RAILWAY-GI', 'proforma', n, a, t, p, '', 5, null,
    '{"lastProformaNo":"001","singleLine":"GI Conduit - 20 & 25mm Installation work for LPG,IMS Metering,Fire Alarm Voice & CBS ,BMS System & CCTV system work at Basement & Ground Floor","uom":"Nos","contractQty":11625,"rate":15}'::jsonb from china
  -- E. Manpower hours
  union all select 'ZABEEL CONTRATING-AL NAHDHA', 'hours', 'M/S ZABEEL CONTRACTING CO LLC', 'P.O.BOX:5812,DUBAI, UAE', 'TRN NO.100295987000003', 'JOB-221', 'INV/ZA-AL-11/26/06', 0, null,
    '{"monthInNo":true,"trades":{"15.5":"ELECTRICIAN"}}'::jsonb
  union all select 'FACADE LIGHTING-MP', 'hours', 'M/S FACADE LIGHTING SERVICES LLC', 'P.O.BOX:377251,DUBAI, UAE', 'TRN NO.100328089600003', 'FAÇADE LIGHT', 'INV/FA-11/26/01', 0, null,
    '{"monthInNo":true,"trades":{"15":"ELECTRICIAN"}}'::jsonb
  union all select 'EJAI ELECTROMECHANICAL WORKS LLC', 'hours', 'EJAI ELECTROMECHANICAL WORKS L.L.C', 'P.O.BOX:96924,INTERNATIONAL CITY, DUBAI, UAE', 'TRN-104058548900003', 'DEIRA WATERFRONT DEVELOPMENT', 'SS:EJAI:INV:11202603', 0, null,
    '{"monthInNo":true,"po":"EJAI/MEP/24-584","trades":{"16.5":"ELECTRICIAN","14.5":"HELPER"}}'::jsonb
  union all select 'MEPTRON- ELECTRICAL-NMC DIP', 'hours', 'M/S MEPTRON ELECTROMECHANICAL CONTRACTING LLC', 'DUBAI, UAE', 'TRN NO.105478809400003', 'Jackys/Carlton/NMC-DIP Electrical works', 'INV/MEP-11/26/04', 0, 'MEPTRON',
    '{"monthInNo":true,"site":"NMC-DIP","trades":{"18":"ELECTRICIAN"}}'::jsonb
  union all select 'MEPTRON- ELECTRICAL-CARLTON', 'hours', 'M/S MEPTRON ELECTROMECHANICAL CONTRACTING LLC', 'DUBAI, UAE', 'TRN NO.105478809400003', 'Jackys/Carlton/NMC-DIP Electrical works', 'INV/MEP-11/26/04', 0, 'MEPTRON',
    '{"monthInNo":true,"site":"CARLTON TOWER","trades":{"18":"ELECTRICIAN"}}'::jsonb
  union all select 'MEPTRON- ELECTRICAL-JACKYS', 'hours', 'M/S MEPTRON ELECTROMECHANICAL CONTRACTING LLC', 'DUBAI, UAE', 'TRN NO.105478809400003', 'Jackys/Carlton/NMC-DIP Electrical works', 'INV/MEP-11/26/04', 0, 'MEPTRON',
    '{"monthInNo":true,"site":"JACKYS","trades":{"18":"ELECTRICIAN"}}'::jsonb
)
insert into public.sunstar_invoice_profiles
  (client_key, client_label, format, bill_name, bill_address, bill_trn, project, last_invoice_no, retention, invoice_group, settings)
select lower(btrim(regexp_replace(label, '\s+', ' ', 'g'))), label, format, bill_name, bill_address, bill_trn, project, last_no, retention, grp, settings
from seed
on conflict (client_key) do nothing;
