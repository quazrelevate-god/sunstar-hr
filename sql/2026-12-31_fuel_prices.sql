-- NOT YET APPLIED to production. Run it BEFORE deploying the app version that
-- uses it: the Backup button reads this table and stops if it is missing.
-- Additive: one new, empty table; nothing existing is changed.
--
-- The owners' request (31 Dec 2026): petrol and diesel prices change every
-- month, so each month's price per litre is kept with the vehicle register.
-- One row per month, shared by all vehicles.
create table if not exists public.sunstar_fuel_prices (
  month      date primary key check (extract(day from month) = 1),   -- first day of the month
  petrol     numeric(6,3) check (petrol > 0),                        -- AED per litre
  diesel     numeric(6,3) check (diesel > 0),                        -- AED per litre
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.sunstar_fuel_prices enable row level security;
revoke all on public.sunstar_fuel_prices from anon;
grant select, insert, update, delete on public.sunstar_fuel_prices to authenticated;

drop trigger if exists sunstar_fuel_prices_touch on public.sunstar_fuel_prices;
create trigger sunstar_fuel_prices_touch before update on public.sunstar_fuel_prices
  for each row execute function public.sunstar_touch_updated_at();

-- Admin only, like the rest of the vehicle register.
drop policy if exists sunstar_fuel_prices_admin_all on public.sunstar_fuel_prices;
create policy sunstar_fuel_prices_admin_all on public.sunstar_fuel_prices for all to authenticated
  using (public.sunstar_is_admin()) with check (public.sunstar_is_admin());
