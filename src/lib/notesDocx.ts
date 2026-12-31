// The notes as a Word document. Word rather than PDF: the PDF fonts here only
// have English letters, and a worker may type in Arabic, Hindi or Tamil.
// Loaded lazily, only when someone exports.
import {
  AlignmentType, Document, Footer, HeadingLevel, Packer, Paragraph, ShadingType, Table, TableCell, TableLayoutType,
  TableRow, TextRun, WidthType,
} from "docx";
import type { Note } from "./registers";
import { noteLine } from "./registers";

// Column widths in twentieths of a point; they add up to A4 less the margins.
const COLS = [
  { head: "Date", w: 1500 }, { head: "Site", w: 1900 }, { head: "Written by", w: 1500 },
  { head: "Note", w: 4366 }, { head: "Status", w: 1200 },
];
const TOTAL = COLS.reduce((s, c) => s + c.w, 0);

/** A cell; each line of the text is its own paragraph. */
const cell = (i: number, text: string, o: { bold?: boolean; fill?: string; strike?: boolean } = {}) => new TableCell({
  width: { size: COLS[i].w, type: WidthType.DXA },
  margins: { top: 60, bottom: 60, left: 90, right: 90 },
  ...(o.fill ? { shading: { type: ShadingType.CLEAR, color: "auto", fill: o.fill } } : {}),
  children: text.split("\n").map((t) => new Paragraph({ children: [new TextRun({ text: t, bold: o.bold, strike: o.strike })] })),
});

export async function downloadNotesDocx(notes: Note[], scope: string, file: string) {
  const today = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai" }).format(new Date());
  const doc = new Document({
    title: file, creator: "Sunstar Technical Services LLC",
    styles: { default: { document: { run: { font: "Calibri", size: 20 } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 720, bottom: 720, left: 720, right: 720 } } },
      footers: { default: new Footer({ children: [new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: `Sunstar Technical Services LLC · generated ${today}`, size: 16, color: "777777" })],
      })] }) },
      children: [
        new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: "Notes", bold: true, size: 32, color: "000000" })] }),
        new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: `${scope} · ${notes.length} note${notes.length === 1 ? "" : "s"}`, color: "555555" })] }),
        new Table({
          width: { size: TOTAL, type: WidthType.DXA }, columnWidths: COLS.map((c) => c.w), layout: TableLayoutType.FIXED,
          rows: [
            new TableRow({ tableHeader: true, children: COLS.map((c, i) => cell(i, c.head, { bold: true, fill: "FFF2CC" })) }),
            ...notes.map((n) => {
              const l = noteLine(n);
              return new TableRow({ cantSplit: true, children: [
                cell(0, `${l.date}\n${l.time}`), cell(1, n.site, { bold: true }), cell(2, n.author_name),
                cell(3, l.text, { strike: n.done }), cell(4, l.doneOn ? `${l.status}\n${l.doneOn}` : l.status),
              ] });
            }),
          ],
        }),
      ],
    }],
  });
  const url = URL.createObjectURL(await Packer.toBlob(doc));
  const a = document.createElement("a");
  a.href = url; a.download = `${file}.docx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
