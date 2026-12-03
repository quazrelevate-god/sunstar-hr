-- Applied to production on 2026-12-03 as migration "sunstar_finance".
-- Owner-entered finance data for the Finance tab and the Daily Ratio month
-- view. Additive and admin-only; nothing in the released app reads these
-- tables until the FINANCE_FEATURES switch (src/lib/features.ts) is on.
--
--  * sunstar_loans           company loans: one EMI per month between
--                            first_month and last_month (inclusive).
--  * sunstar_finance_months  what the owners type per month. NULL = not
--                            entered yet (the app shows an estimate);
--                            0 = entered as zero.
--  * sunstar_finance_years   per-year settings (receivables carried in).

create table if not exists public.sunstar_loans (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 120),
  emi         numeric not null check (emi >= 0),
  first_month date not null,                 -- 1st of the month of the first EMI
  last_month  date not null,                 -- 1st of the month of the last EMI
  note        text not null default '',
  sort        int  not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (first_month <= last_month)
);

create table if not exists public.sunstar_finance_months (
  year           int not null check (year between 2000 and 2100),
  month          int not null check (month between 1 and 12),
  revenue        numeric check (revenue >= 0),         -- invoiced that month
  opex           numeric check (opex >= 0),            -- operating expenses
  salaries       numeric check (salaries >= 0),
  visa           numeric check (visa >= 0),            -- manpower visa costs
  received       numeric check (received >= 0),        -- payments received in the bank
  other_payments numeric,                              -- other cash out (purchases etc.)
  emi_override   numeric check (emi_override >= 0),    -- only when it differs from the loans list
  updated_at     timestamptz not null default now(),
  primary key (year, month)
);

create table if not exists public.sunstar_finance_years (
  year               int primary key check (year between 2000 and 2100),
  opening_receivable numeric,                          -- owed by clients at 1 January
  updated_at         timestamptz not null default now()
);

alter table public.sunstar_loans          enable row level security;
alter table public.sunstar_finance_months enable row level security;
alter table public.sunstar_finance_years  enable row level security;

do $$
declare t text;
begin
  foreach t in array array['sunstar_loans', 'sunstar_finance_months', 'sunstar_finance_years'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_update', t);
    execute format('create policy %I on public.%I for select using (public.sunstar_is_admin())', t || '_admin_read', t);
    execute format('create policy %I on public.%I for insert with check (public.sunstar_is_admin())', t || '_admin_insert', t);
    execute format('create policy %I on public.%I for update using (public.sunstar_is_admin()) with check (public.sunstar_is_admin())', t || '_admin_update', t);
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.sunstar_touch_updated_at()', t || '_touch', t);
  end loop;
end $$;

drop policy if exists sunstar_loans_admin_delete on public.sunstar_loans;
create policy sunstar_loans_admin_delete on public.sunstar_loans
  for delete using (public.sunstar_is_admin());

-- Loans as given by the owners (2026-12-03).
insert into public.sunstar_loans (name, emi, first_month, last_month, note, sort)
select * from (values
  ('Deem Finance',  2700::numeric, date '2026-01-01', date '2027-12-01', 'Principal AED 50,000 · 24 EMIs (loan dated 04/12/2025)', 1),
  ('Toyota Rush',   2146::numeric, date '2026-02-01', date '2029-01-01', 'Principal AED 61,300 · 36 EMIs (from 21/02/2026)', 2),
  ('Ashok Leyland', 3040::numeric, date '2026-07-01', date '2031-06-01', 'Emirates Bank AED 152,000 · 60 EMIs (2,533 + 506, rounded) · loan taken June 2026', 3)
) as v(name, emi, first_month, last_month, note, sort)
where not exists (select 1 from public.sunstar_loans);

-- January–October 2026 from the owners' Monthly Financial Performance
-- Statement. Blank visa months are entered as 0. That sheet showed the Toyota
-- EMI as 2,416 for Aug–Oct — a typo for 2,146 (confirmed 2026-12-03) — so no
-- month overrides the loans list; Aug–Oct net cash is 270 higher than the
-- sheet's figure in each of those months.
insert into public.sunstar_finance_months (year, month, revenue, opex, salaries, visa, received, other_payments, emi_override) values
  (2026,  1, 278190.84, 123167.35,  93445.02, 16738, 297089.70, 0, null),
  (2026,  2, 251671.50, 107984.50,  94656.34,     0, 243509.30, 0, null),
  (2026,  3, 236860.50, 106828.50,  94832.88,  7707, 180174.34, 0, null),
  (2026,  4, 196661.05, 114011.16, 102905.99,  7307, 211862.91, 0, null),
  (2026,  5, 235527.89, 104224.28,  98638.54,     0, 252849.98, 0, null),
  (2026,  6, 235794.86, 107012.45,  96570.08,  5831, 264994.82, 0, null),
  (2026,  7, 229553.69,  99487.25,  98272.20,  5831, 218127.96, 0, null),
  (2026,  8, 244007.81, 116482.35, 106412.41,     0, 182556.52, 0, null),
  (2026,  9, 264880.40, 117176.23, 118857.42,     0, 199673.71, 0, null),
  (2026, 10, 315264.72, 119325.50, 116114.33, 17493, 267332.91, 0, null)
on conflict (year, month) do nothing;
