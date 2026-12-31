// Downloads for the office registers, laid out like the owners' own Excel
// sheets (WhatsApp, 20 Dec 2026). Loaded lazily, only when someone exports.
import * as XLSX from "xlsx-js-style";
import type { CellStyle } from "xlsx-js-style";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { RowInput } from "jspdf-autotable";
import type { FuelPrice, InventoryItem, Note, PettyCalc, ToolSheetRow, Vehicle, LogCalc } from "./registers";
import { dmy, money, noteLine, num, perLitre } from "./registers";

type Cell = string | number | null;
type Sheet = {
  title: string;
  titleFill: string;        // hex
  titleColor?: string;
  heads: string[];
  headFill?: string;
  rows: Cell[][];
  total?: Cell[];           // the coloured total row
  totalFill?: string;
  widths: number[];         // Excel character widths
  /** Rows above the headings (label, value) — the vehicle information box. */
  info?: [string, string][];
  infoTitle?: string;
};

const edge = { style: "thin" as const, color: { rgb: "000000" } };
const box = { top: edge, bottom: edge, left: edge, right: edge };
const fill = (hex: string) => ({ patternType: "solid" as const, fgColor: { rgb: hex } });
const col = (c: number) => XLSX.utils.encode_col(c);
const todayDMY = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai" }).format(new Date());
const rgb = (hex: string): [number, number, number] => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

function worksheet(s: Sheet): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {};
  const n = s.heads.length;
  const put = (c: number, r: number, v: Cell, st: CellStyle) => {
    ws[`${col(c)}${r}`] = typeof v === "number" ? { t: "n", v, s: st } : { t: "s", v: v ?? "", s: st };
  };
  let r = 1;
  for (let c = 0; c < n; c++) put(c, r, c === 0 ? s.title : "", {
    fill: fill(s.titleFill), border: box,
    font: { sz: 14, bold: true, color: { rgb: s.titleColor ?? "000000" } }, alignment: { horizontal: "center", vertical: "center" },
  });
  const merges: XLSX.Range[] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: n - 1 } }];
  r++;
  if (s.info) {
    const blue = fill("C5D9F1");
    put(1, r, s.infoTitle ?? "Information", { fill: blue, border: box, font: { bold: true }, alignment: { horizontal: "center" } });
    put(2, r, "", { fill: blue, border: box });
    merges.push({ s: { r: r - 1, c: 1 }, e: { r: r - 1, c: 2 } });
    r++;
    put(1, r, "Details", { fill: blue, border: box, font: { bold: true } });
    put(2, r, "Information", { fill: blue, border: box, font: { bold: true } });
    r++;
    for (const [k, v] of s.info) { put(1, r, k, { border: box }); put(2, r, v, { border: box }); r++; }
  }
  const headRow = r;
  s.heads.forEach((h, c) => put(c, r, h, {
    border: box, font: { bold: true, sz: 10 }, ...(s.headFill ? { fill: fill(s.headFill) } : {}),
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
  }));
  r++;
  const body: CellStyle = { border: box, alignment: { vertical: "top", wrapText: true }, font: { sz: 10 } };
  for (const row of s.rows) {
    row.forEach((v, c) => put(c, r, v, typeof v === "number" ? { ...body, numFmt: Number.isInteger(v) ? "#,##0" : "#,##0.00" } : body));
    r++;
  }
  if (s.total) {
    s.total.forEach((v, c) => put(c, r, v, {
      border: box, fill: fill(s.totalFill ?? "FFC000"), font: { bold: true, sz: 10 },
      ...(typeof v === "number" ? { numFmt: "#,##0.00" } : {}),
    }));
    r++;
  }
  ws[`A${r + 1}`] = { t: "s", v: `Sunstar Technical Services LLC · generated ${todayDMY()}`, s: { font: { sz: 9, color: { rgb: "777777" } } } };
  ws["!ref"] = `A1:${col(n - 1)}${r + 1}`;
  ws["!merges"] = merges;
  ws["!cols"] = s.widths.map((wch) => ({ wch }));
  ws["!rows"] = Array.from({ length: r }, (_, i) => (i === 0 ? { hpt: 26 } : i === headRow - 1 ? { hpt: 34 } : {}));
  return ws;
}

function pdfSheet(doc: jsPDF, s: Sheet, first: boolean) {
  if (!first) doc.addPage();
  const M = 8;
  let y = M;
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: "grid",
    body: [[{ content: s.title, styles: { fillColor: rgb(s.titleFill), textColor: rgb(s.titleColor ?? "000000"), fontSize: 12, fontStyle: "bold", halign: "center" } }]],
    styles: { lineColor: [90, 90, 90], lineWidth: 0.15 },
  });
  y = (doc as any).lastAutoTable.finalY;
  if (s.info) {
    autoTable(doc, {
      startY: y + 2, margin: { left: M }, tableWidth: 110, theme: "grid",
      head: [[{ content: s.infoTitle ?? "Information", colSpan: 2, styles: { halign: "center" } }]],
      body: s.info.map(([k, v]) => [k, v]),
      styles: { fontSize: 8, textColor: 0, lineColor: [90, 90, 90], lineWidth: 0.15, cellPadding: 1.2 },
      headStyles: { fillColor: rgb("C5D9F1"), textColor: 0 },
      columnStyles: { 0: { cellWidth: 45, fontStyle: "bold" } },
    });
    y = (doc as any).lastAutoTable.finalY;
  }
  const cell = (v: Cell) => (v == null ? "" : typeof v === "number" ? (Number.isInteger(v) ? num(v, 0) : money(v)) : v);
  const right = (v: Cell) => (typeof v === "number" ? { content: cell(v), styles: { halign: "right" as const } } : cell(v));
  const body: RowInput[] = s.rows.map((row) => row.map(right));
  if (s.rows.length === 0) body.push([{ content: "Nothing recorded for this period.", colSpan: s.heads.length, styles: { halign: "center", textColor: [120, 120, 120] } }]);
  if (s.total) body.push(s.total.map((v) => ({ content: cell(v), styles: { fillColor: rgb(s.totalFill ?? "FFC000"), fontStyle: "bold" as const, halign: typeof v === "number" ? "right" as const : "left" as const } })));
  autoTable(doc, {
    startY: y + 3, margin: { left: M, right: M }, theme: "grid",
    head: [s.heads],
    body,
    styles: { font: "helvetica", fontSize: s.heads.length > 16 ? 6.2 : 7.2, textColor: 0, lineColor: [90, 90, 90], lineWidth: 0.15, cellPadding: 1.1, valign: "middle" },
    headStyles: { fillColor: s.headFill ? rgb(s.headFill) : [245, 247, 250], textColor: 0, fontStyle: "bold", halign: "center" },
  });
  doc.setFontSize(7);
  doc.setTextColor(120);
  doc.text(`Sunstar Technical Services LLC · generated ${todayDMY()}`, M, 210 - 5);
  doc.setTextColor(0);
}

function save(sheets: { name: string; sheet: Sheet }[], file: string, kind: "xlsx" | "pdf") {
  if (kind === "xlsx") {
    const wb = XLSX.utils.book_new();
    sheets.forEach(({ name, sheet }) => XLSX.utils.book_append_sheet(wb, worksheet(sheet), name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31)));
    XLSX.writeFile(wb, `${file}.xlsx`);
  } else {
    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
    doc.setProperties({ title: file, author: "Sunstar Technical Services LLC" });
    sheets.forEach(({ sheet }, i) => pdfSheet(doc, sheet, i === 0));
    doc.save(`${file}.pdf`);
  }
}

/* ======================================================= vehicles */

export function vehicleSheet(v: Vehicle, monthLabel: string, reg: { rows: LogCalc[]; total: { km: number; petrol: number; workshop: number; fines: number; all: number } }, fuel?: FuelPrice): Sheet {
  const n = (x: number | null | undefined) => (x == null ? null : Number(x));
  return {
    title: "Monthly Vehicle Transportation & Maintenance Register.",
    titleFill: "F2DCDB", titleColor: "FF0000",
    infoTitle: "Vehicle Information",
    info: [
      ["Vehicle Make & Model", v.name],
      ["Registration Number", v.plate],
      ["Next Renewal Date", dmy(v.reg_expiry)],
      ["Reporting Month", monthLabel],
      ["Petrol Price (AED / litre)", perLitre(fuel?.petrol)],
      ["Diesel Price (AED / litre)", perLitre(fuel?.diesel)],
    ],
    heads: ["S. No.", "Date", "Starting KM", "Ending KM", "KM per Trip", "Cumulative KM", "Petrol Cost", "Cumulative Petrol Cost",
      "Workshop Cost", "Type of Repair", "Fine Date", "Fine Amount", "Fine Responsibility (Name)", "Total Fine", "petrol+w-shop+fine total amount"],
    rows: reg.rows.map((r, i) => [i + 1, dmy(r.log_date), n(r.start_km), n(r.end_km), r.km, r.cumKm, n(r.petrol_cost), r.cumPetrol,
      n(r.workshop_cost), r.repair_type, dmy(r.fine_date), r.fine || null, r.fine_person, r.fine || null, r.rowTotal || null]),
    total: ["", "TOTAL", "", "", reg.total.km, "", reg.total.petrol, "", reg.total.workshop, "", "", reg.total.fines, "", reg.total.fines, reg.total.all],
    widths: [6, 11, 10, 10, 9, 11, 9, 11, 10, 16, 11, 9, 18, 9, 14],
  };
}
export function downloadVehicles(list: { v: Vehicle; sheet: Sheet }[], ym: string, kind: "xlsx" | "pdf") {
  save(list.map(({ v, sheet }) => ({ name: v.plate || v.name, sheet })), `Sunstar_Vehicle_Register_${ym}`, kind);
}

/* ===================================================== petty cash */

export function downloadPetty(reg: { rows: PettyCalc[]; opening: number; received: number; spent: number; closing: number }, monthLabel: string, ym: string, kind: "xlsx" | "pdf") {
  const rows: Cell[][] = [];
  if (reg.opening) rows.push(["", "", "", "", `Balance brought forward`, null, "", "", null, reg.opening, "", ""]);
  reg.rows.forEach((r, i) => rows.push([
    i + 1, dmy(r.entry_date), r.voucher_no, r.category, r.description, r.amount_received == null ? "–" : Number(r.amount_received),
    r.paid_to, r.payment_mode, r.expense_amount == null ? null : Number(r.expense_amount), r.balance, r.contact, r.remarks,
  ]));
  const sheet: Sheet = {
    title: `PETTY CASH REGISTER – DAILY EXPENSE DETAILS · ${monthLabel}`,
    titleFill: "FFF2CC",
    heads: ["S. No.", "Date", "Voucher No.", "Expense Category", "Expense Description / Purpose", "Amount Received", "Paid To",
      "Payment Mode", "Expense Amount", "Balance Amount", "Contact Number", "Remarks / Supplier"],
    rows,
    total: ["", "", "", "", "TOTAL", reg.received, "", "", reg.spent, reg.closing, "", ""],
    totalFill: "92D050",
    widths: [6, 11, 9, 14, 36, 11, 14, 11, 11, 11, 14, 20],
  };
  save([{ name: "Petty Cash", sheet }], `Sunstar_Petty_Cash_${ym}`, kind);
}

/* ========================================================== tools */

export function downloadTools(lines: ToolSheetRow[], items: InventoryItem[], out: Map<string, number>, monthLabel: string, ym: string, kind: "xlsx" | "pdf") {
  const register: Sheet = {
    title: `MONTHLY TOOLS INVENTORY & EMPLOYEE ACKNOWLEDGEMENT REGISTER · ${monthLabel}`,
    titleFill: "92D050",
    heads: ["S.No.", "Date", "Tool Name & Description", "Tool ID", "Supplier Name", "Invoice No.", "Opening Qty", "Received Qty",
      "Purchase Amount", "Issued Qty", "Employee Name", "Employee ID", "Employee Signature", "Returned Qty", "Damaged Qty",
      "Missing Qty", "Closing Qty", "Tool Condition", "Project", "Remarks"],
    rows: lines.map((l, i) => [i + 1, dmy(l.date), l.tool, l.toolId, l.supplier, "", l.opening, 0, null, l.issued,
      l.employee, l.employeeId, l.signed ? "Signed" : "", l.returned, 0, 0, l.closing, l.condition, l.project, l.remarks]),
    widths: [5, 11, 22, 10, 16, 9, 8, 8, 9, 8, 16, 9, 10, 8, 8, 8, 8, 11, 16, 18],
  };
  const stock: Sheet = {
    title: "TOOLS & EQUIPMENT INVENTORY",
    titleFill: "92D050",
    heads: ["S.No.", "Equipment", "Model No.", "Company", "Address", "Phone", "Website", "Quantity", "Out now", "Available", "Wear & tear"],
    rows: items.map((it, i) => {
      const o = out.get(it.id) ?? 0;
      return [i + 1, it.name, it.model_no, it.company, it.address, it.phone, it.website, it.quantity, o, Math.max(0, it.quantity - o), `${it.wear_pct}%`];
    }),
    widths: [5, 24, 12, 20, 28, 14, 22, 9, 9, 9, 11],
  };
  save([{ name: "Tools Register", sheet: register }, { name: "Inventory", sheet: stock }], `Sunstar_Tools_Register_${ym}`, kind);
}

/* ========================================================== notes */

export function downloadNotes(notes: Note[], scope: string, file: string) {
  const sheet: Sheet = {
    title: `NOTES · ${scope}`,
    titleFill: "FFF2CC",
    heads: ["S.No.", "Date", "Time", "Site", "Written By", "Note", "Status", "Done On"],
    rows: notes.map((n, i) => {
      const l = noteLine(n);
      return [i + 1, l.date, l.time, n.site, n.author_name, l.text, l.status, l.doneOn];
    }),
    widths: [6, 12, 8, 26, 20, 70, 10, 12],
  };
  save([{ name: "Notes", sheet }], file, "xlsx");
}
