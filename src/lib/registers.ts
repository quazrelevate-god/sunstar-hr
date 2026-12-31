/*
 * Office registers — inventory & tool requests, transport & vehicle requests,
 * petty cash, notes and the Supplier / Subcontractor tag (branch `registers`).
 * Tables: sql/2026-12-20_office_registers.sql. None of this touches Finance.
 */

export const T = {
  inventory: "sunstar_inventory",
  toolReq: "sunstar_tool_requests",
  vehicles: "sunstar_vehicles",
  vehicleReq: "sunstar_vehicle_requests",
  vehicleLogs: "sunstar_vehicle_logs",
  fuel: "sunstar_fuel_prices",
  petty: "sunstar_petty_cash",
  notes: "sunstar_notes",
  tags: "sunstar_client_tags",
} as const;
export const NOTES_BUCKET = "sunstar-notes";

export type ReqStatus = "requested" | "delivered" | "returned" | "rejected" | "cancelled";

export type InventoryItem = {
  id: string; name: string; company: string; address: string; phone: string; website: string;
  model_no: string; quantity: number; wear_pct: number; locked: boolean; sort: number;
};
/** What a worker sees of the stores (server function sunstar_tool_stock). */
export type StockRow = { id: string; name: string; model_no: string; quantity: number; out_qty: number; available: number; wear_pct: number };

type ReqBase = {
  id: string; employee_id: string; employee_name: string; hours_per_day: number;
  from_date: string; to_date: string; site: string; status: ReqStatus;
  delivered_at: string | null; returned_at: string | null; created_at: string;
};
export type ToolRequest = ReqBase & { item_id: string; qty: number; note: string; return_wear: number | null };
export type VehicleRequest = ReqBase & { vehicle_id: string; purpose: string };

export type Vehicle = {
  id: string; name: string; plate: string; reg_expiry: string | null; insurance_expiry: string | null;
  note: string; sort: number; active: boolean;
};
export type VehicleStatus = { id: string; name: string; plate: string; busy: boolean };
export type VehicleLog = {
  id: string; vehicle_id: string; log_date: string; start_km: number | null; end_km: number | null;
  petrol_cost: number | null; workshop_cost: number | null; repair_type: string;
  fine_date: string | null; fine_amount: number | null; fine_person: string;
};
/** AED per litre in one month (`month` = its first day), the same for every vehicle. */
export type FuelPrice = { month: string; petrol: number | null; diesel: number | null };
export type PettyRow = {
  id: string; entry_date: string; voucher_no: number | null; category: string; description: string;
  amount_received: number | null; paid_to: string; payment_mode: string; expense_amount: number | null;
  contact: string; remarks: string; created_at?: string;
};
export type Note = {
  id: string; author_id: string; author_name: string; site: string; body: string;
  audio_path: string | null; audio_secs: number | null; done: boolean; done_at: string | null; created_at: string;
};
export type ClientKind = "supplier" | "subcontractor";

/* ------------------------------------------------------------- dates */

export const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
export const dmy = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
/** Whole days from `a` to `b`, both counted (12th → 14th = 3). */
const utc = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
export function daysIncl(a: string, b: string): number {
  return Math.max(0, Math.round((utc(b) - utc(a)) / 86400000) + 1);
}
export const lastDay = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
/** Days until `iso` from `today` (negative = passed). */
export const daysUntil = (iso: string, today: string) => Math.round((utc(iso) - utc(today)) / 86400000);

/** The booking a request asks for: days × hours per day. */
export function booking(r: { from_date: string; to_date: string; hours_per_day: number }) {
  const days = daysIncl(r.from_date, r.to_date);
  return { days, hours: Math.round(days * Number(r.hours_per_day) * 10) / 10 };
}
/** Out and past its last day → the handover is late. */
export const isLate = (r: { status: ReqStatus; to_date: string }, today: string) => r.status === "delivered" && r.to_date < today;

export const STATUS_LABEL: Record<ReqStatus, string> = {
  requested: "Waiting for approval", delivered: "With you", returned: "Handed back", rejected: "Not approved", cancelled: "Cancelled",
};

/* ----------------------------------------------------------- numbers */

export const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = (n: number, d = 1) => n.toLocaleString("en-US", { maximumFractionDigits: d });
/** "1,234.5" → 1234.5; "" → null; junk → undefined. */
export function parseNum(s: string): number | null | undefined {
  const t = s.replace(/,/g, "").trim();
  if (!t) return null;
  if (!/^\d*\.?\d+$/.test(t)) return undefined;
  return Number(t);
}

/** A price per litre: at least two decimals, a third only when there is one. */
export const perLitre = (n: number | null | undefined) =>
  (n == null ? "" : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 }));

/* ---------------------------------------------------- vehicle register */

export type LogCalc = VehicleLog & {
  km: number | null; cumKm: number; cumPetrol: number; fine: number; rowTotal: number;
};
/** The register's worked-out columns, in date order. */
export function vehicleRegister(logs: VehicleLog[]) {
  const sorted = [...logs].sort((a, b) => a.log_date.localeCompare(b.log_date) || a.id.localeCompare(b.id));
  let cumKm = 0, cumPetrol = 0;
  const rows: LogCalc[] = sorted.map((l) => {
    const km = l.start_km != null && l.end_km != null ? Math.round((Number(l.end_km) - Number(l.start_km)) * 10) / 10 : null;
    cumKm += km ?? 0;
    cumPetrol += Number(l.petrol_cost ?? 0);
    const fine = Number(l.fine_amount ?? 0);
    return { ...l, km, cumKm, cumPetrol, fine, rowTotal: Number(l.petrol_cost ?? 0) + Number(l.workshop_cost ?? 0) + fine };
  });
  const total = {
    km: cumKm, petrol: cumPetrol,
    workshop: rows.reduce((s, r) => s + Number(r.workshop_cost ?? 0), 0),
    fines: rows.reduce((s, r) => s + r.fine, 0),
  };
  return { rows, total: { ...total, all: total.petrol + total.workshop + total.fines } };
}

/* ---------------------------------------------------------- petty cash */

export type PettyCalc = PettyRow & { balance: number };
export function pettyRegister(rows: PettyRow[], opening: number) {
  const sorted = [...rows].sort((a, b) => a.entry_date.localeCompare(b.entry_date)
    || (a.voucher_no ?? 0) - (b.voucher_no ?? 0) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  let bal = opening;
  const out: PettyCalc[] = sorted.map((r) => {
    bal += Number(r.amount_received ?? 0) - Number(r.expense_amount ?? 0);
    return { ...r, balance: Math.round(bal * 100) / 100 };
  });
  return {
    rows: out, opening,
    received: out.reduce((s, r) => s + Number(r.amount_received ?? 0), 0),
    spent: out.reduce((s, r) => s + Number(r.expense_amount ?? 0), 0),
    closing: Math.round(bal * 100) / 100,
  };
}
export const PETTY_CATEGORIES = ["Tools", "Safety Equipment", "Food & Refreshments", "Transport", "Fuel", "Materials", "Office", "Other"];
export const PAYMENT_MODES = ["Cash", "Card", "Bank transfer"];

/* --------------------------------------------------------- tools sheet */

/** One line of the Monthly Tools Inventory & Employee Acknowledgement Register,
 *  built from a handed-out request. */
export type ToolSheetRow = {
  date: string; tool: string; toolId: string; supplier: string; opening: number; issued: number;
  employee: string; employeeId: string; signed: boolean; returned: number; closing: number;
  condition: string; project: string; remarks: string;
};
export function toolSheet(items: InventoryItem[], reqs: ToolRequest[], codes: Map<string, string>, from: string, to: string): ToolSheetRow[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  // Requests that were handed out in the month, oldest first.
  const inMonth = reqs
    .filter((r) => r.delivered_at && r.delivered_at.slice(0, 10) >= from && r.delivered_at.slice(0, 10) <= to)
    .sort((a, b) => String(a.delivered_at).localeCompare(String(b.delivered_at)));
  // Opening stock of a tool = owned − what was still out when this line was handed out.
  return inMonth.map((r) => {
    const item = byId.get(r.item_id);
    const outBefore = reqs.filter((o) => o.item_id === r.item_id && o.id !== r.id && o.delivered_at
      && o.delivered_at < String(r.delivered_at) && (!o.returned_at || o.returned_at > String(r.delivered_at)))
      .reduce((s, o) => s + o.qty, 0);
    const opening = Math.max(0, (item?.quantity ?? 0) - outBefore);
    const returned = r.status === "returned" ? r.qty : 0;
    return {
      date: r.delivered_at!.slice(0, 10), tool: item?.name ?? "—", toolId: item?.model_no ?? "",
      supplier: item?.company ?? "", opening, issued: r.qty,
      employee: r.employee_name, employeeId: codes.get(r.employee_id) ?? "", signed: true,
      returned, closing: opening - r.qty + returned,
      condition: r.return_wear != null ? `${r.return_wear}% worn` : item ? `${item.wear_pct}% worn` : "",
      project: r.site, remarks: r.status === "returned" ? `Returned ${dmy(r.returned_at)}` : `Due back ${dmy(r.to_date)}`,
    };
  });
}

/** Client name → key: trimmed, single spaces, lower case (same as elsewhere). */
export const tagKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/* --------------------------------------------------------------- notes */

/** One note as it is written in the Excel and Word downloads (Dubai time). */
export function noteLine(n: Note) {
  const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai" }).format(new Date(iso));
  const voice = n.audio_path ? `[Voice note${n.audio_secs ? `, ${n.audio_secs} s` : ""} — listen in the app]` : "";
  return {
    date: day(n.created_at),
    time: new Date(n.created_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" }),
    text: [n.body, voice].filter(Boolean).join("\n"),
    status: n.done ? "Done" : "To do",
    doneOn: n.done && n.done_at ? day(n.done_at) : "",
  };
}
