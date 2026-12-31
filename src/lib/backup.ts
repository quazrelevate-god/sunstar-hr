// Full backup of every Sunstar table (and the voice-note recordings) to the
// admin's own device. Two files: a complete .json (everything, exactly as
// stored, for restoring) and an .xlsx with one sheet per table (for reading).
//
// When a new sunstar_ table is added to the database, ADD IT TO TABLES BELOW,
// otherwise it is left out of the backup.
import * as XLSX from "xlsx";
import { supabase } from "./supabase";
import { NOTES_BUCKET } from "./registers";

export const TABLES: { name: string; label: string; order: string[] }[] = [
  { name: "sunstar_work_entries",     label: "Work entries",          order: ["id"] },
  { name: "sunstar_employees",        label: "Employees",             order: ["id"] },
  { name: "sunstar_progress_items",   label: "Progress items",        order: ["client_label", "section", "item"] },
  { name: "sunstar_client_fields",    label: "Worker form fields",    order: ["client_key"] },
  { name: "sunstar_saved_filters",    label: "Saved searches",        order: ["id"] },
  { name: "sunstar_invoice_profiles", label: "Invoice formats",       order: ["client_key"] },
  { name: "sunstar_invoice_clients",  label: "Invoice clients",       order: ["id"] },
  { name: "sunstar_finance_months",   label: "Finance months",        order: ["year", "month"] },
  { name: "sunstar_finance_years",    label: "Finance years",         order: ["year"] },
  { name: "sunstar_loans",            label: "Loans",                 order: ["id"] },
  { name: "sunstar_client_tags",      label: "Client tags",           order: ["client_key"] },
  { name: "sunstar_inventory",        label: "Inventory",             order: ["id"] },
  { name: "sunstar_tool_requests",    label: "Tool requests",         order: ["id"] },
  { name: "sunstar_vehicles",         label: "Vehicles",              order: ["id"] },
  { name: "sunstar_vehicle_requests", label: "Vehicle requests",      order: ["id"] },
  { name: "sunstar_vehicle_logs",     label: "Vehicle register",      order: ["id"] },
  { name: "sunstar_fuel_prices",      label: "Fuel prices",           order: ["month"] },
  { name: "sunstar_petty_cash",       label: "Petty cash",            order: ["id"] },
  { name: "sunstar_notes",            label: "Notes",                 order: ["id"] },
];

const PAGE = 1000;
const LAST_KEY = "sunstar-last-backup"; // also read in BackupPanel.tsx
type Row = Record<string, unknown>;

export type BackupResult = {
  file: string;
  counts: { label: string; name: string; rows: number; expected: number }[];
  audio: { files: number; failed: string[] };
  ok: boolean;
};

async function readTable(name: string, order: string[]): Promise<{ rows: Row[]; expected: number }> {
  const head = await supabase.from(name).select("*", { count: "exact", head: true });
  if (head.error) throw new Error(`${name}: ${head.error.message}`);
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase.from(name).select("*");
    for (const c of order) q = q.order(c, { ascending: true });
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw new Error(`${name}: ${error.message}`);
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGE) break;
  }
  return { rows, expected: head.count ?? rows.length };
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function saveBlob(blob: Blob, file: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = file;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const XL_MAX = 32000; // Excel's cell limit is 32,767 characters
function cell(v: unknown): string | number | boolean {
  if (v === null || v === undefined) return "";
  if (typeof v === "number" || typeof v === "boolean") return v;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > XL_MAX ? s.slice(0, XL_MAX) + " …(cut in Excel — complete in the .json file)" : s;
}

export async function runBackup(onStep: (msg: string) => void): Promise<BackupResult> {
  const stamp = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const tag = `${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}_${pad(stamp.getHours())}${pad(stamp.getMinutes())}`;
  const file = `Sunstar_Backup_${tag}`;

  const tables: Record<string, Row[]> = {};
  const counts: BackupResult["counts"] = [];
  for (const t of TABLES) {
    onStep(`Reading ${t.label}…`);
    const { rows, expected } = await readTable(t.name, t.order);
    tables[t.name] = rows;
    counts.push({ label: t.label, name: t.name, rows: rows.length, expected });
  }

  // Voice notes: every recording the notes point to, stored inside the .json.
  const audio: Record<string, { type: string; base64: string }> = {};
  const failed: string[] = [];
  const paths = (tables.sunstar_notes ?? []).map((n) => n.audio_path).filter((p): p is string => typeof p === "string" && !!p);
  for (let i = 0; i < paths.length; i++) {
    onStep(`Saving voice notes ${i + 1} of ${paths.length}…`);
    const { data, error } = await supabase.storage.from(NOTES_BUCKET).download(paths[i]);
    if (error || !data) { failed.push(paths[i]); continue; }
    audio[paths[i]] = { type: data.type, base64: toBase64(await data.arrayBuffer()) };
  }

  onStep("Writing the files…");
  const payload = {
    app: "Sunstar HR",
    kind: "full-backup",
    version: 1,
    created_at: stamp.toISOString(),
    counts: Object.fromEntries(counts.map((c) => [c.name, c.rows])),
    tables,
    voice_notes: audio,
  };
  saveBlob(new Blob([JSON.stringify(payload)], { type: "application/json" }), `${file}.json`);

  const wb = XLSX.utils.book_new();
  const summary: (string | number)[][] = [["Sunstar HR — full backup"], ["Taken", stamp.toLocaleString()], [], ["Table", "Rows"]];
  counts.forEach((c) => summary.push([c.label, c.rows]));
  summary.push([], ["Voice notes", Object.keys(audio).length], [], ["The .json file saved next to this one holds everything, including the recordings."]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), "Summary");
  for (const t of TABLES) {
    const rows = tables[t.name];
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const aoa = [cols, ...rows.map((r) => cols.map((c) => cell(r[c])))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows.length ? aoa : [["(empty)"]]), t.label.slice(0, 31));
  }
  XLSX.writeFile(wb, `${file}.xlsx`);

  const ok = counts.every((c) => c.rows === c.expected) && failed.length === 0;
  const result: BackupResult = { file, counts, audio: { files: Object.keys(audio).length, failed }, ok };
  try { localStorage.setItem(LAST_KEY, JSON.stringify({ at: stamp.toISOString(), ok })); } catch { /* private mode */ }
  return result;
}

