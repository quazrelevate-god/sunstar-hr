import { useEffect, useRef, useState } from "react";
import { fmtMoney, parseNum, round2 } from "../lib/invoice";
import { soaCalc, soaColumns, soaTotals, soaWidths } from "../lib/soa";
import type { SavedSoaRow, SoaCol, SoaDoc, SoaRow } from "../lib/soa";
import { EDIT, Field, MoneyField, Area, RowDelete } from "./invoiceFields";

/* Editable preview of the statement of account — the landscape page printed
 * after the invoice (lib/soaPdf.ts draws the same thing). Every heading,
 * line and number can be typed over; lines can be added and deleted. The
 * calculated cells show their result until something is typed into them
 * (shown in blue); emptying the box brings the calculation back. */

const TABLE_MM = 273;
/** The landscape page on screen, at the same scale as the invoice sheet above it. */
const SHEET_PX = 1123;

/** A calculated number that can be typed over. */
function CalcField({ value, auto, onChange, className = "", label }: {
  value: string; auto: number | null; onChange: (v: string) => void; className?: string; label?: string;
}) {
  const [focused, setFocused] = useState(false);
  const typed = value.trim() !== "";
  const n = typed ? parseNum(value) : auto;
  const shown = focused
    ? (typed ? value : auto == null ? "" : String(round2(auto)))
    : (n == null ? value : fmtMoney(n));
  return (
    <input value={shown} inputMode="decimal" aria-label={label}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={(e) => onChange(e.target.value)}
      title={typed ? "Typed over — empty the box to calculate it again" : "Calculated — type to change it"}
      className={`${EDIT} ${typed ? "text-sky-700" : ""} ${className}`} />
  );
}

export function SoaSheet({ doc, onHead, onRow, onRemove, onAdd, logoUrl, stampUrl }: {
  /** The statement as it will print (heading and current line already follow the invoice). */
  doc: SoaDoc;
  onHead: (field: keyof SoaDoc, value: string) => void;
  onRow: (id: string, field: keyof SavedSoaRow, value: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
  logoUrl: string;
  stampUrl: string;
}) {
  const cols = soaColumns(doc);
  const widths = soaWidths(cols, TABLE_MM);
  const amountAt = cols.findIndex((c) => c.key === "amount");
  const t = soaTotals(doc);
  const sums = t as unknown as Record<string, number>;
  const cell = "border border-black px-1 py-[3px] align-middle";
  const head = `${cell} font-bold text-center bg-[#DDEBF7] text-[9px] leading-tight`;
  const xAmount = widths.slice(0, amountAt).reduce((a, b) => a + b, 0);
  const sign = doc.signLines.split("\n");

  // The page is drawn at its real proportions and shrunk as a whole when the
  // window is narrower, so no column is ever squeezed or cut off.
  const frame = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => setZoom(Math.min(1, Math.max(0.45, el.clientWidth / SHEET_PX)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const input = (r: SoaRow, c: SoaCol) => {
    const on = (v: string) => onRow(r.id, c.key, v);
    const v = r[c.key] ?? "";
    if (c.kind === "calc") return <CalcField value={v} auto={soaCalc(r)[c.key as "ratio"]} onChange={on} className="text-center" label={c.header} />;
    if (c.kind === "money") return <MoneyField value={v} onChange={on} className="text-center" label={c.header} />;
    if (c.key === "details") return <Area value={v} onChange={on} label={c.header} />;
    return <Field value={v} onChange={on} className="text-center" inputMode={c.kind === "num" ? "decimal" : undefined} label={c.header} />;
  };

  return (
    <div className="mx-auto mt-6" ref={frame}>
      <div className="mx-auto max-w-[1123px] mb-2 text-xs text-slate-600">
        <span className="font-bold text-brand-ink">Statement of account</span> — printed as the page after the invoice
        (landscape, with its own Sunstar heading). The line marked <span className="text-sky-600">●</span> follows the invoice above;
        earlier invoices and the payments you type are remembered for next time. Click anything to change it.
      </div>
      <div className="mx-auto bg-white shadow-lg w-[1123px] px-[45px] py-[36px] text-black text-[11px]"
        style={{ fontFamily: "Helvetica, Arial, sans-serif", zoom }}>
        {/* Heading */}
        <div className="relative min-h-[62px]">
          <img src={logoUrl} alt="" className="absolute left-0 top-0 w-[166px]" />
          <div className="mx-auto w-[60%] text-center font-bold">
            <Field value={doc.companyName} onChange={(v) => onHead("companyName", v)} className="text-center text-[18px]" />
            <Field value={doc.title} onChange={(v) => onHead("title", v)} className="text-center text-[14px]" />
            <Field value={doc.trnLine} onChange={(v) => onHead("trnLine", v)} className="text-center text-[11px]" />
          </div>
        </div>

        {/* Client / project / period */}
        <div className="grid grid-cols-[92px_1fr_190px] gap-y-0.5 mt-3 text-[11.5px]">
          <div className="font-bold pt-[3px]">Client</div>
          <div>
            <Area value={doc.clientName} onChange={(v) => onHead("clientName", v)} placeholder="Client name" />
            <Area value={doc.clientAddress} onChange={(v) => onHead("clientAddress", v)} placeholder="Address" />
            <Field value={doc.clientTrn} onChange={(v) => onHead("clientTrn", v)} placeholder="Client TRN line" />
          </div>
          <div className="flex items-baseline gap-0.5 font-bold self-start">
            <span className="shrink-0 ml-auto">Date:</span>
            <Field value={doc.date} onChange={(v) => onHead("date", v)} className="!w-[92px]" label="Statement date" />
          </div>
          <div className="font-bold pt-[3px]">Project</div>
          <div className="col-span-2 font-bold"><Field value={doc.project} onChange={(v) => onHead("project", v)} placeholder="Project" /></div>
          <div className="font-bold pt-[3px]">Period</div>
          <div className="col-span-2"><Field value={doc.period} onChange={(v) => onHead("period", v)} placeholder="dd/mm/yyyy-dd/mm/yyyy" /></div>
        </div>

        {/* Invoices */}
        <table className="w-full border-collapse table-fixed text-[9.5px] mt-2">
          <colgroup>{widths.map((w, i) => <col key={i} style={{ width: `${(w / TABLE_MM) * 100}%` }} />)}</colgroup>
          <thead>
            <tr>{cols.map((c) => <th key={c.key} className={head}>{c.header}</th>)}</tr>
          </thead>
          <tbody>
            {doc.rows.map((r) => (
              <tr key={r.id}>
                {cols.map((c, ci) => (
                  <td key={c.key} className={`${cell} ${ci === 0 || ci === cols.length - 1 ? "relative" : ""}`}>
                    {ci === 0 && r.current && (
                      <span className="absolute -left-4 top-1/2 -translate-y-1/2 text-sky-600 text-[11px] select-none"
                        title="This invoice — the line follows the invoice above until you type over a cell">●</span>
                    )}
                    {input(r, c)}
                    {ci === cols.length - 1 && <RowDelete title="Delete this line" onClick={() => onRemove(r.id)} />}
                  </td>
                ))}
              </tr>
            ))}
            {doc.rows.length === 0 && (
              <tr><td colSpan={cols.length} className={`${cell} text-center text-slate-500 py-3`}>No lines — add one below.</td></tr>
            )}
          </tbody>
          <tfoot>
            <tr className="bg-[#D9D9D9] font-bold text-center text-[11.5px]">
              <td colSpan={amountAt} className={cell}>TOTAL</td>
              {cols.slice(amountAt).map((c) => (
                <td key={c.key} className={cell}>{c.key === "payDate" ? "" : fmtMoney(sums[c.key] ?? 0)}</td>
              ))}
            </tr>
          </tfoot>
        </table>
        <button type="button" onClick={onAdd}
          className="mt-1.5 w-full border border-dashed border-sky-400 text-sky-700 rounded-md py-1 text-xs font-semibold hover:bg-sky-50">
          + Add line (another invoice or payment)
        </button>

        {/* Balance outstanding */}
        <div className="mt-3 grid grid-cols-[66fr_32fr] border border-black bg-[#D9D9D9] font-bold text-[#DE0000] text-[14px]"
          style={{ marginLeft: `${(Math.max(0, xAmount - 66) / TABLE_MM) * 100}%`, width: `${(98 / TABLE_MM) * 100}%` }}>
          <div className="px-2 py-1 text-right border-r border-black">Balance Outstanding</div>
          <div className="px-1 py-[3px]">
            <CalcField value={doc.outstanding} auto={t.balance} onChange={(v) => onHead("outstanding", v)} className="text-center !text-[#DE0000]" label="Balance Outstanding" />
          </div>
        </div>

        {/* Payment terms, bank details, signature */}
        <div className="mt-5 grid grid-cols-[1fr_270px] gap-6 text-[11.5px]">
          <div>
            <div className="font-bold"><Field value={doc.paymentDue} onChange={(v) => onHead("paymentDue", v)} placeholder="Payment terms" /></div>
            <div className="font-bold underline mt-1.5">Bank Details:</div>
            <Area value={doc.bankLines} onChange={(v) => onHead("bankLines", v)} className="leading-[1.6]" />
          </div>
          <div className="text-center">
            <div className="font-bold">
              <Field value={sign[0] ?? ""} onChange={(v) => onHead("signLines", [v, ...sign.slice(1)].join("\n"))} className="text-center" />
            </div>
            <img src={stampUrl} alt="Company stamp" className="mx-auto w-[166px] -my-0.5" />
            <Area value={sign.slice(1).join("\n")} onChange={(v) => onHead("signLines", [sign[0] ?? "", v].join("\n"))} className="text-center leading-[1.5]" />
          </div>
        </div>
      </div>
    </div>
  );
}
