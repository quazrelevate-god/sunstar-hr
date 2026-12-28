// The styling fork of SheetJS (same API as "xlsx") — it can write cell fills,
// borders and fonts, which the finance sheet's coloured layout needs.
import * as XLSX from "xlsx-js-style";
import type { CellStyle } from "xlsx-js-style";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { CellInput, RowInput } from "jspdf-autotable";
import type { Loan, Statement } from "./finance";
import { MONTH_NAMES, loanMonths, loanPeriod, money, pct } from "./finance";
import { EXPENSE_PER_HOUR, LOW_RATIO } from "./rate";

/*
 * Downloads for the Finance statement and the Daily Ratio summary.
 * Excel files keep LIVE FORMULAS (with the computed value cached, so phone
 * previews still show numbers): the owners can change a figure in Excel and
 * watch the totals follow. PDFs mirror what's on screen.
 * Loaded lazily — the spreadsheet and PDF libraries only download when
 * someone exports.
 */

type RGB = [number, number, number];
const AMBER: RGB = [251, 191, 36];
const AMBER_SOFT: RGB = [255, 251, 235];
const SKY: RGB = [224, 242, 254];
const RED: RGB = [220, 38, 38];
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
  rows: { project: string; hours: number; amount: number; ratio: number; leader: string; kind?: string }[];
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
  ["SR.NO", "Project", "Total Hrs", "Ratio", "TEAM LEADER", "Amount (AED)", "Type"].forEach((h, c) => text(`${col(c)}3`, h));

  const first = 4;
  s.rows.forEach((r, i) => {
    const row = first + i;
    n(`A${row}`, i + 1);
    text(`B${row}`, r.project.toUpperCase());
    n(`C${row}`, r.hours);
    n(`D${row}`, r.ratio, `IFERROR(F${row}/C${row},0)`, "0.0");
    text(`E${row}`, r.leader);
    n(`F${row}`, r.amount, undefined, "#,##0.00");
    text(`G${row}`, r.kind ?? "");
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

  ws["!ref"] = `A1:G${row - 1}`;
  ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 6 } }];
  ws["!cols"] = [{ wch: 7 }, { wch: 46 }, { wch: 14 }, { wch: 9 }, { wch: 34 }, { wch: 15 }, { wch: 15 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Daily Ratio");
  return wb;
}

export function ratioPdf(s: RatioSheet): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setProperties({ title: `Daily Ratio Summary — ${s.label}`, author: "Sunstar Technical Services LLC" });
  const M = 12;
  const lab = (text: string, styles: object = {}): CellInput =>
    ({ content: text, colSpan: 3, styles: { halign: "right", fontStyle: "bold", ...styles } });
  const value = (text: string, styles: object = {}): CellInput =>
    ({ content: text, colSpan: 3, styles: { halign: "center", fontStyle: "bold", ...styles } });

  const body: RowInput[] = s.rows.length === 0
    ? [[{ content: `No priced entries for ${s.label}.`, colSpan: 7, styles: { halign: "center", textColor: GREY, cellPadding: 8 } }]]
    : s.rows.map((r, i) => [
      { content: String(i + 1), styles: { halign: "center" } },
      r.project.toUpperCase(),
      { content: r.kind ?? "", styles: { halign: "center", fontSize: 7.5 } },
      { content: num(r.hours), styles: { halign: "center" } },
      { content: money(r.amount), styles: { halign: "right" } },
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
      { content: `${e.name.toUpperCase()}  ·  EMI ${e.period}`, colSpan: 2, styles: { ...small } },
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
      [{ content: "DAILY RATIO SUMMARY", colSpan: 7, styles: { fillColor: AMBER, fontSize: 15, halign: "center", cellPadding: 2.5 } }],
      [{ content: s.label, colSpan: 7, styles: { fillColor: AMBER_SOFT, fontSize: 9.5, halign: "center" } }],
      ["SR.NO", "Project", "Type", "Total Hrs", "Amount", "Ratio", "TEAM LEADER"].map((h) => ({ content: h, styles: { halign: "center" as const } })),
    ],
    body: [...body, ...foot],
    styles: { font: "helvetica", fontSize: 8.5, textColor: 0, lineColor: [170, 170, 170], lineWidth: 0.2, cellPadding: 1.6, valign: "middle" },
    headStyles: { fillColor: [245, 247, 250], textColor: 0, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 15 }, 1: { cellWidth: "auto" }, 2: { cellWidth: 22 }, 3: { cellWidth: 17 }, 4: { cellWidth: 24 }, 5: { cellWidth: 14 }, 6: { cellWidth: 38 } },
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

/* The owners' own sheet (2026-12-20): a yellow "year · PROFIT · CASH ·
 * RECEIVABLES" band, blue / peach / orange column headings, a blue and a red
 * divider column, a green total row. The same colours as the Finance tab. */
const SHEET = {
  band: "FFFF00", profit: "B7DEE8", cash: "FCD5B4", recv: "FFC000",
  gapBlue: "95B3D7", gapRed: "FF7C80", total: "92D050",
};
const rgb = (hex: string): RGB => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;

/** Column headings, in sheet order; "" is a divider column. */
const HEADS = ["Month", "Revenue invoiced", "Operating expenses", "Salaries", "Visa costs", "Total expenses", "Profit", "Margin %", "",
  "Payments received", "Loan EMIs", "Other payments", "Net cash", "Cumulative cash", "", "Still to collect", "Status"];
const GAP_A = 8, GAP_B = 14;          // the divider columns (0-based)
const headFill = (c: number) => (c < GAP_A ? SHEET.profit : c < GAP_B ? SHEET.cash : SHEET.recv);
const gapFill = (c: number) => (c === GAP_A ? SHEET.gapBlue : c === GAP_B ? SHEET.gapRed : null);

/*  A Month | B Revenue | C Operating | D Salaries | E Visa | F Total exp | G Profit | H Margin | I ▮
 *  J Received | K EMIs | L Other | M Net cash | N Cumulative cash | O ▮ | P Still to collect | Q Status
 *  Row 1 band · row 2 headings · rows 3–14 the months · row 15 total.
 *  P and Q are the owners' own columns and stay empty. */
export function statementWorkbook(st: Statement, loans: Loan[], tag = ""): XLSX.WorkBook {
  const ws: XLSX.WorkSheet = {};
  const edge = { style: "thin" as const, color: { rgb: "000000" } };
  const box = { top: edge, bottom: edge, left: edge, right: edge };
  const fill = (hex: string) => ({ patternType: "solid" as const, fgColor: { rgb: hex } });
  const MONEY = "#,##0.00;[Red]-#,##0.00";
  const PCT = "0.0%;[Red]-0.0%";

  const put = (c: number, r: number, cell: XLSX.CellObject) => { ws[`${col(c)}${r}`] = cell; };
  /** A cell of the grid: its divider colour, else `hex`, else white. */
  const style = (c: number, hex: string | null, extra: CellStyle = {}): CellStyle =>
    ({ border: box, ...(gapFill(c) ?? hex ? { fill: fill((gapFill(c) ?? hex)!) } : {}), ...extra });

  // Row 1 — the band.
  const big = { sz: 20, color: { rgb: "000000" } };
  for (let c = 0; c < HEADS.length; c++) {
    const label = c === 0 ? `${st.year}${tag ? ` ${tag}` : ""}` : c === 1 ? "PROFIT" : c === GAP_A + 1 ? "CASH" : c === GAP_B + 1 ? "RECEIVABLES" : "";
    // A trial sheet says so next to the year, in a size that fits the column.
    const font = c === 0 && tag ? { sz: 11, bold: true, color: { rgb: "7E22CE" } } : big;
    put(c, 1, { t: "s", v: label, s: style(c, SHEET.band, { font, alignment: { horizontal: c === 0 ? "left" : "center", vertical: "center" } }) });
  }
  // Row 2 — the column headings.
  HEADS.forEach((h, c) => put(c, 2, {
    t: "s", v: h, s: style(c, headFill(c), { font: { sz: 10 }, alignment: { horizontal: "left", vertical: "bottom", wrapText: true } }),
  }));

  const first = 3, last = first + 11, tot = last + 1;
  const body = (c: number, numFmt?: string): CellStyle => style(c, null, { alignment: { vertical: "bottom" }, ...(numFmt ? { numFmt } : {}) });
  st.months.forEach((m, i) => {
    const r = first + i;
    // The library cannot write a styled cell with no value at all, so an empty
    // cell holds an empty text. Every formula below is therefore written with
    // SUM / IFERROR, which skip text ("C+D+E" would give #VALUE!).
    const blank = (c: number) => put(c, r, { t: "s", v: "", s: body(c) });
    const n = (c: number, v: number | null, z = MONEY) => (v == null ? blank(c) : put(c, r, { t: "n", v, z, s: body(c, z) }));
    /** A worked-out cell. In a month without figures it stays empty until
     *  the owners type that month in Excel. */
    const f = (c: number, v: number, formula: string, z = MONEY) => put(c, r, m.entered
      ? { t: "n", v, f: formula, z, s: body(c, z) }
      : { t: "s", v: "", f: `IF(COUNT(B${r}:E${r},J${r},L${r})=0,"",${formula})`, z, s: body(c, z) });

    put(0, r, { t: "s", v: MONTH_NAMES[m.month - 1], s: body(0) });
    n(1, m.revenue.value); n(2, m.opex.value); n(3, m.salaries.value); n(4, m.visa.value);
    f(5, m.totalExpenses, `SUM(C${r}:E${r})`);
    f(6, m.profit, `SUM(B${r})-SUM(C${r}:E${r})`);
    f(7, m.margin ?? 0, `IFERROR((SUM(B${r})-SUM(C${r}:E${r}))/B${r},0)`, PCT);
    blank(GAP_A);
    // The owners' sheet leaves a zero "Other payments" empty.
    n(9, m.received.value); n(10, m.emis.value); n(11, m.other_payments.value || null);
    f(12, m.netCash, `SUM(J${r})-SUM(C${r}:E${r})-SUM(K${r}:L${r})`);
    f(13, m.cumCash, `SUM($M$${first}:M${r})`);
    blank(GAP_B); blank(15); blank(16);
  });

  // Row 15 — the total.
  const t = st.total;
  const total = (c: number, extra: CellStyle = {}): CellStyle => style(c, SHEET.total, { alignment: { vertical: "bottom" }, ...extra });
  const sum = (c: number, v: number, z = MONEY) =>
    put(c, tot, { t: "n", v, f: `SUM(${col(c)}${first}:${col(c)}${last})`, z, s: total(c, { numFmt: z }) });
  put(0, tot, { t: "s", v: "TOTAL (full year)", s: total(0) });
  sum(1, t.revenue); sum(2, t.opex); sum(3, t.salaries); sum(4, t.visa); sum(5, t.totalExpenses); sum(6, t.profit);
  put(7, tot, { t: "n", v: t.margin ?? 0, f: `IFERROR(G${tot}/B${tot},0)`, z: PCT, s: total(7, { numFmt: PCT }) });
  sum(9, t.received); sum(10, t.emis); sum(12, t.netCash);
  const otherSum = `SUM(L${first}:L${last})`;
  put(11, tot, {
    ...(t.other_payments ? { t: "n", v: t.other_payments } : { t: "s", v: "" }),
    f: `IF(${otherSum}=0,"",${otherSum})`, z: MONEY, s: total(11, { numFmt: MONEY }),
  });
  // Cumulative cash at the end of the last month with figures = all net cash so far.
  put(13, tot, { t: "n", v: t.cumCash, f: `SUM(M${first}:M${last})`, z: MONEY, s: total(13, { numFmt: MONEY }) });
  [GAP_A, GAP_B, 15, 16].forEach((c) => put(c, tot, { t: "s", v: "", s: total(c) }));

  const note: CellStyle = { font: { sz: 9, color: { rgb: "777777" } } };
  const notes = [
    `Sunstar Technical Services LLC · Monthly Financial Performance Statement ${st.year}${tag ? ` (${tag})` : ""} · amounts in AED · generated ${todayDMY()}`,
    "Total expenses = operating + salaries + visa.   Profit = revenue − total expenses.   Margin % = profit ÷ revenue.",
    "Net cash = payments received − total expenses − loan EMIs − other payments.   Cumulative cash = net cash added up from January.",
    "An empty cell counts as zero. Type a month's figures and its totals fill in; change any figure and everything recalculates.",
  ];
  notes.forEach((line, i) => { ws[`A${tot + 2 + i}`] = { t: "s", v: line, s: note }; });

  ws["!ref"] = `A1:${col(HEADS.length - 1)}${tot + 1 + notes.length}`;
  ws["!merges"] = [
    { s: { r: 0, c: 1 }, e: { r: 0, c: GAP_A - 1 } },
    { s: { r: 0, c: GAP_A + 1 }, e: { r: 0, c: GAP_B - 1 } },
    { s: { r: 0, c: GAP_B + 1 }, e: { r: 0, c: HEADS.length - 1 } },
  ];
  ws["!cols"] = [16, 13.5, 13.5, 13, 11.5, 14, 12.5, 9.5, 3.5, 13.5, 11.5, 11.5, 12.5, 13.5, 3.5, 14, 13].map((wch) => ({ wch }));
  ws["!rows"] = [{ hpt: 28 }, { hpt: 30 }, ...Array.from({ length: 12 }, () => ({ hpt: 26 })), { hpt: 24 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Statement ${st.year}`);

  const lw: XLSX.WorkSheet = {};
  const lt = (addr: string, v: string) => { lw[addr] = { t: "s", v }; };
  const ln = (addr: string, v: number, f?: string) => { lw[addr] = { t: "n", v, ...(f ? { f } : {}), z: "#,##0.00" }; };
  ["Loan", "EMI per month", "First EMI", "Last EMI", "No. of EMIs", "Total payable", "Note"]
    .forEach((h, c) => { lw[`${col(c)}1`] = { t: "s", v: h, s: { font: { bold: true }, fill: fill(SHEET.profit), border: box } }; });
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
  const M = 8;    // 281 mm of table: the 17 column widths below add up to it

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...GREY);
  doc.text(`Sunstar Technical Services LLC · Monthly Financial Performance Statement ${st.year} · amounts in AED · generated ${todayDMY()}`, M, M + 2.5);
  if (tag) {
    doc.setFont("helvetica", "bold");
    doc.setTextColor(126, 34, 206);
    doc.text(`${tag} - trial numbers, not saved`, 297 - M, M + 2.5, { align: "right" });
    doc.setFont("helvetica", "normal");
  }
  doc.setTextColor(0);

  const red = (v: number, text: string): CellInput => (v < 0 ? { content: text, styles: { textColor: RED } } : text);
  const gap = (c: number): CellInput => ({ content: "", styles: { fillColor: rgb(gapFill(c)!) } });
  const amount = (v: number | null, hideZero = false) => (v == null || (hideZero && v === 0) ? "" : money(v));

  const body: RowInput[] = st.months.map((m) => {
    const show = (cell: CellInput): CellInput => (m.entered ? cell : "");
    return [
      { content: MONTH_NAMES[m.month - 1], styles: { halign: "left" } },
      amount(m.revenue.value), amount(m.opex.value), amount(m.salaries.value), amount(m.visa.value),
      show(money(m.totalExpenses)), show(red(m.profit, money(m.profit))), show(red(m.profit, pct(m.margin))),
      gap(GAP_A),
      amount(m.received.value), amount(m.emis.value), amount(m.other_payments.value, true),
      show(red(m.netCash, money(m.netCash))), show(red(m.cumCash, money(m.cumCash))),
      gap(GAP_B), "", "",
    ];
  });
  const t = st.total;
  const green = rgb(SHEET.total);
  const totalRow: RowInput = ([
    { content: "TOTAL (full year)", styles: { halign: "left" } },
    money(t.revenue), money(t.opex), money(t.salaries), money(t.visa), money(t.totalExpenses),
    red(t.profit, money(t.profit)), red(t.profit, pct(t.margin)),
    gap(GAP_A),
    money(t.received), money(t.emis), amount(t.other_payments, true), red(t.netCash, money(t.netCash)), red(t.cumCash, money(t.cumCash)),
    gap(GAP_B), "", "",
  ] as CellInput[]).map((x, c) => {
    const cell = typeof x === "object" && x !== null ? (x as { content?: string; styles?: object }) : { content: String(x) };
    return { ...cell, styles: { fillColor: green, fontStyle: "bold" as const, ...cell.styles, ...(gapFill(c) ? { fillColor: rgb(gapFill(c)!) } : {}) } };
  });

  const bandCell = (content: string, colSpan: number, halign: "left" | "center" = "center"): CellInput =>
    ({ content, colSpan, styles: { fillColor: rgb(SHEET.band), fontSize: 12, halign, valign: "middle", fontStyle: "bold", cellPadding: 1.8 } });
  autoTable(doc, {
    startY: M + 5,
    margin: { left: M, right: M },
    theme: "grid",
    head: [
      [bandCell(String(st.year), 1, "left"), bandCell("PROFIT", 7), gap(GAP_A), bandCell("CASH", 5), gap(GAP_B), bandCell("RECEIVABLES", 2)],
      HEADS.map((h, c): CellInput => ({ content: h, styles: { fillColor: rgb(gapFill(c) ?? headFill(c)) } })),
    ],
    body: [...body, totalRow],
    styles: { font: "helvetica", fontSize: 7.2, textColor: 0, lineColor: [90, 90, 90], lineWidth: 0.15, cellPadding: 1.3, halign: "right", valign: "middle", minCellHeight: 7.2 },
    headStyles: { textColor: 0, fontStyle: "normal", halign: "left", valign: "bottom", fontSize: 7.2, minCellHeight: 8.5 },
    columnStyles: Object.fromEntries(
      [24, 20, 20, 20, 15, 20, 18, 13, 4, 20, 16, 15, 17, 19, 4, 19, 17].map((w, c) => [c, { cellWidth: w }])),
  });
  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;

  doc.setFontSize(7.2);
  doc.setTextColor(...GREY);
  [
    // Plain hyphens: the built-in PDF font has no true minus sign.
    "Total expenses = operating + salaries + visa.   Profit = revenue - total expenses.   Net cash = payments received - total expenses - loan EMIs - other payments.",
    "An empty cell counts as zero. A month with nothing typed stays blank and is left out of the total.",
  ].forEach((line) => { doc.text(line, M, y); y += 3.6; });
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
