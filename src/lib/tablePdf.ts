import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { CellDef, RowInput } from "jspdf-autotable";
import { COMPANY_DEFAULTS, fmtMoney } from "./invoice";
import type { TableInvoice } from "./invoiceFormats";
import { TABLE_FONT, fitWidths, grandInWords, mergeSpans, printText, tableTotals } from "./invoiceFormats";
import { M, W, PAGE_W, PAGE_H, drawCompanyHeader, wrap, LETTERHEAD_TOP, LETTERHEAD_BOTTOM } from "./invoicePdf";
import type { InvoiceImages, PrintOpts } from "./invoicePdf";

/*
 * PDF for the client-specific table invoices (lib/invoiceFormats.ts), laid
 * out like the owners' Excel sheets:
 *   - the To / TAX INVOICE / invoice-number block, project line and month
 *     banner repeat on every page, followed by the column headings;
 *   - "merged" cells (SN, scope, type, plot) are drawn once per page, centred
 *     over the rows they cover;
 *   - every fixed column is as wide as its longest cell, so short values
 *     ("MAINTANCE", "GF,FF,RF") never drop their last letters to a new line;
 *   - totals stay together on one page, with the company stamp over them.
 * In letterhead mode nothing is drawn in the pre-printed header and footer
 * areas of the paper.
 */

const GRID = 0.2;
const BODY_FONT = TABLE_FONT;
const ROW_H = 5.6;
const GREY: [number, number, number] = [217, 217, 217];
type Rect = { x: number; y: number; w: number; h: number; page: number; text: string };

/** The block above the table. Returns the y below it; draws only when asked
 *  (a dry run measures its height so every page reserves the same space). */
function drawHead(doc: jsPDF, inv: TableInvoice, y0: number, draw: boolean): number {
  const hours = inv.format === "hours";
  let y = y0;
  doc.setDrawColor(0);
  doc.setLineWidth(0.3);
  doc.setTextColor(0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);

  const colL = 84, colM = 40, colR = W - colL - colM;
  const xM = M + colL, xR = xM + colM;
  const LH = 4.1;

  if (!hours) {
    if (draw) { doc.rect(M, y, W, 5.5); doc.text("To,", M + 2, y + 3.9); }
    y += 5.5;
  }

  // One row per logical line, shared by the left and right columns.
  const left = [
    ...(hours ? ["TO:"] : []),
    inv.clientName, ...inv.clientAddress.split("\n"), inv.clientTrn,
  ].map((s) => s.trim()).filter(Boolean);
  const right = [inv.fromName, `INVOICE NO: ${inv.invoiceNo}`, `INVOICE DATE: ${inv.invoiceDate}`, `TRN: ${inv.ourTrn}`];
  const rows = Math.max(left.length, right.length);
  const heights: number[] = [];
  for (let i = 0; i < rows; i++) {
    const l = left[i] ? wrap(doc, left[i], colL - 4).length : 1;
    const r = right[i] ? wrap(doc, right[i], colR - 4).length : 1;
    heights.push(Math.max(l, r) * LH + 2.2);
  }
  const blockH = heights.reduce((a, b) => a + b, 0);
  if (draw) {
    if (hours) { doc.setFillColor(...GREY); doc.rect(M, y, W, blockH, "FD"); } else doc.rect(M, y, W, blockH);
    doc.line(xM, y, xM, y + blockH);
    doc.line(xR, y, xR, y + blockH);
    let ry = y;
    for (let i = 0; i < rows; i++) {
      if (!hours && i > 0) { doc.line(M, ry, xM, ry); doc.line(xR, ry, M + W, ry); }
      if (left[i]) wrap(doc, left[i], colL - 4).forEach((t, k) => doc.text(t, M + 2, ry + 3.7 + k * LH));
      if (right[i]) wrap(doc, right[i], colR - 4).forEach((t, k) => doc.text(t, xR + 2, ry + 3.7 + k * LH));
      ry += heights[i];
    }
    doc.setFontSize(11);
    doc.text(inv.title, xM + colM / 2, y + blockH / 2 + 1.4, { align: "center" });
    doc.setFontSize(8.5);
  }
  y += blockH;

  const centredRow = (text: string, size: number) => {
    if (!text.trim()) return;
    doc.setFontSize(size);
    const lines = wrap(doc, text, W - 6);
    const h = lines.length * (size * 0.42) + 2.6;
    if (draw) { doc.rect(M, y, W, h); lines.forEach((t, i) => doc.text(t, PAGE_W / 2, y + size * 0.36 + 1.1 + i * (size * 0.42), { align: "center" })); }
    y += h;
    doc.setFontSize(8.5);
  };

  if (hours) {
    centredRow(inv.banner, 9);
    // PROJECT NAME | project | PO NUMBER
    const labelW = 30, poW = inv.po.trim() ? 58 : 0;
    doc.setFontSize(9);
    const lines = wrap(doc, inv.project, W - labelW - poW - 4);
    const h = Math.max(lines.length * 4 + 3, 8);
    if (draw) {
      doc.rect(M, y, W, h);
      doc.line(M + labelW, y, M + labelW, y + h);
      doc.setFontSize(8);
      doc.text("PROJECT NAME", M + 2, y + h / 2 + 1.2);
      doc.setFontSize(9);
      const cx = M + labelW + (W - labelW - poW) / 2;
      lines.forEach((t, i) => doc.text(t, cx, y + h / 2 + 1.3 - ((lines.length - 1) * 4) / 2 + i * 4, { align: "center" }));
      if (poW) { doc.line(M + W - poW, y, M + W - poW, y + h); doc.setFontSize(8.5); doc.text(`PO NUMBER: ${inv.po.trim()}`, M + W - poW + 2, y + h / 2 + 1.2); }
    }
    y += h + 2;
  } else {
    centredRow(inv.project, 10);
    centredRow(inv.banner, 10);
  }
  return y;
}

export function renderTablePdf(inv: TableInvoice, img: InvoiceImages, opts: PrintOpts = { letterhead: false }): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setProperties({ title: `Invoice ${inv.invoiceNo}`.trim(), author: "Sunstar Technical Services LLC" });
  const hours = inv.format === "hours";
  const cols = inv.columns;
  const widths = fitWidths(inv, W, (text, bold) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(BODY_FONT);
    return doc.getTextWidth(text);
  });
  const columnStyles = Object.fromEntries(widths.map((w, i) => [i, { cellWidth: w }]));
  const bottom = opts.letterhead ? LETTERHEAD_BOTTOM : M;

  // Above the table on every page: the company header (plain paper only),
  // then the head block. Measured once so every page reserves the same space.
  const headTop = opts.letterhead
    ? LETTERHEAD_TOP
    : drawCompanyHeader(new jsPDF({ unit: "mm", format: "a4" }), COMPANY_DEFAULTS, {}, M);
  const pageTop = (draw: boolean) => {
    if (draw && !opts.letterhead) drawCompanyHeader(doc, COMPANY_DEFAULTS, img, M);
    return drawHead(doc, inv, headTop, draw);
  };
  const top = pageTop(false);
  const drawn = new Set<number>();
  const ensureHead = () => {
    const page = doc.getCurrentPageInfo().pageNumber;
    if (drawn.has(page)) return;
    drawn.add(page);
    pageTop(true);
  };
  ensureHead();

  /* ------------------------------------------------------------ body */
  const spans = mergeSpans(inv);
  const groupStart = (key: string, i: number) => { let j = i; while (j > 0 && spans[key][j] === 0) j--; return j; };
  const isLast = (key: string, i: number) => i === inv.rows.length - 1 || spans[key][i + 1] > 0;

  // Rows of a group share the height its longest merged text needs.
  doc.setFont("helvetica", "bold");
  doc.setFontSize(BODY_FONT);
  const minH = inv.rows.map(() => ROW_H);
  cols.forEach((c, ci) => {
    if (!c.merge) return;
    inv.rows.forEach((r, i) => {
      const n = spans[c.key][i];
      if (n <= 0) return;
      const need = wrap(doc, r[c.key] ?? "", widths[ci] - 2.4).length * 3.3 + 2.4;
      for (let k = i; k < i + n; k++) minH[k] = Math.max(minH[k], need / n);
    });
  });

  // A list too long for its column ("134,196,197,…") breaks after a comma,
  // never in the middle of a number.
  const cellText = (key: string, r: Record<string, string>, ci: number) => {
    const t = printText(inv.format, key, r);
    if (!t.includes(",") || /^-?[\d,]+(\.\d+)?$/.test(t)) return t;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(BODY_FONT);
    return doc.getTextWidth(t) > widths[ci] - 2.3 ? t.replace(/,\s*/g, ", ") : t;
  };

  const body: RowInput[] = inv.rows.map((r, i) => cols.map((c, ci): CellDef => {
    if (c.merge) {
      return {
        content: "",
        styles: {
          minCellHeight: minH[i],
          lineWidth: { top: spans[c.key][i] > 0 ? GRID : 0, bottom: isLast(c.key, i) ? GRID : 0, left: GRID, right: GRID },
        },
      };
    }
    return { content: cellText(c.key, r, ci), styles: { halign: c.align, minCellHeight: minH[i], ...(c.key === "amount" ? { fontStyle: "bold" as const } : {}) } };
  }));

  const hasBands = cols.some((c) => c.band);
  const head: RowInput[] = hasBands
    ? [
      [
        ...cols.filter((c) => !c.band).map((c): CellDef => ({ content: c.header, rowSpan: 2 })),
        { content: "PREV. AMOUNT", colSpan: 2 }, { content: "CURRENT AMOUNT", colSpan: 2 },
      ],
      cols.filter((c) => c.band).map((c) => c.header),
    ]
    : [cols.map((c) => c.header)];

  const rects = new Map<string, Rect>();
  const common = {
    theme: "grid" as const,
    margin: { left: M, right: M, top, bottom },
    styles: { font: "helvetica", fontSize: BODY_FONT, textColor: 0, lineColor: 0, lineWidth: GRID, cellPadding: 1.1, valign: "middle" as const, halign: "center" as const, overflow: "linebreak" as const },
    columnStyles,
    willDrawPage: ensureHead,
  };

  autoTable(doc, {
    ...common,
    startY: top,
    head,
    body: body.length ? body : [[{ content: "No entries", colSpan: cols.length, styles: { textColor: 120 } }]],
    headStyles: { fillColor: hours ? GREY : [255, 255, 255], textColor: 0, fontStyle: "bold", halign: "center", fontSize: 7.6, lineWidth: GRID, lineColor: 0 },
    showHead: "everyPage",
    rowPageBreak: "avoid",
    didDrawCell: (d) => {
      if (d.section !== "body" || d.row.index >= inv.rows.length) return;
      const c = cols[d.column.index];
      if (!c?.merge) return;
      const page = doc.getCurrentPageInfo().pageNumber;
      const start = groupStart(c.key, d.row.index);
      const key = `${c.key}:${start}:${page}`;
      const r = rects.get(key);
      if (r) r.h = d.cell.y + d.cell.height - r.y;
      else rects.set(key, { x: d.cell.x, y: d.cell.y, w: d.cell.width, h: d.cell.height, page, text: inv.rows[start][c.key] ?? "" });
    },
  });

  // Merged cells: closed top and bottom on every page they appear on, with
  // the text once per page, centred over the rows it covers.
  doc.setFont("helvetica", "bold");
  doc.setDrawColor(0);
  doc.setLineWidth(GRID);
  for (const r of rects.values()) {
    doc.setPage(r.page);
    doc.line(r.x, r.y, r.x + r.w, r.y);
    doc.line(r.x, r.y + r.h, r.x + r.w, r.y + r.h);
    if (!r.text.trim()) continue;
    let size = BODY_FONT, lines: string[] = [];
    for (; size >= 5; size -= 0.5) {
      doc.setFontSize(size);
      lines = wrap(doc, r.text, r.w - 2.4);
      if (lines.length * size * 0.41 + 1 <= r.h) break;
    }
    const lh = size * 0.41;
    const y0 = r.y + r.h / 2 - ((lines.length - 1) * lh) / 2 + size * 0.125;
    lines.forEach((t, i) => doc.text(t, r.x + r.w / 2, y0 + i * lh, { align: "center" }));
  }
  doc.setPage(doc.getNumberOfPages());
  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  /* ---------------------------------------------------------- totals */
  const t = tableTotals(inv);
  const n = cols.length;
  const label = (text: string, span = n - 1): CellDef => ({ content: text, colSpan: span, styles: { halign: "right", fontStyle: "bold" } });
  const value = (v: number, extra: object = {}): CellDef => ({ content: fmtMoney(v), styles: { halign: hours ? "center" : "right", fontStyle: "bold", ...extra } });
  const totals: RowInput[] = hours
    ? [
      [label("TOTAL HOURS", 2), { content: fmtMoney(t.hours), styles: { fontStyle: "bold" } }, "", ""],
      [label("TOTAL AMOUNT EXCLUDING VAT (AED)"), value(t.subtotal)],
      [label(`VAT (${t.vRate}%) AMOUNT (AED)`), value(t.vat)],
      // As on the owners' sheet: the account-details heading shares the grand-total row.
      [
        { content: "ACCOUNT DETAILS", colSpan: 2, styles: { halign: "left", fontStyle: "bold", fillColor: GREY } },
        { content: "TOTAL AMOUNT INCLUDING VAT (AED)", colSpan: 2, styles: { halign: "right", fontStyle: "bold", fontSize: 7.4, overflow: "visible" } },
        value(t.grand, { fontSize: 9 }),
      ],
    ]
    : [
      ...(t.rRate > 0 ? [[label("SUB TOTAL"), value(t.subtotal)], [label(`RETENTION (${t.rRate}%)`), value(t.retention)]] : []),
      [label("TOTAL"), value(t.total)],
      [label(`VAT (${t.vRate}%)`), value(t.vat)],
      [label("GRAND TOTAL"), value(t.grand, { fontSize: 9 })],
      [{ content: `IN WORDS: ${grandInWords(t.grand)}`, colSpan: n, styles: { halign: "left", fontStyle: "bold", fontSize: 8.5 } }],
    ];

  let totalsTop = y, totalsPage = doc.getNumberOfPages();
  autoTable(doc, {
    ...common,
    startY: y,
    body: totals,
    pageBreak: "avoid",
    didDrawCell: (d) => {
      if (d.row.index === 0 && d.column.index === 0) { totalsTop = d.cell.y; totalsPage = doc.getCurrentPageInfo().pageNumber; }
    },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  if (hours) {
    // Account details (with stamp) + regards, kept together.
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    const bank = wrap(doc, inv.bankLines, W / 2 - 4);
    const regards = wrap(doc, inv.regardsLines, W - 4);
    const bankH = Math.max(bank.length * 5 + 4, 34), regH = Math.max(regards.length, 1) * 5 + 4;
    if (y + bankH + regH > PAGE_H - bottom) {
      doc.addPage(); ensureHead(); y = top;
      doc.setFillColor(...GREY);
      doc.rect(M, y, W, 6.5, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text("ACCOUNT DETAILS", M + 2, y + 4.5);
      y += 6.5;
    }
    doc.setDrawColor(0);
    doc.setLineWidth(GRID);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.rect(M, y, W, bankH);
    bank.forEach((s, i) => doc.text(s, M + 2, y + 5 + i * 5));
    if (img.stampPng ?? img.stamp) doc.addImage((img.stampPng ?? img.stamp)!, img.stampPng ? "PNG" : "JPEG", M + W / 2 + 10, y + (bankH - 29) / 2, 48.5, 29);
    y += bankH;
    doc.rect(M, y, W, regH);
    regards.forEach((s, i) => doc.text(s, M + 2, y + 5 + i * 5));
  } else if (img.stampPng ?? img.stamp) {
    // Company stamp over the left of the totals, like an ink stamp on the print.
    doc.setPage(totalsPage);
    doc.addImage((img.stampPng ?? img.stamp)!, img.stampPng ? "PNG" : "JPEG", M + 22, totalsTop + 1.2, 46, 27.5);
    doc.setPage(doc.getNumberOfPages());
  }
  return doc;
}
