/**
 * Finance features — the Finance tab, the Daily Ratio "Month" view with loan
 * EMIs, and the PDF / Excel downloads on both.
 *
 * Built 2026-12-03 and shipped hidden; RELEASED on 2026-12-10 at the owner's
 * request. To hide them on the live site again, set RELEASED to false and
 * deploy — they still show on a developer's machine (`npm run dev`).
 */
const RELEASED = true as boolean;

export const FINANCE_FEATURES: boolean = RELEASED || import.meta.env.DEV;
