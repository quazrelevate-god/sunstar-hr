import type { WorkEntry } from "./supabase";
import { COMPANY_DEFAULTS, parseNum, round2 } from "./invoice";

/*
 * Statement of account — the page the owners attach behind every invoice
 * (their "SOA INVOICE" Excel sheet): the client, the project and period, then
 * one line per invoice with its hours, ratio, amount, retention, VAT, what
 * was received and the balance, and the balance outstanding underneath.
 *
 * The line for the invoice on screen FOLLOWS that invoice (number, date,
 * amount, retention and VAT rates) until a cell is typed over. Earlier
 * invoices are remembered on the client's profile (settings.soa) with the
 * payments typed against them, so the statement carries forward. Every cell
 * is a string and can be typed over; the calculated cells (ratio, retention,
 * sub total, VAT, total, balance, balance outstanding) recalculate while
 * they are empty and keep whatever is typed into them.
 */

export type SoaRow = {
  id: string;
  workStart: string;
  submitted: string;
  hours: string;
  ref: string;
  details: string;
  amount: string;
  payDate: string;
  paid: string;
  /** Calculated unless typed over ("" = calculate). */
  ratio: string;
  retention: string;
  subTotal: string;
  vat: string;
  total: string;
  balance: string;
  /** Rates the calculated cells of this line use. */
  rRate: string;
  vRate: string;
  /** The invoice on screen: its cells follow that invoice until typed over. */
  current?: boolean;
  touched?: string[];
};
export type SavedSoaRow = Omit<SoaRow, "id" | "current" | "touched">;

export type SoaDoc = {
  companyName: string;
  title: string;
  trnLine: string;
  clientName: string;
  clientAddress: string;
  clientTrn: string;
  date: string;
  project: string;
  period: string;
  rows: SoaRow[];
  /** Balance outstanding: "" = the total of the Balance column. */
  outstanding: string;
  paymentDue: string;
  bankLines: string;
  signLines: string;
  /** Heading fields typed over (they stop following the invoice). */
  touched: string[];
};

/** What the invoice on screen says right now. */
export type SoaLive = {
  clientName: string;
  clientAddress: string;
  clientTrn: string;
  date: string;
  project: string;
  period: string;
  row: Pick<SoaRow, "workStart" | "submitted" | "hours" | "ref" | "details" | "amount" | "rRate" | "vRate">;
};

export const SOA_HEAD_FIELDS = ["clientName", "clientAddress", "clientTrn", "date", "project", "period"] as const;
const LIVE_ROW_FIELDS = ["workStart", "submitted", "hours", "ref", "details", "amount", "rRate", "vRate"] as const;
const CALC_FIELDS = ["ratio", "retention", "subTotal", "vat", "total", "balance"] as const;
export type SoaCalcField = (typeof CALC_FIELDS)[number];

let seq = 0;
const newId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

const BLANK: SavedSoaRow = {
  workStart: "", submitted: "", hours: "", ref: "", details: "", amount: "", payDate: "", paid: "",
  ratio: "", retention: "", subTotal: "", vat: "", total: "", balance: "", rRate: "", vRate: "",
};

export const blankSoaRow = (rRate = "", vRate = "5"): SoaRow => ({ ...BLANK, id: newId(), rRate, vRate });

/** "2026-11-24" → "24.11.2026" (the statement's own date style). */
const dots = (iso: string) => iso.split("-").reverse().join(".");
const slashes = (iso: string) => iso.split("-").reverse().join("/");
const isoDay = (v: unknown) => { const d = (v ?? "").toString().slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ""; };

/** First and last working day of the entries, and their hours. */
export function entrySpan(rows: WorkEntry[]): { first: string; last: string; hours: number } {
  let first = "", last = "", hours = 0;
  for (const r of rows) {
    const a = isoDay(r.start_date) || isoDay(r.end_date), b = isoDay(r.end_date) || isoDay(r.start_date);
    if (a && (!first || a < first)) first = a;
    if (b && (!last || b > last)) last = b;
    hours += Number(r.hours ?? 0) || 0;
  }
  return { first, last, hours: round2(hours) };
}

/** The live values for the invoice on screen. */
export function soaLive(o: {
  clientName: string; clientAddress: string; clientTrn: string; project: string;
  invoiceNo: string; invoiceDate: string; details: string;
  amount: number; rRate: number; vRate: number; entries: WorkEntry[];
}): SoaLive {
  const span = entrySpan(o.entries);
  const date = o.invoiceDate.trim().replace(/\//g, ".");
  return {
    clientName: o.clientName, clientAddress: o.clientAddress, clientTrn: o.clientTrn,
    date, project: o.project,
    period: span.first ? `${slashes(span.first)}-${slashes(span.last)}` : "",
    row: {
      workStart: span.first ? dots(span.first) : "", submitted: date,
      hours: span.hours ? String(span.hours) : "", ref: o.invoiceNo.trim(), details: o.details,
      amount: round2(o.amount).toFixed(2), rRate: String(o.rRate), vRate: String(o.vRate),
    },
  };
}

/** A fresh statement: the remembered invoices, then the one on screen. */
export function buildSoa(saved: SavedSoaRow[] | undefined): SoaDoc {
  return {
    companyName: COMPANY_DEFAULTS.companyName,
    title: "STATEMENT OF ACCOUNT",
    trnLine: `Our VAT TRN No: ${COMPANY_DEFAULTS.ourTrn}`,
    clientName: "", clientAddress: "", clientTrn: "", date: "", project: "", period: "",
    rows: [...(saved ?? []).map((r) => ({ ...BLANK, ...r, id: newId() })), { ...BLANK, id: newId(), current: true, touched: [] }],
    outstanding: "",
    paymentDue: "Payment Due: Immediate",
    bankLines: [
      "Account name: SUNSTAR TECHNICAL SERVICES LLC",
      "RAK Bank / Account No : 03 3202 8838 001",
      "IBAN No : AE 850400 0003 3202 8838 001",
      "SWIFT : NRAKAEAK",
    ].join("\n"),
    signLines: ["Sunstar Technical Services LLC", "KARMEGAM.K", "General Manager"].join("\n"),
    touched: [],
  };
}

/** Two lines for one and the same invoice (same reference and project). */
export const sameInvoice = (a: SoaRow, b: SoaRow) =>
  !!a.ref.trim() && a.ref.trim().toLowerCase() === b.ref.trim().toLowerCase()
  && a.details.trim().toLowerCase() === b.details.trim().toLowerCase();

/** The statement as shown and printed: heading and the current line filled
 *  from the invoice wherever they weren't typed over. A remembered line for
 *  the very same invoice (it was downloaded before) is replaced by the
 *  current one, keeping the payment already typed against it. */
export function applyLive(doc: SoaDoc, live: SoaLive | null): SoaDoc {
  if (!live) return doc;
  const head = { ...doc };
  for (const f of SOA_HEAD_FIELDS) if (!doc.touched.includes(f)) head[f] = live[f];
  const cur0 = doc.rows.find((r) => r.current);
  if (!cur0) return head;
  const cur: SoaRow = { ...cur0 };
  const typed = new Set(cur0.touched ?? []);
  for (const f of LIVE_ROW_FIELDS) if (!typed.has(f)) cur[f] = live.row[f];
  const twin = doc.rows.find((r) => !r.current && sameInvoice(r, cur));
  if (twin) {
    if (!typed.has("payDate")) cur.payDate = twin.payDate;
    if (!typed.has("paid")) cur.paid = twin.paid;
  }
  head.rows = doc.rows.filter((r) => r !== twin).map((r) => (r.current ? cur : r));
  return head;
}

export type SoaCalc = Record<SoaCalcField, number | null> & { amount: number | null; paid: number | null; hours: number | null };

/** One line's numbers: a typed value wins, otherwise it is calculated. */
export function soaCalc(r: SoaRow): SoaCalc {
  const typed = (k: SoaCalcField) => (r[k].trim() ? parseNum(r[k]) : undefined);
  const amount = parseNum(r.amount), hours = parseNum(r.hours), paid = parseNum(r.paid);
  const rRate = parseNum(r.rRate) ?? 0, vRate = parseNum(r.vRate) ?? 0;
  const pick = (k: SoaCalcField, auto: number | null) => { const t = typed(k); return t === undefined ? (auto == null ? null : round2(auto)) : t; };
  const ratio = pick("ratio", amount != null && hours != null && hours > 0 ? amount / hours : null);
  const retention = pick("retention", amount != null ? (amount * rRate) / 100 : null);
  const subTotal = pick("subTotal", amount != null ? amount - (retention ?? 0) : null);
  const vat = pick("vat", subTotal != null ? (subTotal * vRate) / 100 : null);
  const total = pick("total", subTotal != null ? subTotal + (vat ?? 0) : null);
  const balance = pick("balance", total != null || paid != null ? (paid ?? 0) - (total ?? 0) : null);
  return { amount, hours, paid, ratio, retention, subTotal, vat, total, balance };
}

export function soaTotals(doc: SoaDoc) {
  const sum = { amount: 0, retention: 0, subTotal: 0, vat: 0, total: 0, paid: 0, balance: 0 };
  for (const r of doc.rows) {
    const c = soaCalc(r);
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += c[k] ?? 0;
  }
  for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] = round2(sum[k]);
  const typed = doc.outstanding.trim() ? parseNum(doc.outstanding) : null;
  return { ...sum, outstanding: typed ?? sum.balance, outstandingTyped: doc.outstanding.trim() !== "" };
}

/** The retention columns show only when some line carries retention
 *  (manpower invoices have none — their statement has no such columns). */
export const soaHasRetention = (doc: SoaDoc) => doc.rows.some((r) => (soaCalc(r).retention ?? 0) !== 0);

/** "RETENTION (10%)" when every line uses the same rate, else "RETENTION". */
export function retentionHead(doc: SoaDoc): string {
  const rates = new Set(doc.rows.filter((r) => (soaCalc(r).retention ?? 0) !== 0 && !r.retention.trim()).map((r) => parseNum(r.rRate) ?? 0));
  return rates.size === 1 ? `RETENTION (${[...rates][0]}%)` : "RETENTION";
}
export function vatHead(doc: SoaDoc): string {
  const rates = new Set(doc.rows.filter((r) => parseNum(r.amount) != null && !r.vat.trim()).map((r) => parseNum(r.vRate) ?? 0));
  return rates.size === 1 ? `VAT ${[...rates][0]}% (AED)` : "VAT (AED)";
}

const hasContent = (r: SoaRow) => [r.ref, r.amount, r.paid, r.details, r.total].some((v) => v.trim());

/** What to remember on the client's profile: every line with something on
 *  it, as shown (the current line with its live values). Newest 60. */
export function soaToSave(view: SoaDoc): SavedSoaRow[] {
  return view.rows.filter(hasContent).slice(-60).map((r) => {
    const { id: _id, current: _c, touched: _t, ...rest } = r;
    return rest;
  });
}

/* ------------------------------------------------------------ columns */

export type SoaCol = {
  key: keyof SavedSoaRow;
  header: string;
  /** Width in mm on the landscape page; 0 = takes the rest. */
  w: number;
  kind: "text" | "num" | "money" | "calc";
};

export function soaColumns(doc: SoaDoc): SoaCol[] {
  const retention = soaHasRetention(doc);
  return [
    { key: "workStart", header: "Work start Date", w: 16.5, kind: "text" },
    { key: "submitted", header: "Invoice Submission Date", w: 17, kind: "text" },
    { key: "hours", header: "Total Hrs", w: 12, kind: "num" },
    { key: "ratio", header: "Hrs Ratio", w: 12, kind: "calc" },
    { key: "ref", header: "Invoice Reference", w: 29, kind: "text" },
    { key: "details", header: "Project Details", w: 0, kind: "text" },
    { key: "amount", header: "Invoice Amount (AED)", w: 18, kind: "money" },
    ...(retention ? [
      { key: "retention", header: retentionHead(doc), w: 17, kind: "calc" } as SoaCol,
      { key: "subTotal", header: "SUB TOTAL", w: 18, kind: "calc" } as SoaCol,
    ] : []),
    { key: "vat", header: vatHead(doc), w: 15, kind: "calc" },
    { key: "total", header: "Total Amount Including VAT", w: 19, kind: "calc" },
    { key: "payDate", header: "Payment Received (Date)", w: 17, kind: "text" },
    { key: "paid", header: "Payment Received (AED)", w: 18, kind: "money" },
    { key: "balance", header: "Balance (AED)", w: 19, kind: "calc" },
  ];
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A statement cell as printed. Calculated cells take the line's numbers. */
export function soaCellText(r: SoaRow, c: SoaCol, calc: SoaCalc = soaCalc(r)): string {
  const raw = (r[c.key] ?? "").toString();
  if (c.kind === "text") return raw.trim();
  if (c.kind === "calc") {
    const n = calc[c.key as SoaCalcField];
    return n == null ? raw.trim() : money(n);
  }
  const n = parseNum(raw);
  if (n == null) return raw.trim();
  return c.kind === "money" ? money(n) : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** Width of every statement column in mm for a table `total` mm wide. */
export function soaWidths(cols: SoaCol[], total: number): number[] {
  const fixed = cols.reduce((t, c) => t + c.w, 0);
  return cols.map((c) => (c.w > 0 ? c.w : Math.max(30, total - fixed)));
}
