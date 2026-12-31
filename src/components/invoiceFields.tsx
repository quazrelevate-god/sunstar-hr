import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fmtMoney, parseNum } from "../lib/invoice";
import type { BillingClient } from "../lib/invoice";

/* Inline editable controls — look like plain invoice text until hovered/focused. */
export const EDIT =
  "w-full bg-transparent rounded-sm px-1 -mx-1 border border-transparent outline-none " +
  "hover:border-dashed hover:border-sky-400 focus:border-sky-500 focus:bg-sky-50/70 placeholder:text-slate-400 placeholder:font-normal";

export function Field({ value, onChange, className = "", placeholder, inputMode, label }: {
  value: string; onChange: (v: string) => void; className?: string; placeholder?: string;
  inputMode?: "decimal" | "text";
  /** Name for screen readers when the box has no visible label of its own. */
  label?: string;
}) {
  return (
    <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
      inputMode={inputMode} aria-label={label} className={`${EDIT} ${className}`} />
  );
}

/** The VAT % in an invoice's totals. Drawn as a box (the other fields look like
 *  plain text until hovered) so it is clear the rate can be changed. Only a
 *  number is kept: "5%" or "5." would otherwise be read as no VAT at all. */
export function VatField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <input value={value} inputMode="decimal" aria-label="VAT percent" title="Click to change the VAT %"
      onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
      onFocus={(e) => e.target.select()}
      onBlur={() => { const n = parseFloat(value); const v = Number.isFinite(n) ? String(n) : "0"; if (v !== value) onChange(v); }}
      className="w-11 text-center font-bold rounded border border-sky-500 bg-sky-50 px-0.5 outline-none hover:bg-sky-100 focus:ring-2 focus:ring-sky-300" />
  );
}

/** Number field: shows "1,250.00" when idle, the raw typed value while editing. */
export function MoneyField({ value, onChange, className = "", label }: {
  value: string; onChange: (v: string) => void; className?: string; label?: string;
}) {
  const [focused, setFocused] = useState(false);
  const n = parseNum(value);
  return (
    <input value={focused || n == null ? value : fmtMoney(n)} inputMode="decimal" aria-label={label}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={(e) => onChange(e.target.value)} className={`${EDIT} ${className}`} />
  );
}

export function Area({ value, onChange, className = "", placeholder, label }: {
  value: string; onChange: (v: string) => void; className?: string; placeholder?: string; label?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea ref={ref} rows={1} value={value} onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder} aria-label={label} className={`${EDIT} resize-none overflow-hidden leading-snug ${className}`} />
  );
}

/** Billing-client name with a type-ahead list of saved clients. */
export function ClientNameField({ value, onChange, clients, onPick }: {
  value: string; onChange: (v: string) => void; clients: BillingClient[]; onPick: (c: BillingClient) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const q = value.trim().toLowerCase();
  const matches = (q
    ? [...clients.filter((c) => c.name.toLowerCase().startsWith(q)),
       ...clients.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q))]
    : clients
  ).filter((c) => c.name.toLowerCase() !== q).slice(0, 8);

  return (
    <div className="relative" ref={wrap}>
      <Area value={value} placeholder="Client name — type to pick a saved client"
        onChange={(v) => { onChange(v); setOpen(true); }} />
      {open && matches.length > 0 && (
        <ul className="absolute left-0 right-0 top-full mt-1 z-10 bg-white border border-slate-200 rounded-lg shadow-xl py-1 font-normal normal-case">
          {matches.map((c) => (
            <li key={c.id}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); onPick(c); setOpen(false); }}
                className="w-full text-left px-3 py-2 hover:bg-sky-50">
                <div className="text-[12px] font-semibold text-slate-900">{c.name}</div>
                <div className="text-[11px] text-slate-500">
                  {[c.address, c.trn && `TRN ${c.trn}`].filter(Boolean).join(" · ") || "No address saved"}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Delete button for one row of an invoice table. Always visible in the
 *  margin to the right of the row (it is not part of the PDF) — users did not
 *  find the old hover-only "×". Put it in the row's last cell, which must be
 *  `relative`. */
export function RowDelete({ onClick, title = "Delete this row" }: { onClick: () => void; title?: string }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick}
      className="absolute -right-[26px] top-1/2 -translate-y-1/2 w-[19px] h-[19px] flex items-center justify-center rounded-full
        border border-red-200 bg-red-50 text-red-600 font-bold text-[13px] leading-none font-sans
        hover:bg-red-600 hover:border-red-600 hover:text-white transition-colors">×</button>
  );
}

/** Amber wash on a box the invoice needs but nobody has filled yet (the
 *  client's address): seen at once, typed once, remembered. */
export const missing = (v: string) => (v.trim() ? "" : "!bg-amber-100 !border-amber-300 placeholder:!text-amber-700");

/** On-screen stand-in for the pre-printed part of letterhead paper: the PDF
 *  leaves this area empty so the paper's own header / footer shows. */
export function LetterheadGap({ where, className = "" }: { where: "header" | "footer"; className?: string }) {
  return (
    <div className={`${where === "header" ? "h-[128px] mb-2" : "h-[62px] mt-3"} rounded border border-dashed border-slate-300 bg-slate-50
      flex items-center justify-center text-[11px] font-normal not-italic text-slate-400 select-none ${className}`}>
      {where === "header" ? "Letterhead header — left blank on the PDF" : "Letterhead footer — left blank on the PDF"}
    </div>
  );
}
