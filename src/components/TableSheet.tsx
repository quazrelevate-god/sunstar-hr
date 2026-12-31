import { useEffect, useState } from "react";
import { COMPANY_DEFAULTS, fmtMoney, parseNum } from "../lib/invoice";
import type { Col, TableInvoice, TRow } from "../lib/invoiceFormats";
import { blankRow, editRow, fitWidths, grandInWords, mergeSpans, renumber, tableTotals } from "../lib/invoiceFormats";
import { EDIT, Field, MoneyField, VatField, Area, LetterheadGap, RowDelete, missing } from "./invoiceFields";

/* Editable A4 preview of the client-specific table invoices (GINCO itemised /
 * slab / light fixing, manpower hours). It mirrors lib/tablePdf.ts: the same
 * columns, merged cells and totals; every text and number can be typed over
 * before downloading. Typing in a merged cell changes its whole group. Each
 * row has a delete button in the right margin, and a deleted row can be put
 * back ("Undo delete"). Columns size themselves to their longest cell so a
 * value like "MAINTANCE" or "GF,FF,RF" stays on one line, as in the PDF. */

const MONEY = new Set(["amount", "prevTotal"]);

export function TableSheet({ doc, set, letterhead, logoUrl, stampUrl }: {
  doc: TableInvoice;
  set: <K extends keyof TableInvoice>(k: K, v: TableInvoice[K]) => void;
  /** Printing on letterhead paper: no company header on the PDF. */
  letterhead: boolean;
  logoUrl: string;
  /** Transparent stamp + signature, laid over the totals like ink. */
  stampUrl: string;
}) {
  const hours = doc.format === "hours";
  const cols = doc.columns;
  const n = cols.length;
  const widths = fitWidths(doc, 182);
  /** Rows deleted in this preview, newest last, so a slip can be undone. */
  const [trash, setTrash] = useState<{ row: TRow; at: number }[]>([]);
  // A rebuilt invoice (other format, layout or phase) has new rows: forget the old ones.
  useEffect(() => setTrash([]), [doc.format, doc.columns]);
  const spans = mergeSpans(doc);
  const t = tableTotals(doc);
  const cell = "border border-black px-1 py-[3px] align-middle";
  const head = `${cell} font-bold text-center ${hours ? "bg-[#D9D9D9]" : ""}`;
  const alignCls = (c: Col) => (c.align === "left" ? "text-left" : c.align === "right" ? "text-right" : "text-center");

  const setCell = (i: number, c: Col, v: string) => {
    if (c.merge) {
      const span = spans[c.key][i];   // i is the first row of its group
      set("rows", doc.rows.map((r, k) => (k >= i && k < i + span ? { ...r, [c.key]: v } : r)));
    } else {
      set("rows", doc.rows.map((r, k) => (k === i ? editRow(doc.format, r, c.key, v) : r)));
    }
  };
  const removeRow = (id: string) => {
    const at = doc.rows.findIndex((r) => r.id === id);
    if (at < 0) return;
    setTrash((list) => [...list, { row: doc.rows[at], at }]);
    set("rows", renumber({ ...doc, rows: doc.rows.filter((r) => r.id !== id) }));
  };
  const undoRemove = () => {
    const last = trash[trash.length - 1];
    if (!last) return;
    setTrash((list) => list.slice(0, -1));
    const rows = [...doc.rows];
    rows.splice(Math.min(last.at, rows.length), 0, last.row);
    set("rows", renumber({ ...doc, rows }));
  };

  const input = (r: TRow, i: number, c: Col) => {
    const v = r[c.key] ?? "";
    const on = (x: string) => setCell(i, c, x);
    if (MONEY.has(c.key) || (hours && (c.key === "hours" || c.key === "rate")))
      return <MoneyField value={v} onChange={on} className={`${alignCls(c)} ${c.key === "amount" ? "font-bold" : ""}`} />;
    if (c.key === "pct" || c.key === "prevPct") {
      const p = parseNum(v);
      const over = c.key === "pct" && p != null && p > 100.5;
      return (
        <div className={`flex items-center justify-center ${over ? "bg-amber-100 rounded-sm" : ""}`}
          title={over ? "Above 100% — these entries are priced over the client's rate. Check the rate or the amount." : undefined}>
          <input value={v} onChange={(e) => on(e.target.value)} inputMode="decimal" className={`${EDIT} !w-9 !mx-0 !px-0 text-right`} />
          <span className={v.trim() ? "" : "invisible"}>%</span>
        </div>
      );
    }
    if (hours && c.key === "desc") return <Area value={v} onChange={on} className="text-center" />;
    return <Field value={v} onChange={on} className={alignCls(c)} inputMode={c.num ? "decimal" : undefined} />;
  };

  const bands = cols.some((c) => c.band);
  const retentionInput = (
    <input value={doc.retentionRate} onChange={(e) => set("retentionRate", e.target.value)} inputMode="decimal" className={`${EDIT} !w-9 text-center !mx-0 !px-0`} />
  );
  const vatInput = <VatField value={doc.vatRate} onChange={(v) => set("vatRate", v)} />;
  const totalRow = (label: React.ReactNode, value: number, big = false, extra: React.ReactNode = null) => (
    <tr className={big ? "text-[12px]" : ""}>
      <td colSpan={n - 1} className={`${cell} text-right font-bold relative`}>{label}{extra}</td>
      <td className={`${cell} ${hours ? "text-center" : "text-right"} font-bold`}>{fmtMoney(value)}</td>
    </tr>
  );
  const line = "px-2 py-[3px]";

  return (
    <div className="mx-auto bg-white shadow-lg w-[794px] max-w-full p-[34px] text-black text-[11px]" style={{ fontFamily: "Helvetica, Arial, sans-serif" }}>
      {letterhead ? <LetterheadGap where="header" /> : (
        <div className="border border-black border-b-0 flex items-center gap-4 px-3 py-3">
          <img src={logoUrl} alt="" className="w-[166px] shrink-0" />
          <div className="flex-1 text-center text-[#7030A0] italic">
            <div className="text-[21px] font-bold">{COMPANY_DEFAULTS.companyName}</div>
            <div className="text-[13px]">{COMPANY_DEFAULTS.companyAddress}</div>
            <div className="text-[11px]">{COMPANY_DEFAULTS.companyContact}</div>
          </div>
        </div>
      )}

      {/* To | title | invoice number block */}
      {!hours && <div className={`border border-black border-b-0 font-bold ${line}`}>To,</div>}
      <div className={`grid grid-cols-[84fr_40fr_58fr] border border-black font-bold ${hours ? "bg-[#D9D9D9]" : ""}`}>
        <div className={`border-r border-black ${hours ? "" : "divide-y divide-black"}`}>
          {hours && <div className={line}>TO:</div>}
          <div className={line}><Area value={doc.clientName} onChange={(v) => set("clientName", v)} placeholder="Client name" /></div>
          <div className={line}><Area value={doc.clientAddress} onChange={(v) => set("clientAddress", v)}
            placeholder="Client address — type it once, it is remembered" className={missing(doc.clientAddress)} /></div>
          <div className={line}><Field value={doc.clientTrn} onChange={(v) => set("clientTrn", v)} placeholder="Client TRN line, e.g. TRN: 100…" /></div>
        </div>
        <div className="border-r border-black flex items-center px-2">
          <Area value={doc.title} onChange={(v) => set("title", v)} className="text-center text-[15px]" />
        </div>
        <div className={hours ? "" : "divide-y divide-black"}>
          <div className={line}><Field value={doc.fromName} onChange={(v) => set("fromName", v)} /></div>
          <div className={`${line} flex items-baseline gap-1`}><span className="shrink-0">INVOICE NO:</span>
            <Field value={doc.invoiceNo} onChange={(v) => set("invoiceNo", v)} placeholder="type the number" /></div>
          <div className={`${line} flex items-baseline gap-1`}><span className="shrink-0">INVOICE DATE:</span>
            <Field value={doc.invoiceDate} onChange={(v) => set("invoiceDate", v)} /></div>
          <div className={`${line} flex items-baseline gap-1`}><span className="shrink-0">TRN:</span>
            <Field value={doc.ourTrn} onChange={(v) => set("ourTrn", v)} /></div>
        </div>
      </div>

      {hours ? (
        <>
          <div className="border-x border-b border-black px-2 py-[3px] font-bold">
            <Field value={doc.banner} onChange={(v) => set("banner", v)} className="text-center text-[12px]" />
          </div>
          <div className="grid grid-cols-[30fr_94fr_58fr] border-x border-b border-black font-bold items-center mb-2">
            <div className="px-2 py-1.5 border-r border-black text-[10px]">PROJECT NAME</div>
            <div className="px-2 py-1"><Field value={doc.project} onChange={(v) => set("project", v)} placeholder="Project name" className="text-center text-[12px]" /></div>
            <div className="px-2 py-1 border-l border-black flex items-baseline gap-1"><span className="shrink-0">PO NUMBER:</span>
              <Field value={doc.po} onChange={(v) => set("po", v)} placeholder="optional" /></div>
          </div>
        </>
      ) : (
        <>
          <div className="border-x border-b border-black px-2 py-[3px] font-bold">
            <Field value={doc.project} onChange={(v) => set("project", v)} placeholder="Project (optional)" className="text-center text-[13px]" />
          </div>
          <div className="border-x border-black px-2 py-[3px] font-bold">
            <Field value={doc.banner} onChange={(v) => set("banner", v)} className="text-center text-[13px]" />
          </div>
        </>
      )}

      <table className="w-full border-collapse table-fixed text-[10.5px]">
        <colgroup>{widths.map((w, i) => <col key={i} style={{ width: `${(w / 182) * 100}%` }} />)}</colgroup>
        <thead className="text-[10px]">
          {bands ? (
            <>
              <tr>
                {cols.filter((c) => !c.band).map((c) => <th key={c.key} rowSpan={2} className={head}>{c.header}</th>)}
                <th colSpan={2} className={head}>PREV. AMOUNT</th>
                <th colSpan={2} className={head}>CURRENT AMOUNT</th>
              </tr>
              <tr>{cols.filter((c) => c.band).map((c) => <th key={c.key} className={head}>{c.header}</th>)}</tr>
            </>
          ) : <tr>{cols.map((c) => <th key={c.key} className={head}>{c.header}</th>)}</tr>}
        </thead>
        <tbody>
          {doc.rows.map((r, i) => (
            <tr key={r.id} className="group">
              {cols.map((c, ci) => {
                if (c.merge) {
                  const span = spans[c.key][i];
                  if (!span) return null;
                  return (
                    <td key={c.key} rowSpan={span} className={`${cell} font-bold cursor-text`}
                      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.querySelector("textarea")?.focus(); }}>
                      <Area value={r[c.key] ?? ""} onChange={(v) => setCell(i, c, v)} className="text-center" />
                    </td>
                  );
                }
                const last = ci === n - 1;
                return (
                  <td key={c.key} className={`${cell} ${last ? "relative" : ""}`}>
                    {input(r, i, c)}
                    {last && <RowDelete onClick={() => removeRow(r.id)} />}
                  </td>
                );
              })}
            </tr>
          ))}
          {doc.rows.length === 0 && (
            <tr><td colSpan={n} className={`${cell} text-center text-slate-500 py-4`}>No priced entries for this format — add a row, or pick another format above.</td></tr>
          )}
        </tbody>
        <tfoot>
          {hours ? (
            <>
              <tr>
                <td colSpan={2} className={`${cell} text-right font-bold`}>TOTAL HOURS</td>
                <td className={`${cell} text-center font-bold`}>{fmtMoney(t.hours)}</td>
                <td className={cell} /><td className={cell} />
              </tr>
              {totalRow("TOTAL AMOUNT EXCLUDING VAT (AED)", t.subtotal)}
              {totalRow(<span className="inline-flex items-baseline justify-end gap-0.5">VAT ({vatInput}%) AMOUNT (AED)</span>, t.vat)}
              <tr className="text-[12px]">
                <td colSpan={2} className={`${cell} font-bold bg-[#D9D9D9] text-[11px]`}>ACCOUNT DETAILS</td>
                <td colSpan={2} className={`${cell} text-right font-bold text-[10px]`}>TOTAL AMOUNT INCLUDING VAT (AED)</td>
                <td className={`${cell} text-center font-bold`}>{fmtMoney(t.grand)}</td>
              </tr>
            </>
          ) : (
            <>
              {totalRow("SUB TOTAL", t.subtotal, false,
                <img src={stampUrl} alt="Company stamp" className="absolute left-[84px] top-[3px] w-[172px] max-w-none pointer-events-none z-10" />)}
              {totalRow(<span className="inline-flex items-baseline justify-end gap-0.5">RETENTION ({retentionInput}%)</span>, t.retention)}
              {totalRow("TOTAL", t.total)}
              {totalRow(<span className="inline-flex items-baseline justify-end gap-0.5">VAT ({vatInput}%)</span>, t.vat)}
              {totalRow("GRAND TOTAL", t.grand, true)}
              <tr><td colSpan={n} className={`${cell} font-bold text-[11px] !px-2`}>IN WORDS: {grandInWords(t.grand)}</td></tr>
            </>
          )}
        </tfoot>
      </table>

      {hours && (
        <>
          <div className="border-x border-b border-black grid grid-cols-2 items-center min-h-[128px]">
            <div className="p-2 font-bold"><Area value={doc.bankLines} onChange={(v) => set("bankLines", v)} className="leading-[1.65]" /></div>
            <div className="p-2"><img src={stampUrl} alt="Company stamp" className="w-[184px]" /></div>
          </div>
          <div className="border-x border-b border-black p-2 font-bold">
            <Area value={doc.regardsLines} onChange={(v) => set("regardsLines", v)} className="leading-[1.65]" />
          </div>
        </>
      )}

      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => set("rows", [...doc.rows, blankRow(doc)])}
          className="flex-1 border border-dashed border-sky-400 text-sky-700 rounded-md py-1 text-xs font-semibold hover:bg-sky-50">
          + Add row
        </button>
        {trash.length > 0 && (
          <button type="button" onClick={undoRemove} title="Put the last deleted row back where it was"
            className="border border-dashed border-amber-400 text-amber-700 rounded-md px-3 py-1 text-xs font-semibold hover:bg-amber-50">
            ↩ Undo delete ({trash.length})
          </button>
        )}
      </div>
      <p className="mt-1 text-[10px] text-slate-500">
        Click a cell to change it. The red × at the right of a row deletes that row; it is not printed.
      </p>
      {!hours && t.rRate === 0 && (
        <p className="mt-1 text-[10px] text-slate-500">Retention is 0% — the Sub total and Retention rows are left off the PDF.</p>
      )}
      {letterhead && <LetterheadGap where="footer" />}
    </div>
  );
}
