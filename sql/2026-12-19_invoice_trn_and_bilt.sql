-- 2026-12-19 — data fixes that go with the invoice changes of that day.
-- Both statements are safe to run again (they only touch rows still in the old state).

-- 1. The client's tax number is printed as "TRN: …", not "VAT # …" (owner request).
--    The app also converts the label when it builds an invoice; this keeps the
--    stored profiles in step. Other labels ("TRN NO.", "TRN-") are each client's
--    own wording and stay as they are.
update sunstar_invoice_profiles
   set bill_trn = regexp_replace(bill_trn, '^\s*VAT\s*#?\s*', 'TRN: ')
 where bill_trn ~* '^\s*VAT\s*#';

-- 2. BILT sites are billed to BILT MIDDLE EAST LLC (the owners' own "BILT INVOICE"
--    sheet, and the billing client saved in sunstar_invoice_clients). Their
--    profiles had been saved with the site name and no address, so the invoice's
--    "To" block printed "BILT EDEN -DEVA" with nothing under it.
update sunstar_invoice_profiles
   set bill_name = 'BILT MIDDLE EAST LLC',
       bill_address = 'P.O.BOX:239, DUBAI, UAE',
       bill_trn = 'TRN: 100223251800003'
 where client_key in ('bilt eden -deva', 'bilt-portland difc-j268')
   and coalesce(bill_address, '') = '';

-- No schema change: the statement of account printed behind an invoice keeps its
-- lines in sunstar_invoice_profiles.settings -> 'soa' (jsonb).
