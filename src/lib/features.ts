/**
 * Finance features — the Finance tab, the Daily Ratio "Month" view with loan
 * EMIs, and the PDF / Excel downloads on both.
 *
 * Built 2026-12-03 but HIDDEN on the live site until the client settles
 * payment (owner request). They always show on a developer's machine
 * (`npm run dev`) so they can be demoed. To release: set RELEASED to true
 * and deploy — no other change needed.
 */
const RELEASED = false as boolean;

export const FINANCE_FEATURES: boolean = RELEASED || import.meta.env.DEV;
