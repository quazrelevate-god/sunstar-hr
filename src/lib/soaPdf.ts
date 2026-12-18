import type { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { CellDef, RowInput } from "jspdf-autotable";
import { fmtMoney, parseNum } from "./invoice";
import type { InvoiceImages } from "./invoicePdf";
import { wrap } from "./invoicePdf";
import { soaCalc, soaCellText, soaColumns, soaTotals, soaWidths } from "./soa";
import type { SoaDoc } from "./soa";

/*
 * The statement of account as the page(s) after the invoice — laid out like
 * the owners' "SOA INVOICE" Excel sheet: A4 landscape with its own Sunstar
 * heading (logo, company name, "STATEMENT OF ACCOUNT", our TRN), the client /
 * project / period block, the invoice table, the balance outstanding, then
 * payment terms, bank details and the signature. It always carries its own
 * heading: a landscape page cannot sit on the portrait letterhead paper.
 */

const PW = 297, PH = 210, MX = 12, TW = PW - 2 * MX;
const HEAD_FILL: [number, number, number] = [221, 235, 247];
const GREY: [number, number, number] = [217, 217, 217];
const RED: [number, number, number] = [222, 0, 0];
/** Blank lines kept under the invoices, as on the owners' sheet (room to write payments in). */
const MIN_ROWS = 6;

const landscape = (doc: jsPDF) => doc.addPage("a4", "landscape");

export function appendSoaPage(doc: jsPDF, soa: SoaDoc, img: InvoiceImages): jsPDF {
  landscape(doc);
  doc.setTextColor(0);
  doc.setDrawColor(0);
  let y = 10;

  /* Heading */
  if (img.logo) doc.addImage(img.logo, "JPEG", MX, y - 1, 44, 15.4);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(soa.companyName.trim(), PW / 2, y + 5, { align: "center" });
  doc.setFontSize(11);
  doc.text(soa.title.trim(), PW / 2, y + 11, { align: "center" });
  doc.setFontSize(8.5);
  doc.text(soa.trnLine.trim(), PW / 2, y + 16, { align: "center" });
  y += 24;

  /* Client / project / period */
  const textX = MX + 24, LH = 4.5;
  doc.setFontSize(9);
  doc.text("Client", MX, y);
  if (soa.date.trim()) doc.text(`Date:${soa.date.trim()}`, PW - MX, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  const client = [soa.clientName, ...soa.clientAddress.split("\n"), soa.clientTrn]
    .map((s) => s.trim()).filter(Boolean).flatMap((s) => wrap(doc, s, 170));
  client.forEach((t, i) => doc.text(t, textX, y + i * LH));
  y += Math.max(client.length, 1) * LH + 1.3;
  for (const [label, value] of [["Project", soa.project], ["Period", soa.period]] as const) {
    doc.setFont("helvetica", "bold");
    doc.text(label, MX, y);
    const lines = wrap(doc, value, TW - 26);
    lines.forEach((t, i) => doc.text(t, textX, y + i * LH));
    y += Math.max(lines.length, 1) * LH + 1.3;
  }
  y += 0.6;

  /* Invoice table */
  const cols = soaColumns(soa);
  const widths = soaWidths(cols, TW);
  const amountAt = cols.findIndex((c) => c.key === "amount");
  const t = soaTotals(soa);
  const line = (cells: string[]): RowInput => cells.map((content, i): CellDef => ({
    content, styles: { halign: cols[i].key === "details" ? "left" : "center", minCellHeight: 6.4 },
  }));
  const body: RowInput[] = soa.rows.map((r) => { const c = soaCalc(r); return line(cols.map((col) => soaCellText(r, col, c))); });
  while (body.length < MIN_ROWS) body.push(line(cols.map(() => "")));
  const sums = t as unknown as Record<string, number>;
  const totalRow: RowInput = [
    { content: "TOTAL", colSpan: amountAt, styles: { halign: "center", fontStyle: "bold", fillColor: GREY } },
    ...cols.slice(amountAt).map((c): CellDef => ({
      content: c.key === "payDate" ? "" : fmtMoney(sums[c.key] ?? 0),
      styles: { halign: "center", fontStyle: "bold", fillColor: GREY, fontSize: 8.6 },
    })),
  ];

  // A long statement runs on: jsPDF keeps the landscape format for the pages
  // autoTable adds, and the column headings repeat on each.
  autoTable(doc, {
    startY: y,
    theme: "grid",
    margin: { left: MX, right: MX, top: 14, bottom: 10 },
    head: [cols.map((c) => c.header)],
    body: [...body, totalRow],
    showHead: "everyPage",
    styles: { font: "helvetica", fontSize: 7.5, textColor: 0, lineColor: 0, lineWidth: 0.2, cellPadding: 1.2, valign: "middle", halign: "center", overflow: "linebreak" },
    headStyles: { fillColor: HEAD_FILL, textColor: 0, fontStyle: "bold", fontSize: 7, halign: "center", lineWidth: 0.2, lineColor: 0 },
    columnStyles: Object.fromEntries(widths.map((w, i) => [i, { cellWidth: w }])),
    rowPageBreak: "avoid",
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  /* Balance outstanding + payment terms, bank details, signature — kept together */
  const bank = soa.bankLines.split("\n").map((s) => s.trim()).filter(Boolean);
  const sign = soa.signLines.split("\n").map((s) => s.trim()).filter(Boolean);
  const footH = 4 + 8 + 8 + Math.max(11 + bank.length * LH, 34 + Math.max(sign.length - 1, 0) * LH);
  if (y + footH > PH - 8) { landscape(doc); y = 14; }

  y += 4;
  const xAmount = MX + widths.slice(0, amountAt).reduce((a, b) => a + b, 0);
  const labelW = 66, valueW = 32, boxH = 8;
  doc.setFillColor(...GREY);
  doc.setLineWidth(0.3);
  doc.rect(xAmount - labelW, y, labelW + valueW, boxH, "FD");
  doc.line(xAmount, y, xAmount, y + boxH);
  doc.setTextColor(...RED);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Balance Outstanding", xAmount - 2, y + 5.6, { align: "right" });
  // A typed balance prints as typed (a number is formatted, words are kept).
  const typed = soa.outstanding.trim();
  doc.text(typed && parseNum(typed) == null ? typed : fmtMoney(t.outstanding), xAmount + valueW / 2, y + 5.6, { align: "center" });
  doc.setTextColor(0);
  y += boxH + 8;

  const top = y;
  doc.setFontSize(9.5);
  if (soa.paymentDue.trim()) doc.text(soa.paymentDue.trim(), MX, y);
  y += 6;
  if (bank.length) {
    doc.setFontSize(9);
    doc.text("Bank Details:", MX, y);
    doc.setLineWidth(0.2);
    doc.line(MX, y + 0.7, MX + doc.getTextWidth("Bank Details:"), y + 0.7);
    doc.setFont("helvetica", "normal");
    bank.forEach((s, i) => doc.text(s, MX, y + 5 + i * LH));
  }

  // Signature block on the right: company name, stamp with signature, signatory.
  const cx = PW - MX - 34;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  if (sign[0]) doc.text(sign[0], cx, top, { align: "center" });
  const stamp = img.stampPng ?? img.stamp;
  if (stamp) doc.addImage(stamp, img.stampPng ? "PNG" : "JPEG", cx - 22, top + 2, 44, 26.3);
  sign.slice(1).forEach((s, i) => {
    doc.setFont("helvetica", i === 0 ? "bold" : "normal");
    doc.text(s, cx, top + 33 + i * LH, { align: "center" });
  });
  return doc;
}
