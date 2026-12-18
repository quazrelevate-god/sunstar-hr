import { LIGHT_FIELDS } from "./supabase";
import type { WorkEntry } from "./supabase";
import { COMPANY_DEFAULTS, fmtMoney, nextInvoiceNo, parseNum, round2, todayDubaiDMY } from "./invoice";
import type { BillingClient } from "./invoice";
import { amountInWords, clientKey, pickCountField } from "./progress";
import type { SavedSoaRow } from "./soa";

/*
 * Client-specific invoice formats, modelled on the owners' sample invoices
 * (Invoice Samples/…, "INVOICE LINK.xlsx", Nov 2026). Each work-entry client
 * name has a saved PROFILE (sunstar_invoice_profiles) that says which format
 * it gets plus its "To" block, project line, numbering and retention.
 *
 *   itemised  GINCO Emaar South   SN · Scope · Type · Plot · Villa · Qty · Rate · Prev · Current
 *   slab      GINCO slab work     SN · Floor · Bedroom · Size/Phase or Zone · Villa · Qty · Rate · …
 *   lights    GINCO light fixing  one block per villa, a row per light type
 *   hours     manpower supply     S.No · Work description · Hours · Rate per hour · Cost
 *   proforma  China Railway       lib/progress.ts (proforma + summary tax invoice)
 *   standard  everyone else       lib/invoice.ts (generic material lines)
 *
 * The first four share one document shape (TableInvoice): a header block, a
 * table defined by columns, and totals. Like the other invoices every field
 * is a string so the admin can type freely before downloading.
 */

export type FormatId = "itemised" | "slab" | "lights" | "hours" | "proforma" | "standard";
export type TableFormat = Exclude<FormatId, "proforma" | "standard">;

export const FORMAT_LABELS: Record<FormatId, string> = {
  itemised: "GINCO · itemised (plot / villa)",
  slab: "GINCO · slab work",
  lights: "GINCO · light fixing by type",
  hours: "Manpower · hours",
  proforma: "China Railway · proforma + tax invoice",
  standard: "Standard (material lines)",
};
export const isTableFormat = (f: FormatId): f is TableFormat => f !== "proforma" && f !== "standard";

export type ProfileSettings = {
  /* itemised */
  rowBy?: "plot" | "villa";            // one row per plot (villas listed) or per villa
  qtyFrom?: "villas" | "count";        // Qty = number of villas, or the points counted
  floorCol?: boolean;                  // extra "Floor Type" column (plumbing)
  scopes?: Record<string, string>;     // entry description → printed scope of work
  rates?: Record<string, number>;      // remembered unit rates
  /* slab */
  cols?: "size_phase" | "zone";
  split?: boolean;                     // one invoice per phase (Grand Polo V.06 / V.07 / V.14)
  lastNoBy?: Record<string, string>;   // last invoice number per phase
  floors?: Record<string, string>;     // floor name as printed (SOG → RAFT SLAB)
  /* any table format */
  ourTrn?: string;                     // Sunstar TRN as printed for this client, when changed
  /* statement of account printed after the invoice: earlier invoices and payments */
  soa?: { rows: SavedSoaRow[] };
  /* hours */
  monthInNo?: boolean;                 // invoice number carries MM/YY (INV/ZA-AL-11/26/06)
  po?: string;
  site?: string;                       // shown when several sites share one invoice (Meptron)
  trades?: Record<string, string>;     // rate per hour → trade name (16.5 → ELECTRICIAN)
  /* proforma */
  lastProformaNo?: string;
  scope?: string;
  subject?: string;
  reference?: string;
  singleLine?: string;                 // whole job as one line (China Railway GI)
  uom?: string;
  contractQty?: number;
  rate?: number;
};

export type Profile = {
  client_key: string;
  client_label: string;
  format: FormatId;
  bill_name: string;
  bill_address: string;
  bill_trn: string;       // whole line as printed, e.g. "TRN: 100484592900003"
  project: string;
  last_invoice_no: string;
  retention: number;
  invoice_group: string | null;
  settings: ProfileSettings;
};

export type Col = {
  key: string;
  header: string;
  /** Width in mm on the A4 page; exactly one column has 0 = takes the rest. */
  w: number;
  align: "left" | "center" | "right";
  /** Consecutive equal cells are shown as one merged cell. */
  merge?: boolean;
  /** Sits under the "PREV. AMOUNT" / "CURRENT AMOUNT" heading. */
  band?: "prev" | "cur";
  num?: boolean;
};
export type TRow = { id: string } & Record<string, string>;

export type TableInvoice = {
  format: TableFormat;
  title: string;
  clientName: string;
  clientAddress: string;
  clientTrn: string;
  fromName: string;
  invoiceNo: string;
  invoiceDate: string;
  ourTrn: string;
  project: string;
  po: string;
  banner: string;
  columns: Col[];
  rows: TRow[];
  retentionRate: string;
  vatRate: string;
  bankLines: string;
  regardsLines: string;
};

let seq = 0;
const newId = () => `t${Date.now().toString(36)}${(seq++).toString(36)}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const up = (s: unknown) => (s ?? "").toString().trim().replace(/\s+/g, " ").toUpperCase();
/** "4 BR" / "4br" → "4BR" */
const brKey = (s: unknown) => up(s).replace(/\s+/g, "");
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Villa number as printed: "VILLA-23" / "villa no 23" / "023" → "23". */
export function villaLabel(v: unknown): string {
  const t = up(v).replace(/^VILLA\s*(?:NO\.?|NUMBER|#)?[\s\-_.:#]*(?=\S)/, "");
  return /^\d+$/.test(t) ? String(Number(t)) : t;
}
/** Same plot however its number was padded: "GC05-05" = "GC05-5". */
const plotKey = (plot: string) => plot.replace(/(\D)0+(\d+)$/, "$1$2");

/** Bedroom type for each entry. A blank or mistyped one ("440") takes the
 *  type its villa, then its plot, then the client mostly has. */
function typeResolver(rows: WorkEntry[]): (r: WorkEntry) => string {
  const ok = (t: string) => t !== "" && !/^\d+$/.test(t);
  const byVilla = new Map<string, Map<string, number>>(), byPlot = new Map<string, Map<string, number>>();
  const all = new Map<string, number>();
  const bump = (m: Map<string, number>, t: string) => m.set(t, (m.get(t) ?? 0) + 1);
  const at = (m: Map<string, Map<string, number>>, k: string) => m.get(k) ?? m.set(k, new Map()).get(k)!;
  const vKey = (r: WorkEntry) => `${plotKey(up(r.cluster))}|${villaLabel(r.villa)}`;
  for (const r of rows) {
    const t = brKey(r.bedroom_type);
    if (!ok(t)) continue;
    bump(at(byVilla, vKey(r)), t); bump(at(byPlot, plotKey(up(r.cluster))), t); bump(all, t);
  }
  const top = (m?: Map<string, number>) => (m ? [...m].sort((a, b) => b[1] - a[1])[0]?.[0] : undefined);
  return (r) => {
    const t = brKey(r.bedroom_type);
    return ok(t) ? t : top(byVilla.get(vKey(r))) ?? top(byPlot.get(plotKey(up(r.cluster)))) ?? top(all) ?? t;
  };
}

/** Slab floor as printed, however it was picked on the entry form. */
function slabFloor(raw: unknown, aliases?: Record<string, string>): string {
  let f = up(raw).replace(/[.\-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(SO|SOG|SLAB ON GRADE)$/.test(f)) f = "SOG";
  else if (/^(GF|GROUND FLOOR)( SLAB)?$/.test(f)) f = "GROUND FLOOR SLAB";
  else if (/^(FF|1ST FLOOR|FIRST FLOOR)( SLAB)?$/.test(f)) f = "FIRST FLOOR SLAB";
  else if (/^(SF|2ND FLOOR|SECOND FLOOR)( SLAB)?$/.test(f)) f = "SECOND FLOOR SLAB";
  else if (/^(RF|ROOF|ROOF FLOOR)( SLAB)?$/.test(f)) f = "ROOF FLOOR SLAB";
  return aliases?.[f] ?? f;
}
const amountOf = (r: WorkEntry) => Number(r.total_price ?? 0) || 0;
const countOf = (r: WorkEntry, key: string) => Number((r as any)[key] ?? 0) || 0;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(round2(n)));
const money2 = (n: number) => round2(n).toFixed(2);

/** Month the entries belong to (the latest one), for the banner and numbering. */
export function invoiceMonth(rows: WorkEntry[]): { y: number; m: number } | null {
  let best = "";
  for (const r of rows) {
    const d = (r.end_date || r.start_date || "").toString().slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(d) && d > best) best = d;
  }
  return best ? { y: Number(best.slice(0, 4)), m: Number(best.slice(5, 7)) } : null;
}

/** Next number in a client's series. Hours invoices carry the month:
 *  "INV/ZA-AL-11/26/06" → "INV/ZA-AL-12/26/07", "SS:EJAI:INV:11202603" → "…12202604". */
export function nextNoFor(last: string, monthInNo: boolean | undefined, month: { y: number; m: number } | null): string {
  if (!last.trim()) return "";
  if (monthInNo && month) {
    const mm = String(month.m).padStart(2, "0");
    const bump = (d: string) => String(Number(d) + 1).padStart(d.length, "0");
    const a = last.match(/^(.*?)(\d{2})\/(\d{2})\/(\d+)$/);
    if (a) return `${a[1]}${mm}/${String(month.y).slice(2)}/${bump(a[4])}`;
    const b = last.match(/^(.*?)(\d{2})(\d{4})(\d{2})$/);
    if (b) return `${b[1]}${mm}${month.y}${bump(b[4])}`;
  }
  return nextInvoiceNo(last);
}

/** Best-guess format for a client that has no saved profile yet. */
export function guessFormat(label: string, rows: WorkEntry[]): FormatId {
  if (/china\s*railway/i.test(label)) return "proforma";
  const supply = rows.filter((r) => /supply/i.test(`${r.villa ?? ""} ${r.description ?? ""}`)).length;
  if (rows.length && supply / rows.length > 0.5) return "hours";
  if (/gin[cg]o/i.test(label)) {
    if (rows.some((r) => LIGHT_FIELDS.some((f) => countOf(r, f.key as string) > 0))) return "lights";
    if (/slab|polo|palm/i.test(label) || rows.some((r) => /slab/i.test(`${r.description ?? ""} ${r.floor_type ?? ""}`))) return "slab";
    return "itemised";
  }
  return "standard";
}

export function blankProfile(label: string, format: FormatId): Profile {
  return {
    client_key: clientKey(label), client_label: label, format,
    bill_name: "", bill_address: "", bill_trn: "", project: "", last_invoice_no: "",
    retention: format === "hours" || format === "standard" ? 0 : format === "proforma" ? 5 : 10,
    invoice_group: null, settings: {},
  };
}

/** The company a client name belongs to: its first real word
 *  ("GINCO-PAWAN-GC05-SW/SO" → GINCO, "M/S MEPTRON …" → MEPTRON). */
const company = (s: string) => ((s ?? "").toUpperCase().match(/[A-Z]{3,}/)?.[0] ?? "").replace(/^GINGO$/, "GINCO");

/** Fill in a missing "To" block. A client name with no saved address takes
 *  the name, address and TRN of the same company's saved client — another
 *  site's profile, else the billing client saved before formats existed
 *  ("BILT EDEN -DEVA" → BILT MIDDLE EAST LLC, P.O.BOX:239 …). Without this a
 *  new site printed its own site name with no address, and downloading saved
 *  that blank block for next time. A block that already has an address, or a
 *  name the admin typed themselves, is left alone. */
export function completeParty(p: Profile, profiles: Profile[], clients: BillingClient[] = []): Profile {
  if (p.bill_address.trim()) return p;
  const mine = company(p.client_label);
  if (!mine) return p;
  const siteNames = new Set(profiles.map((x) => x.client_key));
  const isSiteName = (name: string) => !name.trim() || clientKey(name) === p.client_key || siteNames.has(clientKey(name));
  type Donor = { bill_name: string; bill_address: string; bill_trn: string };
  const donors: Donor[] = [
    ...profiles.filter((x) => x.client_key !== p.client_key && x.bill_address.trim() && x.bill_name.trim()
      && (company(x.client_label) === mine || company(x.bill_name) === mine)),
    ...clients.filter((c) => c.address?.trim() && company(c.name) === mine)
      .map((c) => ({ bill_name: c.name.trim(), bill_address: c.address.trim(), bill_trn: c.trn?.trim() ? `TRN: ${bareTrn(c.trn)}` : "" })),
  ];
  const donor = isSiteName(p.bill_name)
    ? donors[0]
    : donors.find((d) => clientKey(d.bill_name) === clientKey(p.bill_name));
  return donor ? { ...p, bill_name: donor.bill_name, bill_address: donor.bill_address, bill_trn: trnLine(donor.bill_trn) } : p;
}

/** Starting point for a client name with no saved profile: the guessed
 *  format, plus the "To" block of a saved client from the same company
 *  (a new "GINCO-…" job is still billed to GINCO). */
export function starterProfile(label: string, rows: WorkEntry[], profiles: Profile[], clients: BillingClient[] = []): Profile {
  return completeParty(blankProfile(label, guessFormat(label, rows)), profiles, clients);
}

/* ------------------------------------------------------------- columns */

const PREV_CUR: Col[] = [
  { key: "prevPct", header: "%", w: 9, align: "center", band: "prev" },
  { key: "prevTotal", header: "TOTAL", w: 14, align: "right", band: "prev", num: true },
  { key: "pct", header: "%", w: 11, align: "center", band: "cur", num: true },
  { key: "amount", header: "TOTAL", w: 19, align: "right", band: "cur", num: true },
];
const QTY_RATE: Col[] = [
  { key: "qty", header: "QTY", w: 10, align: "center", num: true },
  { key: "rate", header: "UNIT RATE", w: 13, align: "center", num: true },
];

export function columnsFor(format: TableFormat, s: ProfileSettings): Col[] {
  if (format === "itemised") {
    return [
      { key: "sn", header: "SN", w: 8, align: "center", merge: true },
      { key: "scope", header: "SCOPE OF WORK", w: 0, align: "center", merge: true },
      { key: "type", header: "TYPE", w: 11, align: "center", merge: true },
      { key: "plot", header: "PLOT NO", w: 18, align: "center", merge: true },
      { key: "villa", header: "VILLA NO", w: 16, align: "center" },
      ...(s.floorCol ? [{ key: "floor", header: "Floor Type", w: 14, align: "center" } as Col] : []),
      ...QTY_RATE, ...PREV_CUR,
    ];
  }
  if (format === "slab") {
    return [
      { key: "sn", header: "SN", w: 8, align: "center" },
      { key: "floor", header: "FLOOR TYPE", w: 0, align: "center" },
      { key: "bedroom", header: "TYPE OF BEDROOM", w: 20, align: "center" },
      ...(s.cols === "zone"
        ? [{ key: "zone", header: "ZONE", w: 14, align: "center" } as Col]
        : [{ key: "size", header: "SIZE", w: 18, align: "center" } as Col, { key: "phase", header: "PHASE", w: 14, align: "center" } as Col]),
      { key: "villa", header: "VILLA NO", w: 16, align: "center" },
      ...QTY_RATE, ...PREV_CUR,
    ];
  }
  if (format === "lights") {
    return [
      { key: "sn", header: "SN", w: 9, align: "center", merge: true },
      { key: "desc", header: "DESCRIPTION", w: 0, align: "center", merge: true },
      { key: "ltype", header: "LIGHT TYPE", w: 28, align: "left" },
      ...QTY_RATE, ...PREV_CUR,
    ];
  }
  return [
    { key: "sn", header: "S.NO", w: 14, align: "center" },
    { key: "desc", header: "WORK DESCRIPTION", w: 0, align: "center" },
    { key: "hours", header: "HOURS", w: 27, align: "center", num: true },
    { key: "rate", header: "RATE PER HOUR", w: 27, align: "center", num: true },
    { key: "amount", header: "COST IN AED", w: 28, align: "center", num: true },
  ];
}

/* ---------------------------------------------------------------- rows */

/** Unit rate and % complete for an amount: a remembered rate gives the
 *  progress (600 of 700 → 86%); otherwise the amount is the full rate.
 *  Over 100% means the entries were priced above the client's rate — it is
 *  left showing so the admin sees it (the preview highlights it). */
function rateAndPct(amount: number, qty: number, known: number | undefined): { rate: number; pct: number } {
  const q = qty > 0 ? qty : 1;
  if (known != null && known > 0) {
    const pct = (amount / (q * known)) * 100;
    return { rate: known, pct: Math.abs(pct - 100) < 0.5 ? 100 : pct };
  }
  return { rate: round2(amount / q), pct: 100 };
}

/** One floor however it was typed on the entry form: "ROOF" and "RF" are the
 *  same floor and must not print twice ("RF,ROOF"). */
const FLOOR_SHORT: Record<string, string> = { ROOF: "RF", GROUND: "GF", FIRST: "FF", SECOND: "SF", BASEMENT: "B" };

function itemisedRows(rows: WorkEntry[], s: ProfileSettings): TRow[] {
  const rowBy = s.rowBy ?? "villa", qtyFrom = s.qtyFrom ?? "count";
  const countKey = pickCountField(rows);
  const typeOf = typeResolver(rows);
  // The phase is part of the scope only where this client bills it apart
  // (GC05 "KITCHEN"); elsewhere it is free text the invoice ignores.
  const knownScope = (k: string) => s.scopes?.[k] != null || Object.keys(s.rates ?? {}).some((x) => x.startsWith(`${k}|`));
  type G = { scopeKey: string; type: string; plot: string; villas: Set<string>; floors: Set<string>; count: number; amount: number };
  const groups = new Map<string, G>();
  for (const r of rows) {
    const desc = up(r.description) || "WORK", phase = up(r.phase);
    const scopeKey = phase && knownScope(`${desc} · ${phase}`) ? `${desc} · ${phase}` : desc;
    const type = typeOf(r), plot = up(r.cluster), villa = villaLabel(r.villa);
    const key = [scopeKey, type, plotKey(plot), ...(rowBy === "villa" ? [villa] : [])].join("|");
    const g = groups.get(key) ?? { scopeKey, type, plot, villas: new Set<string>(), floors: new Set<string>(), count: 0, amount: 0 };
    if (villa) g.villas.add(villa);
    up(r.floor_type).split(/[\s,./-]+/).filter(Boolean)
      .map((f) => FLOOR_SHORT[f] ?? f).filter((f) => f !== "FLOOR")
      .forEach((f) => g.floors.add(f));
    g.count += countKey ? countOf(r, countKey) : 0;
    g.amount += amountOf(r);
    groups.set(key, g);
  }
  const first = (g: G) => [...g.villas].sort(natural)[0] ?? "";
  const list = [...groups.values()]
    .filter((g) => round2(g.amount) !== 0)     // nothing to bill (unpriced / maintenance)
    .sort((a, b) => natural(a.scopeKey, b.scopeKey) || natural(a.type, b.type) || natural(a.plot, b.plot) || natural(first(a), first(b)));

  const FLOORS = ["B", "GF", "FF", "SF", "RF"];
  const floorRank = (f: string) => (FLOORS.indexOf(f) + 1) || 99;
  let sn = 0, lastGroup = "";
  return list.map((g) => {
    const groupKey = `${g.scopeKey}|${g.type}`;
    if (groupKey !== lastGroup) { sn++; lastGroup = groupKey; }
    const qty = qtyFrom === "villas" || g.count <= 0 ? Math.max(1, g.villas.size) : g.count;
    const { rate, pct } = rateAndPct(g.amount, qty, s.rates?.[groupKey]);
    return {
      id: newId(), sn: String(sn),
      scope: s.scopes?.[g.scopeKey] ?? g.scopeKey, type: g.type, plot: g.plot,
      villa: [...g.villas].sort(natural).join(","),
      floor: [...g.floors].sort((x, y) => floorRank(x) - floorRank(y) || natural(x, y)).join(","),
      qty: fmt(qty), rate: fmt(rate), prevPct: "", prevTotal: "", pct: fmt(round2(pct)), amount: money2(g.amount),
      _scopeKey: g.scopeKey, _rateKey: groupKey,
    };
  });
}

/** "V06" / "v014" → "V.06" / "V.14" (as printed on the Grand Polo invoices). */
export function phaseLabel(cluster: unknown): string {
  const c = up(cluster);
  const m = c.match(/^V\.?\s*0*(\d+)$/);
  return m ? `V.${m[1].padStart(2, "0")}` : c;
}

/** Phases present in these entries — one invoice each when the profile splits. */
export const slabPhases = (rows: WorkEntry[]) =>
  [...new Set(rows.map((r) => phaseLabel(r.cluster)).filter(Boolean))].sort(natural);

function slabRows(rows: WorkEntry[], s: ProfileSettings, phase: string | null): TRow[] {
  type G = { floor: string; bedroom: string; size: string; phase: string; zone: string; villa: string; amount: number; order: number };
  const groups = new Map<string, G>();
  const typeOf = typeResolver(rows);
  const SIZE = /^(SMALL|MEDIUM|LARGE|XL|EXTRA LARGE)$/;
  let order = 0;
  for (const r of rows) {
    const ph = phaseLabel(r.cluster);
    if (phase && ph !== phase) continue;
    const zone = up(r.cluster).replace(/^ZONE[\s-]*/, "") || (/^[A-Z]$/.test(up(r.phase)) ? up(r.phase) : "");
    const g0: G = {
      floor: slabFloor(r.floor_type, s.floors) || "SLAB", bedroom: typeOf(r),
      size: [up(r.apartment_number), up(r.phase)].find((x) => SIZE.test(x)) ?? "",
      phase: ph, zone, villa: villaLabel(r.villa), amount: 0, order: order++,
    };
    const key = [g0.floor, s.cols === "zone" ? g0.zone : g0.phase, g0.villa].join("|");
    const g = groups.get(key) ?? g0;
    if (!g.size) g.size = g0.size;
    g.amount += amountOf(r);
    groups.set(key, g);
  }
  const FLOORS = ["SOG", "RAFT SLAB", "GROUND FLOOR SLAB", "FIRST FLOOR SLAB", "FF SLAB", "SECOND FLOOR SLAB", "SF SLAB", "ROOF FLOOR SLAB", "RF SLAB"];
  const rank = (f: string) => (FLOORS.indexOf(f) + 1) || 99;
  const list = [...groups.values()]
    .filter((g) => round2(g.amount) !== 0)
    .sort((a, b) => (s.cols === "zone" ? 0 : natural(a.phase, b.phase)) || rank(a.floor) - rank(b.floor) || natural(a.floor, b.floor)
      || natural(a.zone, b.zone) || natural(a.villa, b.villa));
  return list.map((g, i) => {
    const rateKey = s.cols === "zone" ? g.floor : `${g.floor}|${g.size}`;
    const { rate, pct } = rateAndPct(g.amount, 1, s.rates?.[rateKey]);
    return {
      id: newId(), sn: String(i + 1), floor: g.floor, bedroom: g.bedroom, size: g.size, phase: g.phase, zone: g.zone, villa: g.villa,
      qty: "1", rate: fmt(rate), prevPct: "", prevTotal: "0.00", pct: fmt(round2(pct)), amount: money2(g.amount), _rateKey: rateKey,
    };
  });
}

function lightRows(rows: WorkEntry[], s: ProfileSettings): TRow[] {
  type V = { villa: string; bedroom: string; qty: Record<string, number>; any: number };
  const villas = new Map<string, V>();
  const typeOf = typeResolver(rows);
  for (const r of rows) {
    const villa = villaLabel(r.villa);
    const v = villas.get(villa) ?? { villa, bedroom: typeOf(r), qty: {}, any: 0 };
    for (const f of LIGHT_FIELDS) {
      const n = countOf(r, f.key as string);
      v.qty[f.key as string] = (v.qty[f.key as string] ?? 0) + n;
      v.any += n;
    }
    villas.set(villa, v);
  }
  const out: TRow[] = [];
  [...villas.values()].filter((v) => v.any > 0).sort((a, b) => natural(a.villa, b.villa)).forEach((v, i) => {
    const desc = `${v.bedroom ? `${v.bedroom} ` : ""}VILLA NO-${v.villa} LIGHT FIXING`;
    for (const f of LIGHT_FIELDS) {
      const qty = v.qty[f.key as string] ?? 0;
      const rate = s.rates?.[f.key as string] ?? 10;
      out.push({
        id: newId(), sn: String(i + 1), desc, ltype: f.label.toUpperCase(),
        qty: qty ? fmt(qty) : "", rate: fmt(rate), prevPct: "", prevTotal: "0.00", pct: "100", amount: money2(qty * rate),
        _rateKey: f.key as string,
      });
    }
  });
  return out;
}

function hourRows(rows: WorkEntry[], profile: Profile, profiles: Map<string, Profile>, month: { y: number; m: number } | null): TRow[] {
  type G = { site: string; rate: number; hours: number; amount: number; trade: string };
  const groups = new Map<string, G>();
  const labels = new Set(rows.map((r) => clientKey(r.client)));
  for (const r of rows) {
    const hours = Number(r.hours ?? 0) || 0;
    if (hours <= 0) continue;
    const p = profiles.get(clientKey(r.client)) ?? profile;
    const rate = round2(amountOf(r) / hours);
    const site = labels.size > 1 ? (p.settings.site ?? up(r.client)) : "";
    const key = `${site}|${rate}`;
    const g = groups.get(key) ?? { site, rate, hours: 0, amount: 0, trade: p.settings.trades?.[String(rate)] ?? "ELECTRICIAN" };
    g.hours += hours;
    g.amount += amountOf(r);
    groups.set(key, g);
  }
  const when = month ? `${MONTHS[month.m - 1].toUpperCase()}-${month.y}` : "";
  return [...groups.values()]
    .sort((a, b) => natural(a.site, b.site) || b.rate - a.rate)
    .map((g, i) => ({
      id: newId(), sn: String(i + 1),
      desc: `${g.site ? `${g.site} ` : ""}TOTAL ${g.trade} HOURS${when ? ` IN ${when}` : ""}`,
      hours: money2(g.hours), rate: money2(g.rate), amount: money2(g.amount),
    }));
}

/* ------------------------------------------------------------- builder */

export function buildTableInvoice(opts: {
  format: TableFormat;
  rows: WorkEntry[];
  profile: Profile;
  /** Every saved profile by client key — sites sharing one hours invoice. */
  profiles: Map<string, Profile>;
  /** Slab invoices split by phase: which one (null = all). */
  phase?: string | null;
}): TableInvoice {
  const { format, rows, profile, profiles } = opts;
  const s = profile.settings;
  const month = invoiceMonth(rows);
  const monthText = month ? `${MONTHS[month.m - 1]} ${month.y}` : "";
  const phase = format === "slab" && s.split ? (opts.phase ?? null) : null;

  const body = format === "itemised" ? itemisedRows(rows, s)
    : format === "slab" ? slabRows(rows, s, phase)
    : format === "lights" ? lightRows(rows, s)
    : hourRows(rows, profile, profiles, month);

  const lastNo = format === "slab" && s.split
    ? (phase ? (s.lastNoBy?.[phase] ?? "") : "")
    : profile.last_invoice_no;

  return {
    format,
    title: "TAX INVOICE",
    clientName: profile.bill_name || profile.client_label,
    clientAddress: profile.bill_address,
    clientTrn: trnLine(profile.bill_trn),
    fromName: COMPANY_DEFAULTS.fromName,
    invoiceNo: nextNoFor(lastNo, s.monthInNo, month),
    invoiceDate: todayDubaiDMY(),
    ourTrn: s.ourTrn?.trim() || COMPANY_DEFAULTS.ourTrn,
    project: profile.project.replace("{phase}", phase ?? "").replace(/-$/, ""),
    po: s.po ?? "",
    banner: format === "hours"
      ? `Invoice for The Month Of ${monthText}`
      : `TAX INVOICE FOR THE MONTH OF ${monthText.toUpperCase()}`,
    columns: columnsFor(format, s),
    rows: body,
    retentionRate: format === "hours" ? "0" : fmt(profile.retention),
    vatRate: "5",
    bankLines: COMPANY_DEFAULTS.bankLines,
    regardsLines: COMPANY_DEFAULTS.regardsLines,
  };
}

/** A blank row to type into — it joins the group of the row above. */
export function blankRow(inv: TableInvoice): TRow {
  const last = inv.rows[inv.rows.length - 1];
  const row: TRow = { id: newId() };
  for (const c of inv.columns) row[c.key] = c.merge && last ? (last[c.key] ?? "") : "";
  if (!last || !inv.columns.some((c) => c.merge)) row.sn = String(inv.rows.length + 1);
  if (inv.format !== "hours") { row.pct = "100"; row.qty = "1"; }
  return row;
}

/* -------------------------------------------------------- calculations */

/** Apply an edit to one row and keep its amount consistent. */
export function editRow(format: TableFormat, row: TRow, field: string, value: string): TRow {
  const next = { ...row, [field]: value };
  const n = (k: string) => parseNum(next[k] ?? "");
  if (format === "hours") {
    if (field === "hours" || field === "rate") {
      const h = n("hours"), r = n("rate");
      if (h != null && r != null) next.amount = money2(h * r);
    }
    return next;
  }
  if (field === "qty" || field === "rate" || field === "pct") {
    const q = n("qty") ?? 0, r = n("rate"), p = next.pct.trim() === "" ? 100 : n("pct");
    if (r != null && p != null) next.amount = money2((q * r * p) / 100);
  } else if (field === "amount") {
    const q = n("qty") ?? 0, r = n("rate"), a = n("amount");
    if (a != null && r != null && q * r > 0) next.pct = fmt(round2((a / (q * r)) * 100));
  }
  return next;
}

export function tableTotals(inv: TableInvoice) {
  const sum = (k: string) => round2(inv.rows.reduce((t, r) => t + (parseNum(r[k] ?? "") ?? 0), 0));
  const subtotal = sum("amount");
  const rRate = parseNum(inv.retentionRate) ?? 0;
  const retention = round2((subtotal * rRate) / 100);
  const total = round2(subtotal - retention);
  const vRate = parseNum(inv.vatRate) ?? 0;
  const vat = round2((total * vRate) / 100);
  return { subtotal, rRate, retention, total, vRate, vat, grand: round2(total + vat), hours: inv.format === "hours" ? sum("hours") : 0 };
}

/** Serial numbers after rows were added or removed: 1, 2, 3 … per row, or
 *  per group where the SN cell is merged. */
export function renumber(inv: TableInvoice): TRow[] {
  if (!inv.columns.find((c) => c.key === "sn")?.merge) return inv.rows.map((r, i) => ({ ...r, sn: String(i + 1) }));
  let n = 0, last: string | null = null;
  return inv.rows.map((r) => {
    if (r.sn !== last) { n++; last = r.sn; }
    return { ...r, sn: String(n) };
  });
}

/** Grand total in words, as on the owners' invoices: "… and Fifty Fils Only",
 *  or "… Dirhams Only" for a whole amount. */
export function grandInWords(n: number): string {
  const w = amountInWords(n);
  return Math.round(Math.abs(n) * 100) % 100 === 0 ? w.replace(/ Only$/, " Dirhams Only") : w;
}

/** Client TRN without its printed label ("TRN: 1004…" → "1004…"), and back. */
export const bareTrn = (s: string) => (s ?? "").replace(/^\s*(?:VAT\s*)?(?:TRN|VAT)\s*(?:NO\.?|#)?\s*[:.#-]?\s*/i, "").trim();
/** The client's TRN line as printed. The owners' older sheets said
 *  "VAT # 1004…"; they asked for "TRN" instead (2026-12-19). Any other label
 *  ("TRN NO.", "TRN-") stays as it is on that client's own invoices. */
export const trnLine = (s: string) => (s ?? "").replace(/^\s*VAT\s*(?:TRN\s*)?(?:NO\.?|#)?\s*[:.#-]?\s*(?=\d)/i, "TRN: ");
export function labelledTrn(typed: string, old: string): string {
  const t = typed.trim();
  if (!t || /[a-z]/i.test(t)) return trnLine(t);
  const m = trnLine(old ?? "").match(/^\s*((?:TRN|VAT)\s*(?:NO\.?|#)?\s*[:.#-]?\s*)/i);
  return `${m ? m[1] : "TRN: "}${t}`;
}

/** "86%" — whole percent, as printed. */
export const pctText = (s: string) => {
  const n = parseNum(s ?? "");
  return n == null ? (s ?? "") : `${Math.round(n)}%`;
};

/** A cell as printed: money with two decimals, "86%", grouped numbers. */
export function printText(format: TableFormat, key: string, r: Record<string, string>): string {
  const v = r[key] ?? "";
  const hours = format === "hours";
  const num = (digits?: number) => {
    const n = parseNum(v);
    return n == null ? v : digits == null ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : fmtMoney(n);
  };
  if (key === "pct" || key === "prevPct") return v.trim() ? pctText(v) : "";
  if (key === "amount" || key === "prevTotal" || (hours && (key === "rate" || key === "hours"))) return v.trim() ? num(2) : "";
  if (key === "qty" || key === "rate") return num();
  return v;
}

/** Width of every column in mm for a table `total` mm wide. */
export function columnWidths(cols: Col[], total: number): number[] {
  const fixed = cols.reduce((t, c) => t + c.w, 0);
  return cols.map((c) => (c.w > 0 ? c.w : Math.max(24, total - fixed)));
}

/* Helvetica advance widths (1/1000 em) for the printable ASCII range — the
 * PDF's own font, so the preview sizes its columns the way the PDF does
 * without loading the PDF library. */
const HELV = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584"
  .split(" ").map(Number);
const HELV_BOLD = "278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584"
  .split(" ").map(Number);
/** Width of `text` in mm, set in Helvetica at `size` pt. */
export function helvWidth(text: string, bold: boolean, size: number): number {
  const t = bold ? HELV_BOLD : HELV;
  let units = 0;
  for (const ch of text) { const c = ch.charCodeAt(0); units += c >= 32 && c <= 126 ? t[c - 32] : 600; }
  return (units / 1000) * size * (25.4 / 72);
}

/** Text width in mm at the table's body size. */
export type Measure = (text: string, bold: boolean) => number;
export const TABLE_FONT = 8;
export const helvMeasure: Measure = (text, bold) => helvWidth(text, bold, TABLE_FONT);

const CELL_PAD = 3;        // both paddings of a cell plus a little air (mm)
/** The least the free-text column keeps (it also never gets narrower than its longest word). */
const FLEX_MIN: Record<TableFormat, number> = { itemised: 30, slab: 28, lights: 36, hours: 50 };

/** Column widths that keep every cell on ONE line where the page allows it.
 *  A fixed column grows to its longest cell ("MAINTANCE", "GF,FF,RF") instead
 *  of dropping the last letters to a second line; the room comes out of the
 *  wide free-text column (scope / description). A column never grows past
 *  ~2.6× its normal width — longer lists (many villas of one plot) wrap. */
export function fitWidths(inv: TableInvoice, total: number, measure: Measure = helvMeasure): number[] {
  const cols = inv.columns;
  const want = cols.map((c) => {
    if (c.w <= 0) return 0;
    const bold = !!c.merge || c.key === "amount";
    let need = 0;
    for (const r of inv.rows) {
      const t = printText(inv.format, c.key, r);
      if (t) need = Math.max(need, measure(t, bold));
    }
    for (const word of c.header.split(/\s+/)) need = Math.max(need, measure(word, true));
    const cap = Math.max(c.w, Math.min(46, c.w * 2.6));
    return Math.max(c.w, Math.min(need + CELL_PAD, cap));
  });
  const base = cols.reduce((t, c) => t + c.w, 0);
  const extra = want.reduce((t, w) => t + w, 0) - base;
  // The free-text column wraps between words, so it needs its longest word.
  const flex = cols.find((c) => c.w <= 0);
  let flexMin = FLEX_MIN[inv.format];
  if (flex) {
    for (const r of inv.rows) for (const word of (r[flex.key] ?? "").split(/\s+/)) flexMin = Math.max(flexMin, measure(word, true) + CELL_PAD);
    flexMin = Math.min(flexMin, 60);
  }
  const room = Math.max(0, total - base - flexMin);
  const k = extra > room && extra > 0 ? room / extra : 1;      // not enough room: share it out
  const fitted = cols.map((c, i) => (c.w > 0 ? c.w + (want[i] - c.w) * k : 0));
  const fixed = fitted.reduce((t, w) => t + w, 0);
  return fitted.map((w, i) => (cols[i].w > 0 ? w : Math.max(24, total - fixed)));
}

/** Row spans for a merged column: for each row, how many rows its cell
 *  covers (0 = covered by the cell above). A column only merges inside the
 *  runs of the merged columns to its left. */
export function mergeSpans(inv: TableInvoice): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  const merged = inv.columns.filter((c) => c.merge).map((c) => c.key);
  merged.forEach((key, depth) => {
    const spans = inv.rows.map(() => 1);
    const same = (a: TRow, b: TRow) => merged.slice(0, depth + 1).every((k) => (a[k] ?? "") === (b[k] ?? ""));
    let start = 0;
    for (let i = 1; i <= inv.rows.length; i++) {
      if (i < inv.rows.length && same(inv.rows[i], inv.rows[start])) { spans[i] = 0; continue; }
      spans[start] = i - start;
      start = i;
    }
    out[key] = spans;
  });
  return out;
}

/** What to remember on the client's profile after a download. */
export function profileAfter(profile: Profile, inv: TableInvoice, phase: string | null): Profile {
  const s: ProfileSettings = { ...profile.settings };
  const split = inv.format === "slab" && !!s.split;
  if (inv.format !== "hours") {
    const rates: Record<string, number> = { ...(s.rates ?? {}) };
    for (const r of inv.rows) { const v = parseNum(r.rate ?? ""); if (r._rateKey && v != null && v > 0) rates[r._rateKey] = v; }
    s.rates = rates;
  }
  if (inv.format === "itemised") {
    const scopes: Record<string, string> = { ...(s.scopes ?? {}) };
    for (const r of inv.rows) if (r._scopeKey && r.scope?.trim()) scopes[r._scopeKey] = r.scope.trim();
    s.scopes = scopes;
  }
  if (inv.format === "hours") s.po = inv.po.trim() || undefined;
  s.ourTrn = inv.ourTrn.trim() && inv.ourTrn.trim() !== COMPANY_DEFAULTS.ourTrn ? inv.ourTrn.trim() : undefined;
  if (split && phase && inv.invoiceNo.trim()) s.lastNoBy = { ...(s.lastNoBy ?? {}), [phase]: inv.invoiceNo.trim() };
  return {
    ...profile,
    format: inv.format,
    bill_name: inv.clientName.trim(),
    bill_address: inv.clientAddress.trim(),
    bill_trn: inv.clientTrn.trim(),
    project: split ? profile.project : inv.project.trim(),
    last_invoice_no: split ? profile.last_invoice_no : (inv.invoiceNo.trim() || profile.last_invoice_no),
    retention: parseNum(inv.retentionRate) ?? profile.retention,
    settings: s,
  };
}
