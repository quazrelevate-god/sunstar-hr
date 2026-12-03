import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { CellInput, RowInput } from "jspdf-autotable";
import type { Loan, MonthCalc, Statement, Totals } from "./finance";
import { MONTH_NAMES, loanMonths, loanPeriod, money, pct } from "./finance";
import { EXPENSE_PER_HOUR, LOW_RATIO } from "./rate";

/*
 * Downloads for the Finance statement and the Daily Ratio summary.
 * Excel files keep LIVE FORMULAS (with the computed value cached, so phone
 * previews still show numbers): the owners can change a figure in Excel and
 * watch the totals follow. PDFs mirror what's on screen.
 * Loaded lazily — xlsx and jspdf only download when someone exports.
 */

type RGB = [number, number, number];
const AMBER: RGB = [251, 191, 36];
const AMBER_SOFT: RGB = [255, 251, 235];
const SKY: RGB = [224, 242, 254];
const RED: RGB = [220, 38, 38];
const GREEN_HEAD: RGB = [187, 247, 208];
const ORANGE_HEAD: RGB = [254, 215, 170];
const ROSE_HEAD: RGB = [254, 205, 211];
const GREY: RGB = [120, 120, 120];
const YELLOW: RGB = [254, 240, 138];

const num = (n: number, digits = 2) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
const col = (c: number) => XLSX.utils.encode_col(c);
const todayDMY = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai" }).format(new Date());

/* ======================================================== DAILY RATIO */

export type RatioSheet = {
  label: string;
  /** One day → "PER DAY" wording; otherwise "TOTAL". */
  single: boolean;
  rows: { project: string; hours: number; amount: number; ratio: number; leader: string }[];
  hours: number;
  amount: number;
  ratio: number;
  /** hours × 13 */
  labour: number;
  /** Loan EMIs (month view only; empty otherwise). */
  emis: { name: string; period: string; emi: number }[];
  expenses: number;
  achieve: number;
  fileTag: string;   // e.g. "2026-11" or "2026-11-25"
};

export function ratioWorkbook(s: RatioSheet): XLSX.WorkBook {
  const ws: XLSX.WorkSheet = {};
  const put = (addr: string, cell: XLSX.CellObject) => { ws[addr] = cell; };
  const text = (addr: string, v: string) => put(addr, { t: "s", v });
  const n = (addr: string, v: number, f?: string, z?: string) => put(addr, { t: "n", v, ...(f ? { f } : {}), ...(z ? { z } : {}) });

  text("A1", "DAILY RATIO SUMMARY");
  text("A2", s.label);
  ["SR.NO", "Project", "Total Hrs", "Ratio", "TEAM LEADER", "Amount (AED)"].forEach((h, c) => text(`${col(c)}3`, h));

  const first = 4;
  s.rows.forEach((r, i) => {
    const row = first + i;
    n(`A${row}`, i + 1);
    text(`B${row}`, r.project.toUpperCase());
    n(`C${row}`, r.hours);
    n(`D${row}`, r.ratio, `IFERROR(F${row}/C${row},0)`, "0.0");
    text(`E${row}`, r.leader);
    n(`F${row}`, r.amount, undefined, "#,##0.00");
  });
  const last = first + Math.max(s.rows.length, 1) - 1;

  // Footer: label in B, value in C.
  let row = last + 1;
  const line = (label: string, v: number, f?: string, z = "#,##0.00") => { text(`B${row}`, label); n(`C${row}`, v, f, z); return row++; };
  const rAmount = line("TOTAL AMOUNT", s.amount, `SUM(F${first}:F${last})`);
  const rHours = line("TOTAL HOURS", s.hours, `SUM(C${first}:C${last})`, "#,##0.##");
  line("RATIO", s.ratio, `IFERROR(C${rAmount}/C${rHours},0)`);
  const rRate = line("PER HOUR EXPENSES", EXPENSE_PER_HOUR);
  const rLabour = line(`HOURS EXPENSES (hours × ${EXPENSE_PER_HOUR})`, s.labour, `C${rHours}*C${rRate}`);
  const emiRows = s.emis.map((e, i) => line(`EMI-${i + 1} · ${e.name.toUpperCase()} (${e.period})`, e.emi));
  const rExp = line(s.single ? "PER DAY EXPENSES" : "TOTAL EXPENSES", s.expenses,
    emiRows.length ? `C${rLabour}+SUM(C${emiRows[0]}:C${emiRows[emiRows.length - 1]})` : `C${rLabour}`);
  line(s.single ? "PER DAY ACHIEVE" : "TOTAL ACHIEVE", s.achieve, `C${rAmount}-C${rExp}`);

  ws["!ref"] = `A1:F${row - 1}`;
  ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } }];
  ws["!cols"] = [{ wch: 7 }, { wch: 46 }, { wch: 14 }, { wch: 9 }, { wch: 34 }, { wch: 15 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Daily Ratio");
  return wb;
}

export function ratioPdf(s: RatioSheet): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setProperties({ title: `Daily Ratio Summary — ${s.label}`, author: "Sunstar Technical Services LLC" });
  const M = 12;
  const lab = (text: string, styles: object = {}): CellInput =>
    ({ content: text, colSpan: 2, styles: { halign: "right", fontStyle: "bold", ...styles } });
  const value = (text: string, styles: object = {}): CellInput =>
    ({ content: text, colSpan: 2, styles: { halign: "center", fontStyle: "bold", ...styles } });

  const body: RowInput[] = s.rows.length === 0
    ? [[{ content: `No priced entries for ${s.label}.`, colSpan: 5, styles: { halign: "center", textColor: GREY, cellPadding: 8 } }]]
    : s.rows.map((r, i) => [
      { content: String(i + 1), styles: { halign: "center" } },
      r.project.toUpperCase(),
      { content: num(r.hours), styles: { halign: "center" } },
      { content: num(r.ratio, 1), styles: { halign: "center", fontStyle: "bold", fillColor: SKY, textColor: r.ratio < LOW_RATIO ? RED : 0 } },
      { content: r.leader || "—", styles: { fontSize: 7.5, textColor: r.ratio < EXPENSE_PER_HOUR ? RED : 0, fontStyle: r.ratio < EXPENSE_PER_HOUR ? "bold" : "normal" } },
    ]);

  const small = { fontSize: 8, fontStyle: "normal" as const };
  const foot: RowInput[] = [
    [lab("TOTAL AMOUNT"), value(money(s.amount)), ""],
    [lab("TOTAL HOURS"), value(num(s.hours)), ""],
    [lab("RATIO"), value(s.hours > 0 ? money(s.ratio) : "—", { textColor: [30, 64, 175] }), ""],
    [lab("PER HOUR EXPENSES", small), value(money(EXPENSE_PER_HOUR), small), ""],
    ...(s.emis.length ? [[lab(`HOURS EXPENSES (hours × ${EXPENSE_PER_HOUR})`, small), value(money(s.labour), small), ""]] : []),
    ...s.emis.map((e, i): RowInput => [
      { content: `EMI-${i + 1}`, styles: { halign: "center", ...small } },
      { content: `${e.name.toUpperCase()}  ·  EMI ${e.period}`, styles: { ...small } },
      value(money(e.emi), small), "",
    ]),
    [lab(s.single ? "PER DAY EXPENSES" : "TOTAL EXPENSES", { fontSize: 8.5 }), value(money(s.expenses), { fontSize: 8.5 }), ""],
    [lab(s.single ? "PER DAY ACHIEVE" : "TOTAL ACHIEVE"),
      value(money(s.achieve), { textColor: s.achieve < 0 ? RED : [4, 120, 87], ...(s.emis.length ? { fillColor: YELLOW, fontSize: 10.5 } : {}) }), ""],
  ];

  autoTable(doc, {
    startY: M,
    margin: { left: M, right: M, top: M, bottom: M },
    theme: "grid",
    head: [
      [{ content: "DAILY RATIO SUMMARY", colSpan: 5, styles: { fillColor: AMBER, fontSize: 15, halign: "center", cellPadding: 2.5 } }],
      [{ content: s.label, colSpan: 5, styles: { fillColor: AMBER_SOFT, fontSize: 9.5, halign: "center" } }],
      ["SR.NO", "Project", "Total Hrs", "Ratio", "TEAM LEADER"].map((h) => ({ content: h, styles: { halign: "center" as const } })),
    ],
    body: [...body, ...foot],
    styles: { font: "helvetica", fontSize: 8.5, textColor: 0, lineColor: [170, 170, 170], lineWidth: 0.2, cellPadding: 1.6, valign: "middle" },
    headStyles: { fillColor: [245, 247, 250], textColor: 0, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 14 }, 1: { cellWidth: "auto" }, 2: { cellWidth: 22 }, 3: { cellWidth: 18 }, 4: { cellWidth: 48 } },
    showHead: "firstPage",
  });
  doc.setFontSize(7);
  doc.setTextColor(...GREY);
  doc.text(`Sunstar Technical Services LLC · generated ${todayDMY()}`, M, 297 - 6);
  return doc;
}

export function downloadRatioXlsx(s: RatioSheet) { XLSX.writeFile(ratioWorkbook(s), `Sunstar_Daily_Ratio_${s.fileTag}.xlsx`); }
export function downloadRatioPdf(s: RatioSheet) { ratioPdf(s).save(`Sunstar_Daily_Ratio_${s.fileTag}.pdf`); }

/* ================================================== FINANCE STATEMENT */

const STATUS = (m: MonthCalc) => {
  const inputs = [m.revenue, m.opex, m.salaries, m.visa, m.received, m.other_payments];
  const est = inputs.filter((c) => c.source === "estimate").length;
  return est === 0 ? "Entered" : est === inputs.length ? "Estimate" : "Part estimate";
};

/*  A Month | B Revenue | C Operating | D Salaries | E Visa | F Total exp | G Profit | H Margin
 *  I Received | J EMIs | K Other | L Net cash | M Cumulative cash | N Still to collect | O Status */
export function statementWorkbook(st: Statement, loans: Loan[], tag = ""): XLSX.WorkBook {
  const ws: XLSX.WorkSheet = {};
  const text = (addr: string, v: string) => { ws[addr] = { t: "s", v }; };
  const n = (addr: string, v: number, f?: string, z = "#,##0.00") => { ws[addr] = { t: "n", v, ...(f ? { f } : {}), z }; };

  text("A1", `MONTHLY FINANCIAL PERFORMANCE STATEMENT – ${st.year}${tag ? ` (${tag})` : ""}`);
  text("A2", `Sunstar Technical Services LLC · amounts in AED · generated ${todayDMY()}`);
  text("A3", "Receivables carried in (owed by clients at 1 January)");
  n("F3", st.opening);
  text("B5", "PROFIT"); text("I5", "CASH"); text("N5", "RECEIVABLES");
  ["Month", "Revenue invoiced", "Operating expenses", "Salaries", "Visa costs", "Total expenses", "Profit", "Margin %",
    "Payments received", "Loan EMIs", "Other payments", "Net cash", "Cumulative cash", "Still to collect", "Status",
  ].forEach((h, c) => text(`${col(c)}6`, h));

  const first = 7;
  st.months.forEach((m, i) => {
    const r = first + i;
    text(`A${r}`, MONTH_NAMES[m.month - 1]);
    n(`B${r}`, m.revenue.value); n(`C${r}`, m.opex.value); n(`D${r}`, m.salaries.value); n(`E${r}`, m.visa.value);
    n(`F${r}`, m.totalExpenses, `C${r}+D${r}+E${r}`);
    n(`G${r}`, m.profit, `B${r}-F${r}`);
    n(`H${r}`, m.margin ?? 0, `IFERROR(G${r}/B${r},0)`, "0.0%");
    n(`I${r}`, m.received.value); n(`J${r}`, m.emis.value); n(`K${r}`, m.other_payments.value);
    n(`L${r}`, m.netCash, `I${r}-F${r}-J${r}-K${r}`);
    n(`M${r}`, m.cumCash, i === 0 ? `L${r}` : `M${r - 1}+L${r}`);
    n(`N${r}`, m.receivable, i === 0 ? `$F$3+B${r}-I${r}` : `N${r - 1}+B${r}-I${r}`);
    text(`O${r}`, STATUS(m));
  });
  const last = first + 11, tot = last + 1;
  const p = st.projection;
  text(`A${tot}`, "TOTAL (full year)");
  ([["B", p.revenue], ["C", p.opex], ["D", p.salaries], ["E", p.visa], ["F", p.totalExpenses], ["G", p.profit],
    ["I", p.received], ["J", p.emis], ["K", p.other_payments], ["L", p.netCash]] as [string, number][])
    .forEach(([c, v]) => n(`${c}${tot}`, v, `SUM(${c}${first}:${c}${last})`));
  n(`H${tot}`, p.margin ?? 0, `IFERROR(G${tot}/B${tot},0)`, "0.0%");
  n(`M${tot}`, p.cumCash, `M${last}`);
  n(`N${tot}`, p.receivable, `N${last}`);

  const notes = [
    "How to read it",
    "Total expenses = operating + salaries + visa.   Profit = revenue − total expenses.",
    "Net cash = payments received − total expenses − loan EMIs − other payments.",
    "Still to collect = receivables carried in + invoiced − received (running). Positive = clients owe the company.",
    "Status: Entered = typed by the owners.  Estimate = average of the last three entered months — replace it when the real figure is known.",
    "Change any figure and the totals recalculate.",
  ];
  notes.forEach((t, i) => text(`A${tot + 2 + i}`, t));

  ws["!ref"] = `A1:O${tot + 1 + notes.length}`;
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 14 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 14 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 4 } },
    { s: { r: 4, c: 1 }, e: { r: 4, c: 7 } }, { s: { r: 4, c: 8 }, e: { r: 4, c: 12 } },
  ];
  ws["!cols"] = [{ wch: 18 }, ...Array.from({ length: 13 }, (_, i) => ({ wch: i === 6 ? 10 : 17 })), { wch: 14 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Statement ${st.year}`);

  const lw: XLSX.WorkSheet = {};
  const lt = (addr: string, v: string) => { lw[addr] = { t: "s", v }; };
  const ln = (addr: string, v: number, f?: string) => { lw[addr] = { t: "n", v, ...(f ? { f } : {}), z: "#,##0.00" }; };
  ["Loan", "EMI per month", "First EMI", "Last EMI", "No. of EMIs", "Total payable", "Note"].forEach((h, c) => lt(`${col(c)}1`, h));
  loans.forEach((l, i) => {
    const r = i + 2, months = loanMonths(l);
    lt(`A${r}`, l.name); ln(`B${r}`, Number(l.emi));
    lt(`C${r}`, l.first_month.slice(0, 7)); lt(`D${r}`, l.last_month.slice(0, 7));
    lw[`E${r}`] = { t: "n", v: months };
    ln(`F${r}`, Number(l.emi) * months, `B${r}*E${r}`);
    lt(`G${r}`, l.note);
  });
  lw["!ref"] = `A1:G${Math.max(loans.length + 1, 2)}`;
  lw["!cols"] = [{ wch: 22 }, { wch: 15 }, { wch: 11 }, { wch: 11 }, { wch: 12 }, { wch: 15 }, { wch: 70 }];
  XLSX.utils.book_append_sheet(wb, lw, "Loans");
  return wb;
}

export function statementPdf(st: Statement, loans: Loan[], tag = ""): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  doc.setProperties({ title: `Monthly Financial Performance Statement ${st.year}`, author: "Sunstar Technical Services LLC" });
  const M = 10, W = 297 - 2 * M;

  doc.setFillColor(...AMBER);
  doc.rect(M, M, W, 11, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(0);
  doc.text(`MONTHLY FINANCIAL PERFORMANCE STATEMENT – ${st.year}${tag ? ` (${tag})` : ""}`, 297 / 2, M + 7.6, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...GREY);
  doc.text(`Sunstar Technical Services LLC · amounts in AED · generated ${todayDMY()}`, M, M + 16);
  doc.text(`Receivables carried in at 1 January: ${money(st.opening)}`, M + W, M + 16, { align: "right" });
  doc.setTextColor(0);

  const est = { textColor: GREY, fontStyle: "italic" as const };
  const c = (cell: { value: number; source: string }): CellInput =>
    cell.source === "estimate" ? { content: money(cell.value), styles: est } : money(cell.value);
  const neg = (v: number, bold = false): CellInput =>
    ({ content: money(v), styles: { ...(v < 0 ? { textColor: RED } : {}), ...(bold ? { fontStyle: "bold" as const } : {}) } });
  const softIf = (m: MonthCalc, cell: CellInput): CellInput =>
    m.complete ? cell : { ...(typeof cell === "object" && cell !== null ? cell : { content: String(cell) }),
      styles: { ...((cell as { styles?: object }).styles ?? {}), fontStyle: "italic" as const } };

  const body: RowInput[] = st.months.map((m) => [
    { content: MONTH_NAMES[m.month - 1], styles: { halign: "left", fontStyle: m.complete ? "normal" : "italic" } },
    c(m.revenue), c(m.opex), c(m.salaries), c(m.visa),
    softIf(m, money(m.totalExpenses)), softIf(m, neg(m.profit, true)), softIf(m, pct(m.margin)),
    c(m.received), money(m.emis.value), c(m.other_payments),
    softIf(m, neg(m.netCash, true)), softIf(m, neg(m.cumCash)), softIf(m, neg(m.receivable, true)),
  ]);
  const totalRow = (label: string, t: Totals, fill: RGB): RowInput =>
    [{ content: label, styles: { halign: "left" } }, money(t.revenue), money(t.opex), money(t.salaries), money(t.visa),
      money(t.totalExpenses), neg(t.profit), pct(t.margin), money(t.received), money(t.emis), money(t.other_payments),
      neg(t.netCash), neg(t.cumCash), neg(t.receivable)]
      .map((x) => (typeof x === "object" && x !== null
        ? { ...x, styles: { ...(x as { styles?: object }).styles, fillColor: fill, fontStyle: "bold" as const } }
        : { content: String(x), styles: { fillColor: fill, fontStyle: "bold" as const } }));

  const actualLabel = st.actualThrough === 0 ? "Actual so far (no complete month yet)"
    : `Actual · Jan–${MONTH_NAMES[st.actualThrough - 1].slice(0, 3)}`;

  autoTable(doc, {
    startY: M + 19,
    margin: { left: M, right: M },
    theme: "grid",
    head: [
      [{ content: "", styles: { fillColor: [255, 255, 255] } },
        { content: "PROFIT — what was earned", colSpan: 7, styles: { fillColor: GREEN_HEAD } },
        { content: "CASH — what moved through the bank", colSpan: 5, styles: { fillColor: ORANGE_HEAD } },
        { content: "RECEIVABLES", styles: { fillColor: ROSE_HEAD } }],
      ["Month", "Revenue invoiced", "Operating expenses", "Salaries", "Visa costs", "Total expenses", "Profit", "Margin",
        "Payments received", "Loan EMIs", "Other payments", "Net cash", "Cumulative cash", "Still to collect"],
    ],
    body: [
      ...body,
      ...(st.actualThrough > 0 ? [totalRow(actualLabel, st.actual, [241, 245, 249])] : []),
      totalRow("Full-year projection", st.projection, AMBER_SOFT),
    ],
    styles: { font: "helvetica", fontSize: 7.4, textColor: 0, lineColor: [170, 170, 170], lineWidth: 0.2, cellPadding: 1.5, halign: "right", valign: "middle" },
    headStyles: { fillColor: [245, 247, 250], textColor: 0, fontStyle: "bold", halign: "center", fontSize: 7.2 },
    columnStyles: { 0: { cellWidth: 27 }, 7: { cellWidth: 14 } },
  });
  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;

  doc.setFontSize(7.2);
  doc.setTextColor(...GREY);
  [
    "Grey italic = estimate (average of the last three entered months) until the real figure is typed.   Still to collect: positive = clients owe the company.",
    // Plain hyphens: the built-in PDF font has no true minus sign.
    "Total expenses = operating + salaries + visa.   Profit = revenue - total expenses.   Net cash = payments received - total expenses - loan EMIs - other payments.",
  ].forEach((t) => { doc.text(t, M, y); y += 3.6; });
  doc.setTextColor(0);

  if (loans.length) {
    autoTable(doc, {
      startY: y + 2,
      margin: { left: M, right: M },
      tableWidth: 190,
      theme: "grid",
      head: [["Loan", "EMI / month", "EMIs paid", "No. of EMIs", "Total payable", "Note"]],
      body: loans.map((l) => [l.name, money(Number(l.emi)), loanPeriod(l), String(loanMonths(l)), money(Number(l.emi) * loanMonths(l)), l.note]),
      styles: { font: "helvetica", fontSize: 7, textColor: 0, lineColor: [170, 170, 170], lineWidth: 0.2, cellPadding: 1.3 },
      headStyles: { fillColor: [245, 247, 250], textColor: 0, fontStyle: "bold" },
      columnStyles: { 1: { halign: "right" }, 3: { halign: "center" }, 4: { halign: "right" }, 5: { cellWidth: 70 } },
    });
  }
  return doc;
}

/** `tag` marks a trial run (e.g. "WHAT-IF") in the title and the file name. */
export function downloadStatementXlsx(st: Statement, loans: Loan[], tag = "") {
  XLSX.writeFile(statementWorkbook(st, loans, tag), `Sunstar_Finance_${st.year}${tag ? `_${tag}` : ""}.xlsx`);
}
export function downloadStatementPdf(st: Statement, loans: Loan[], tag = "") {
  statementPdf(st, loans, tag).save(`Sunstar_Finance_${st.year}${tag ? `_${tag}` : ""}.pdf`);
}
