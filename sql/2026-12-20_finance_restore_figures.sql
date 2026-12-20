-- Finance statement — three typed figures put back (2026-12-20).
--
-- Record of a data fix already applied to production; safe to run again.
--
-- Three cells of the 2026 statement had been emptied since the owners' sheet
-- was loaded on 2026-12-03, so the Finance tab was showing an estimate (and,
-- for October, the app's own finalized work) in their place. The owner
-- confirmed the figures of the 3 December sheet:
--
--   February  visa costs        0.00
--   August    revenue invoiced  244,007.81
--   October   revenue invoiced  315,264.72
--
-- From this date the app no longer estimates anything: an empty cell counts
-- as zero and a month with nothing typed stays blank (see src/lib/finance.ts).
-- The opening-receivables table (sunstar_finance_years) is no longer read by
-- the app — "Still to collect" is left empty at the owners' request — and is
-- kept as it is.

update public.sunstar_finance_months set visa = 0
 where year = 2026 and month = 2 and visa is null;

update public.sunstar_finance_months set revenue = 244007.81
 where year = 2026 and month = 8 and revenue is null;

update public.sunstar_finance_months set revenue = 315264.72
 where year = 2026 and month = 10 and revenue is null;
