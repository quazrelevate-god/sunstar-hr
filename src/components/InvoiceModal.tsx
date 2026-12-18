import { useEffect, useMemo, useRef, useState } from "react";
import { supabase, COUNT_FIELDS } from "../lib/supabase";
import type { WorkEntry } from "../lib/supabase";
import type { ToastKind } from "./Toast";
import {
  blankLine, buildInvoice, editLine, fmtMoney, matchBillingClient, nextInvoiceNo, parseNum, totals,
} from "../lib/invoice";
import type { BillingClient, InvoiceDoc, InvoiceLine } from "../lib/invoice";
import {
  buildProgressRows, buildProforma, buildSummary, clientKey, isChinaRailway, normLabel,
  pickCountField, proformaTotals, summaryTotals, typicalRate, usedCountFields,
} from "../lib/progress";
import type { DocDefaults, ProformaDoc, SavedItem, SummaryDoc } from "../lib/progress";
import {
  FORMAT_LABELS, bareTrn, buildTableInvoice, completeParty, invoiceMonth, isTableFormat, labelledTrn,
  nextNoFor, phaseLabel, profileAfter, slabPhases, starterProfile, tableTotals,
} from "../lib/invoiceFormats";
import type { FormatId, Profile, ProfileSettings, TableFormat, TableInvoice } from "../lib/invoiceFormats";
import logoUrl from "../assets/invoice-logo.jpg";
import stampUrl from "../assets/invoice-stamp.jpg";
import stampPngUrl from "../assets/invoice-stamp.png";
import { applyLive, blankSoaRow, buildSoa, sameInvoice, soaLive, soaToSave } from "../lib/soa";
import type { SavedSoaRow, SoaDoc, SoaLive } from "../lib/soa";
import { EDIT, Field, MoneyField, Area, ClientNameField, LetterheadGap, RowDelete, missing } from "./invoiceFields";
import { ProformaSheet, SummarySheet } from "./ProgressSheets";
import { TableSheet } from "./TableSheet";
import { SoaSheet } from "./SoaSheet";

const TABLE = "sunstar_invoice_clients";
const ITEMS = "sunstar_progress_items";
const PROFILES = "sunstar_invoice_profiles";
/** "0" = plain paper (draw the company header / footer); anything else = letterhead. */
const LETTERHEAD_KEY = "sunstar-invoice-letterhead";
/** "0" = no statement of account behind the invoice; anything else = attach it. */
const SOA_KEY = "sunstar-invoice-soa";

/** "11/12/2026" ⇄ "2026-12-11" for the invoice-date picker ("" when it isn't a date). */
const dmyToIso = (s: string) => { const m = s.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""; };
const isoToDmy = (s: string) => s.split("-").reverse().join("/");

/** Save the client's invoice profile(s): format, "To" block, numbering and
 *  the settings learnt from this invoice — so next time it opens ready. */
async function saveProfiles(list: Profile[]) {
  if (!list.length) return;
  const rows = list.map((p) => ({
    client_key: p.client_key, client_label: p.client_label, format: p.format,
    bill_name: p.bill_name, bill_address: p.bill_address, bill_trn: p.bill_trn, project: p.project,
    last_invoice_no: p.last_invoice_no, retention: Math.min(100, Math.max(0, Number(p.retention) || 0)),
    invoice_group: p.invoice_group, settings: p.settings,
  }));
  const { error } = await supabase.from(PROFILES).upsert(rows, { onConflict: "client_key" });
  if (error) throw error;
}

async function toDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const fileName = (prefix: string, no: string, fallback: string, date: string) =>
  `${prefix}_${no.trim() || fallback.trim()}_${date}`.replace(/[^\w.-]+/g, "_").replace(/_+/g, "_").slice(0, 100);

/** Save/refresh the billing client after a download so the next document is
 *  pre-filled. Fields left undefined are not touched. */
async function rememberClient(f: {
  name: string; address?: string; trn?: string; project?: string;
  invoiceNo?: string; proformaNo?: string; docDefaults?: DocDefaults;
}, entryClient: string, clients: BillingClient[]) {
  const name = f.name.trim();
  if (!name) return;
  const key = name.toLowerCase();
  const label = entryClient.trim();
  const existing = clients.find((c) => c.name.trim().toLowerCase() === key);
  const fields = {
    name,
    ...(f.address !== undefined ? { address: f.address.trim() } : {}),
    ...(f.trn !== undefined ? { trn: f.trn.trim() } : {}),
    ...(f.invoiceNo?.trim() ? { last_invoice_no: f.invoiceNo.trim() } : {}),
    ...(f.proformaNo?.trim() ? { last_proforma_no: f.proformaNo.trim() } : {}),
    ...(f.project?.trim() ? { last_project: f.project.trim() } : {}),
    ...(f.docDefaults ? { doc_defaults: { ...(existing?.doc_defaults ?? {}), ...f.docDefaults } } : {}),
    updated_at: new Date().toISOString(),
  };
  const hasLabel = (c: BillingClient) => c.entry_clients.some((e) => e.trim().toLowerCase() === label.toLowerCase());

  if (existing) {
    const entry_clients = label && !hasLabel(existing) ? [...existing.entry_clients, label] : existing.entry_clients;
    const { error } = await supabase.from(TABLE).update({ ...fields, entry_clients }).eq("id", existing.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from(TABLE).insert({ ...fields, entry_clients: label ? [label] : [] });
    if (error) throw error;
  }
  // An entry label maps to one billing client: unlink it from any other.
  if (label) {
    for (const c of clients) {
      if (c.name.trim().toLowerCase() === key || !hasLabel(c)) continue;
      const entry_clients = c.entry_clients.filter((e) => e.trim().toLowerCase() !== label.toLowerCase());
      await supabase.from(TABLE).update({ entry_clients }).eq("id", c.id);
    }
  }
}

/** What the Finalized list was narrowed by — shown above the preview so the
 *  admin can confirm which entries the invoice is built from. */
export type InvoiceScope = {
  period: string; conditions: number; view?: string; search?: string;
  /** Printed PERIOD when a date range is selected (otherwise derived from the entries). */
  invoicePeriod?: string;
};

/** What is on screen: the client's table format, the standard invoice, or
 *  one of the two progress documents (proforma → summary tax invoice). */
type DocType = "standard" | "proforma" | "summary" | "table";
const PROGRESS_TABS: { key: DocType; label: string; hint: string }[] = [
  { key: "proforma", label: "Proforma", hint: "Progress per tower / level — submit for approval first" },
  { key: "summary", label: "Tax invoice (summary)", hint: "One-page tax invoice raised after the proforma is approved" },
];
const FORMAT_ORDER: FormatId[] = ["itemised", "slab", "lights", "hours", "proforma", "standard"];

export function InvoiceModal({ rows, history, periodStart, scope, onClose, flash }: {
  rows: WorkEntry[];
  /** Every finalized entry — the proforma's "Previous" quantities come from here. */
  history: WorkEntry[];
  /** First day of the selected period (YYYY-MM-DD); null = no cut-off. */
  periodStart: string | null;
  scope?: InvoiceScope;
  onClose: () => void;
  flash: (m: string, k?: ToastKind) => void;
}) {
  // Work-entry clients in this view, most entries first (same name however spaced/cased).
  const entryClients = useMemo(() => {
    const counts = new Map<string, { label: string; n: number }>();
    for (const r of rows) {
      const label = (r.client ?? "").toString().trim() || "No client";
      const k = clientKey(label);
      const c = counts.get(k);
      if (c) c.n++; else counts.set(k, { label, n: 1 });
    }
    return [...counts.values()].sort((a, b) => b.n - a.n).map((c) => c.label);
  }, [rows]);

  const [entryClient, setEntryClient] = useState(entryClients[0] ?? "");
  const [clients, setClients] = useState<BillingClient[]>([]);
  const [saved, setSaved] = useState<SavedItem[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [docType, setDocType] = useState<DocType>(isChinaRailway(entryClients[0] ?? "") ? "proforma" : "standard");
  const [format, setFormat] = useState<FormatId>("standard");
  const [settings, setSettings] = useState<ProfileSettings>({});
  const [phase, setPhase] = useState("");
  const [together, setTogether] = useState(true);
  const [letterhead, setLetterhead] = useState(() => {
    try { return localStorage.getItem(LETTERHEAD_KEY) !== "0"; } catch { return true; }
  });
  const [inv, setInv] = useState<InvoiceDoc | null>(null);
  const [proforma, setProforma] = useState<ProformaDoc | null>(null);
  const [summary, setSummary] = useState<SummaryDoc | null>(null);
  const [table, setTable] = useState<TableInvoice | null>(null);
  const [soaOn, setSoaOn] = useState(() => {
    try { return localStorage.getItem(SOA_KEY) !== "0"; } catch { return true; }
  });
  const [soa, setSoa] = useState<SoaDoc | null>(null);
  const [countKey, setCountKey] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      supabase.from(TABLE).select("*").order("name"),
      supabase.from(ITEMS).select("section,item,uom,contract_qty,rate").eq("client_label", clientKey(entryClient)),
      supabase.from(PROFILES).select("*"),
    ]).then(([c, it, pr]) => {
      if (c.error) flash("Couldn't load saved clients — you can still type them in", "error");
      if (it.error) flash("Couldn't load saved contract quantities — you can still type them in", "error");
      if (pr.error) flash("Couldn't load the saved invoice formats — pick the format by hand", "error");
      setClients((c.data as BillingClient[]) ?? []);
      setSaved((it.data as SavedItem[]) ?? []);
      setProfiles(((pr.data as Profile[]) ?? []).map((p) => ({ ...p, retention: Number(p.retention) || 0, settings: p.settings ?? {} })));
      setLoaded(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryClient]);

  const labelOf = (r: WorkEntry) => (r.client ?? "").toString().trim() || "No client";
  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.client_key, p])), [profiles]);
  /** The saved invoice profile of the chosen work-entry client, if any. */
  const profile = profileMap.get(clientKey(entryClient));
  // Client names that share one invoice (Meptron bills its sites together).
  const groupLabels = useMemo(() => {
    const g = profile?.invoice_group;
    if (!g) return [entryClient];
    const list = entryClients.filter((c) => profileMap.get(clientKey(c))?.invoice_group === g);
    return list.length ? list : [entryClient];
  }, [profile, entryClients, profileMap, entryClient]);
  const canGroup = groupLabels.length > 1;
  const grouped = canGroup && together;

  const clientRows = useMemo(() => {
    const keys = new Set((grouped ? groupLabels : [entryClient]).map(clientKey));
    return rows.filter((r) => keys.has(clientKey(labelOf(r))));
  }, [rows, entryClient, grouped, groupLabels]);
  const basis = [
    `${clientRows.length} entr${clientRows.length === 1 ? "y" : "ies"}`,
    grouped ? `${groupLabels.length} sites together` : entryClient,
    scope?.period || "All dates",
    scope?.view ? `view “${scope.view}”` : "",
    scope?.conditions ? `${scope.conditions} condition${scope.conditions === 1 ? "" : "s"}` : "",
    scope?.search ? `search “${scope.search}”` : "",
  ].filter(Boolean).join(" · ");

  const billing = matchBillingClient(entryClient, clients);
  const countOptions = useMemo(() => usedCountFields(clientRows), [clientRows]);
  /** The saved profile, or a starting one for a client that has none yet.
   *  Either way a missing address is filled from the same company's saved
   *  client (a new BILT site is billed to BILT MIDDLE EAST LLC). */
  const seed = useMemo(
    () => (profile ? completeParty(profile, profiles, clients) : starterProfile(entryClient, clientRows, profiles, clients)),
    [profile, entryClient, clientRows, profiles, clients],
  );
  /** "To" block and numbering: the client's profile first, else the saved billing client. */
  const party = {
    name: seed.bill_name || billing?.name || "",
    address: seed.bill_name ? seed.bill_address : (billing?.address ?? ""),
    trn: seed.bill_name ? bareTrn(seed.bill_trn) : (billing?.trn ?? ""),
    project: seed.project || billing?.last_project || "",
    lastInvoiceNo: seed.last_invoice_no || billing?.last_invoice_no || "",
  };

  /* Statement of account behind the invoice: its heading and the line for
   * this invoice follow whatever the invoice on screen says. */
  const phaseRows = useMemo(
    () => (phase ? clientRows.filter((r) => phaseLabel(r.cluster) === phase) : clientRows),
    [clientRows, phase],
  );
  const live = useMemo<SoaLive | null>(() => {
    const details = `${grouped ? groupLabels.join(" / ") : entryClient}${phase ? ` - ${phase}` : ""}`;
    if (docType === "table" && table) {
      const x = tableTotals(table);
      return soaLive({
        clientName: table.clientName, clientAddress: table.clientAddress, clientTrn: table.clientTrn, project: table.project,
        invoiceNo: table.invoiceNo, invoiceDate: table.invoiceDate, details, amount: x.subtotal, rRate: x.rRate, vRate: x.vRate, entries: phaseRows,
      });
    }
    if (docType === "standard" && inv) {
      const x = totals(inv);
      return soaLive({
        clientName: inv.clientName, clientAddress: inv.clientAddress, clientTrn: inv.clientTrn.trim() ? `TRN: ${inv.clientTrn.trim()}` : "",
        project: inv.project, invoiceNo: inv.invoiceNo, invoiceDate: inv.invoiceDate, details, amount: x.subtotal, rRate: 0, vRate: x.rate, entries: clientRows,
      });
    }
    if (docType === "summary" && summary) {
      const x = summaryTotals(summary);
      // The summary keeps "TRN: …" and the address in one box; the statement prints the address first.
      const toLines = summary.toLines.split("\n");
      const trn = toLines.find((l) => /^\s*(TRN|VAT)\b/i.test(l)) ?? "";
      return soaLive({
        clientName: summary.toName, clientAddress: toLines.filter((l) => l !== trn).join("\n"), clientTrn: trn.trim(), project: summary.project,
        invoiceNo: summary.invoiceNo, invoiceDate: summary.invoiceDate, details, amount: x.work, rRate: x.rRate, vRate: x.vRate, entries: clientRows,
      });
    }
    return null;     // a proforma is not billed yet: no statement behind it
  }, [docType, table, inv, summary, phaseRows, clientRows, grouped, groupLabels, entryClient, phase]);
  const soaView = useMemo(() => (soa && live ? applyLive(soa, live) : null), [soa, live]);
  /** The statement that will be printed with this download, if any. */
  const statement = soaOn ? soaView : null;

  const soaHead = (field: keyof SoaDoc, value: string) => {
    setSoa((d) => d && { ...d, [field]: value, touched: d.touched.includes(field) ? d.touched : [...d.touched, field] });
    setDirty(true);
  };
  const soaRow = (id: string, field: keyof SavedSoaRow, value: string) => {
    setSoa((d) => d && {
      ...d,
      rows: d.rows.map((r) => (r.id === id ? { ...r, [field]: value, touched: [...new Set([...(r.touched ?? []), field])] } : r)),
    });
    setDirty(true);
  };
  const soaRemove = (id: string) => {
    // Deleting this invoice's line also drops the copy remembered from an
    // earlier download of the same invoice, so it doesn't pop back.
    const cur = soaView?.rows.find((r) => r.current);
    setSoa((d) => d && { ...d, rows: d.rows.filter((r) => r.id !== id && !(cur && cur.id === id && sameInvoice(r, cur))) });
    setDirty(true);
  };
  const soaAdd = () => {
    setSoa((d) => d && { ...d, rows: [...d.rows, blankSoaRow(live?.row.rRate ?? "", live?.row.vRate ?? "5")] });
    setDirty(true);
  };

  function makeProforma(key: string, s: ProfileSettings = settings): ProformaDoc {
    const single = s.singleLine?.trim();
    let progressRows = buildProgressRows({
      rows: clientRows, history, client: entryClient, periodStart, countKey: key, saved,
      defaultRate: typicalRate(clientRows, key), singleLine: single,
    });
    // One-line jobs keep their unit, contract quantity and rate on the profile.
    if (single) {
      progressRows = progressRows.map((r) => ({
        ...r,
        uom: s.uom || r.uom,
        contractQty: s.contractQty != null ? String(s.contractQty) : r.contractQty,
        rate: s.rate != null ? String(s.rate) : r.rate,
      }));
    }
    const desc = clientRows.map((r) => (r.description ?? "").toString().trim()).find(Boolean) ?? "";
    const dd = billing?.doc_defaults ?? {};
    return buildProforma({
      rows: progressRows,
      billing: (party.name || billing) ? {
        name: party.name || entryClient, address: party.address, trn: party.trn, last_project: party.project,
        last_proforma_no: (profile ? s.lastProformaNo : undefined) ?? billing?.last_proforma_no ?? "",
        doc_defaults: {
          ...dd,
          ...(single ? { scope: "" } : s.scope ? { scope: s.scope } : {}),
          ...(profile ? { retention: String(profile.retention) } : {}),
        },
      } : undefined,
      entryClient, defaultScope: single ? "" : desc, nextNo: nextInvoiceNo,
    });
  }

  function makeTable(fmt: TableFormat, s: ProfileSettings, ph: string): { doc: TableInvoice; phase: string } {
    const base: Profile = { ...seed, format: fmt, settings: s };
    const phases = fmt === "slab" && s.split ? slabPhases(clientRows) : [];
    const p = phases.includes(ph) ? ph : (phases[0] ?? "");
    return { doc: buildTableInvoice({ format: fmt, rows: clientRows, profile: base, profiles: profileMap, phase: p || null }), phase: p };
  }

  // (Re)build every document whenever the chosen work-entry client changes.
  useEffect(() => {
    if (!loaded) return;
    const fmt = seed.format;
    const s = seed.settings;
    setFormat(fmt);
    setSettings(s);

    const built = buildInvoice(clientRows, entryClient, billing);
    if (seed.bill_name) {
      built.clientName = party.name;
      built.clientAddress = party.address;
      built.clientTrn = party.trn;
      built.project = party.project;
    }
    if (profile?.last_invoice_no) built.invoiceNo = nextNoFor(profile.last_invoice_no, s.monthInNo, invoiceMonth(clientRows));
    if (scope?.invoicePeriod) built.period = scope.invoicePeriod;
    setInv(built);

    const key = pickCountField(clientRows);
    setCountKey(key);
    setProforma(makeProforma(key, s));
    setSummary(null);

    if (isTableFormat(fmt)) {
      const t = makeTable(fmt, s, "");
      setTable(t.doc);
      setPhase(t.phase);
    } else {
      setTable(null);
      setPhase("");
    }
    setDocType(isTableFormat(fmt) ? "table" : fmt);
    setSoa(buildSoa(s.soa?.rows));
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, entryClient, grouped]);

  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (dirtyRef.current && !confirm("Close the invoice preview? Your edits will be lost.")) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function requestClose() {
    if (dirty && !confirm("Close the invoice preview? Your edits will be lost.")) return;
    onClose();
  }

  const set = <K extends keyof InvoiceDoc>(k: K, v: InvoiceDoc[K]) => {
    setInv((d) => (d ? { ...d, [k]: v } : d));
    setDirty(true);
  };
  const setLine = (id: string, field: keyof Omit<InvoiceLine, "id">, value: string) =>
    set("lines", inv!.lines.map((l) => (l.id === id ? editLine(l, field, value) : l)));
  const setP = <K extends keyof ProformaDoc>(k: K, v: ProformaDoc[K]) => {
    setProforma((d) => (d ? { ...d, [k]: v } : d));
    setDirty(true);
  };
  const setS = <K extends keyof SummaryDoc>(k: K, v: SummaryDoc[K]) => {
    setSummary((d) => (d ? { ...d, [k]: v } : d));
    setDirty(true);
  };
  const setT = <K extends keyof TableInvoice>(k: K, v: TableInvoice[K]) => {
    setTable((d) => (d ? { ...d, [k]: v } : d));
    setDirty(true);
  };

  /** The date printed on the invoice. It only changes that date: the rows
   *  stay those of the period selected in the Finalized list. */
  const invoiceDate = (docType === "table" ? table?.invoiceDate : docType === "standard" ? inv?.invoiceDate
    : docType === "proforma" ? proforma?.invoiceDate : summary?.invoiceDate) ?? "";
  function setInvoiceDate(dmy: string) {
    setTable((d) => d && { ...d, invoiceDate: dmy });
    setInv((d) => d && { ...d, invoiceDate: dmy });
    setProforma((d) => d && { ...d, invoiceDate: dmy });
    setSummary((d) => d && { ...d, invoiceDate: dmy });
    setDirty(true);
  }

  function switchType(next: DocType) {
    // The summary is built from the proforma the first time it's opened, so
    // it carries the same client, project, scope and sub total.
    if (next === "summary" && !summary && proforma) {
      const dd = billing?.doc_defaults ?? {};
      setSummary(buildSummary(proforma, {
        billing: (profile || billing) && {
          last_invoice_no: party.lastInvoiceNo,
          doc_defaults: { ...dd, ...(settings.subject ? { subject: settings.subject } : {}), ...(settings.reference ? { reference: settings.reference } : {}) },
        },
        nextNo: nextInvoiceNo,
      }));
    }
    setDocType(next);
  }

  /** Rebuild the table invoice (format, row options or phase changed). */
  function rebuildTable(fmt: TableFormat, s: ProfileSettings, ph: string, what: string): boolean {
    if (dirty && !confirm(`Changing the ${what} rebuilds the invoice and drops your edits. Continue?`)) return false;
    const t = makeTable(fmt, s, ph);
    setTable(t.doc);
    setPhase(t.phase);
    setDirty(false);
    return true;
  }

  function changeFormat(next: FormatId) {
    if (next === format) return;
    if (isTableFormat(next)) {
      if (!rebuildTable(next, settings, phase, "format")) return;
      setDocType("table");
    } else {
      setDocType(next);
    }
    setFormat(next);
  }

  function changeSettings(patch: Partial<ProfileSettings>) {
    if (!isTableFormat(format)) return;
    const s = { ...settings, ...patch };
    if (rebuildTable(format, s, phase, "layout")) setSettings(s);
  }

  function toggleSoa(on: boolean) {
    setSoaOn(on);
    try { localStorage.setItem(SOA_KEY, on ? "1" : "0"); } catch { /* private mode */ }
  }

  function toggleLetterhead(on: boolean) {
    setLetterhead(on);
    try { localStorage.setItem(LETTERHEAD_KEY, on ? "1" : "0"); } catch { /* private mode */ }
  }

  function changeCountField(key: string) {
    if (dirty && !confirm("Changing the quantity source rebuilds the proforma rows and drops your edits there. Continue?")) return;
    setCountKey(key);
    setProforma(makeProforma(key));
  }

  function pickClient(c: BillingClient) {
    if (docType === "proforma") {
      setProforma((d) => d && {
        ...d, clientName: c.name, clientAddress: c.address, clientTrn: c.trn,
        invoiceNo: d.invoiceNo.trim() ? d.invoiceNo : nextInvoiceNo(c.last_proforma_no ?? ""),
        project: d.project.trim() ? d.project : c.last_project,
      });
      setDirty(true);
      return;
    }
    setInv((d) => d && {
      ...d,
      clientName: c.name,
      clientAddress: c.address,
      clientTrn: c.trn,
      invoiceNo: d.invoiceNo.trim() ? d.invoiceNo : nextInvoiceNo(c.last_invoice_no),
      project: d.project.trim() ? d.project : c.last_project,
    });
    setDirty(true);
  }

  async function download() {
    const name = docType === "table" ? table?.clientName : docType === "standard" ? inv?.clientName
      : docType === "proforma" ? proforma?.clientName : summary?.toName;
    if (!name?.trim()) return flash("Add the client name before downloading", "error");
    setBusy(true);
    try {
      const [logo, stamp, stampPng] = await Promise.all([toDataUrl(logoUrl), toDataUrl(stampUrl), toDataUrl(stampPngUrl)]);
      const print = { letterhead };
      const images = { logo, stamp, stampPng };
      let pdf: import("jspdf").jsPDF | null = null, file = "";
      if (docType === "table" && table) {
        const { renderTablePdf } = await import("../lib/tablePdf");
        pdf = renderTablePdf(table, images, print);
        file = fileName("Invoice", table.invoiceNo, table.clientName, table.invoiceDate);
      } else if (docType === "standard" && inv) {
        const { renderInvoicePdf } = await import("../lib/invoicePdf");
        pdf = renderInvoicePdf(inv, { logo, stamp }, print);
        file = fileName("Invoice", inv.invoiceNo, inv.clientName, inv.invoiceDate);
      } else if (docType === "proforma" && proforma) {
        const { renderProformaPdf } = await import("../lib/progressPdf");
        pdf = renderProformaPdf(proforma, { logo, stamp }, print);
        file = fileName("Proforma", proforma.invoiceNo, proforma.clientName, proforma.invoiceDate);
      } else if (docType === "summary" && summary) {
        const { renderSummaryPdf } = await import("../lib/progressPdf");
        pdf = renderSummaryPdf(summary, { logo, stamp }, print);
        file = fileName("TaxInvoice", summary.invoiceNo, summary.toName, summary.invoiceDate);
      }
      if (pdf) {
        // The statement of account goes behind the invoice, as its last page.
        if (statement) {
          const { appendSoaPage } = await import("../lib/soaPdf");
          appendSoaPage(pdf, statement, images);
        }
        pdf.save(`${file}.pdf`);
      }
    } catch (e: any) {
      setBusy(false);
      return flash(`Couldn't create the PDF: ${e?.message ?? e}`, "error");
    }
    try {
      // The profile this client's next invoice opens with.
      const base: Profile = { ...seed, format, settings };
      let next: Profile[] = [];
      if (docType === "table" && table) {
        const mine = profileAfter(base, table, phase || null);
        // Sites invoiced together share the number, "To" block and project.
        const others = grouped
          ? groupLabels.map((l) => profileMap.get(clientKey(l))).filter((p): p is Profile => !!p && p.client_key !== mine.client_key)
            .map((p) => ({
              ...p, format: mine.format, bill_name: mine.bill_name, bill_address: mine.bill_address, bill_trn: mine.bill_trn,
              project: mine.project, last_invoice_no: mine.last_invoice_no,
              settings: { ...p.settings, po: mine.settings.po, ourTrn: mine.settings.ourTrn },
            }))
          : [];
        next = [mine, ...others];
      } else if (docType === "standard" && inv) {
        next = [{
          ...base, bill_name: inv.clientName.trim(), bill_address: inv.clientAddress.trim(),
          bill_trn: labelledTrn(inv.clientTrn, base.bill_trn), project: inv.project.trim() || base.project,
          last_invoice_no: inv.invoiceNo.trim() || base.last_invoice_no,
        }];
      } else if (docType === "proforma" && proforma) {
        const one = settings.singleLine?.trim() ? proforma.rows[0] : undefined;
        next = [{
          ...base, bill_name: proforma.clientName.trim(), bill_address: proforma.clientAddress.trim(),
          bill_trn: labelledTrn(proforma.clientTrn, base.bill_trn), project: proforma.project.trim() || base.project,
          retention: parseNum(proforma.retentionRate) ?? base.retention,
          settings: {
            ...settings,
            lastProformaNo: proforma.invoiceNo.trim() || settings.lastProformaNo,
            ...(one
              ? { singleLine: one.item.trim() || settings.singleLine, uom: one.uom.trim() || settings.uom,
                  contractQty: parseNum(one.contractQty) ?? settings.contractQty, rate: parseNum(one.rate) ?? settings.rate }
              : { scope: proforma.scope.trim() || settings.scope }),
          },
        }];
      } else if (docType === "summary" && summary) {
        next = [{
          ...base, last_invoice_no: summary.invoiceNo.trim() || base.last_invoice_no,
          settings: { ...settings, subject: summary.subject.trim() || settings.subject, reference: summary.reference.trim() || settings.reference },
        }];
      }
      // The statement's lines (this invoice, earlier ones, payments typed) carry forward.
      if (statement) {
        const rows = soaToSave(statement);
        next = next.map((p) => ({ ...p, settings: { ...p.settings, soa: { rows } } }));
      }
      await saveProfiles(next);
      if (next.length) {
        const byKey = new Map(next.map((p) => [p.client_key, p]));
        setProfiles((list) => [...list.filter((p) => !byKey.has(p.client_key)), ...next]);
        setSettings(next[0].settings);
      }

      if (docType === "standard" && inv) {
        await rememberClient({
          name: inv.clientName, address: inv.clientAddress, trn: inv.clientTrn,
          invoiceNo: inv.invoiceNo, project: inv.project,
        }, entryClient, clients);
      } else if (docType === "proforma" && proforma) {
        await rememberClient({
          name: proforma.clientName, address: proforma.clientAddress, trn: proforma.clientTrn,
          proformaNo: proforma.invoiceNo, project: proforma.project,
          docDefaults: { scope: proforma.scope, retention: proforma.retentionRate },
        }, entryClient, clients);
        const items = proforma.rows
          .filter((r) => normLabel(r.section) && normLabel(r.item))
          .map((r) => ({
            client_label: clientKey(entryClient), section: normLabel(r.section), item: normLabel(r.item),
            uom: r.uom.trim(), contract_qty: parseNum(r.contractQty), rate: parseNum(r.rate),
          }));
        if (items.length) {
          const { error } = await supabase.from(ITEMS).upsert(items, { onConflict: "client_label,section,item" });
          if (error) throw error;
        }
      } else if (docType === "summary" && summary) {
        await rememberClient({
          name: summary.toName, invoiceNo: summary.invoiceNo,
          docDefaults: { subject: summary.subject, reference: summary.reference, retention: summary.retentionRate },
        }, entryClient, clients);
      }
      flash(docType === "proforma" ? "Proforma downloaded" : "Invoice downloaded", "success");
    } catch {
      flash("Downloaded, but the details for next time couldn't be saved", "error");
    }
    setBusy(false);
    setDirty(false);
  }

  const t = inv ? totals(inv) : null;
  const cell = "border border-black px-2 py-1.5 align-middle";
  const countLabel = (key: string) => COUNT_FIELDS.find((f) => f.key === key)?.label ?? "—";
  const phases = format === "slab" && settings.split ? slabPhases(clientRows) : [];
  // What the listed entries add up to, next to what the invoice bills.
  const entriesTotal = useMemo(
    () => Math.round(phaseRows.reduce((sum, r) => sum + (Number(r.total_price ?? 0) || 0), 0) * 100) / 100,
    [phaseRows],
  );
  const tableSub = docType === "table" && table ? tableTotals(table).subtotal : null;
  const pick = "border border-slate-300 rounded-lg px-2 py-1 text-sm bg-white";

  return (
    <div className="fixed inset-0 z-40 bg-black/50 flex items-stretch justify-center p-3 md:p-6" onClick={requestClose}>
      <div className={`w-full ${statement ? "max-w-[1230px]" : "max-w-[920px]"} bg-slate-100 rounded-2xl shadow-2xl flex flex-col min-h-0`} onClick={(e) => e.stopPropagation()}>
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-slate-200 bg-white rounded-t-2xl">
          <div className="min-w-0">
            <div className="font-bold text-brand-ink">Invoice preview</div>
            <div className="text-xs text-slate-500">Click any text or number to edit. Empty optional rows are left off the PDF.</div>
            <div className="text-xs font-semibold text-brand-blueDark mt-0.5" title="The entries in your current Finalized list for this client">
              Based on: {basis}
            </div>
          </div>
          {entryClients.length > 1 && !grouped && (
            <label className="flex items-center gap-2 text-xs text-slate-600">
              For
              <select value={entryClient}
                onChange={(e) => {
                  if (dirty && !confirm("Switching client rebuilds the invoice and drops your edits. Continue?")) return;
                  setLoaded(false);
                  setEntryClient(e.target.value);
                }}
                className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm max-w-[260px]">
                {entryClients.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          )}
          {canGroup && (
            <label className="flex items-center gap-1.5 text-xs text-slate-700 font-semibold" title="These client names are billed on one invoice, one line per site">
              <input type="checkbox" checked={together}
                onChange={(e) => {
                  if (dirty && !confirm("This rebuilds the invoice and drops your edits. Continue?")) return;
                  setTogether(e.target.checked);
                }} />
              All {groupLabels.length} sites on one invoice
            </label>
          )}
          <div className="ml-auto flex gap-2">
            <button onClick={requestClose} className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm">Cancel</button>
            <button onClick={download} disabled={!inv || busy}
              className="px-4 py-2 rounded-lg bg-brand-ink text-white text-sm font-bold disabled:opacity-50">
              {busy ? "Preparing…" : "Download PDF"}
            </button>
          </div>
          {/* Format for this client + its options */}
          <div className="w-full flex flex-wrap items-center gap-x-3 gap-y-2">
            <label className="flex items-center gap-2 text-xs text-slate-600"
              title="Each client's format is remembered — it opens on the one used last time">
              Format
              <select value={format} onChange={(e) => changeFormat(e.target.value as FormatId)} aria-label="Invoice format"
                className={`${pick} font-semibold text-brand-ink max-w-[250px]`}>
                {FORMAT_ORDER.map((f) => <option key={f} value={f}>{FORMAT_LABELS[f]}</option>)}
              </select>
            </label>
            {loaded && (
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${profile ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                {profile ? "Saved format for this client" : "New client — format guessed, saved when you download"}
              </span>
            )}
            {format === "proforma" && (
              <div className="inline-flex rounded-full border border-slate-200 bg-slate-50 p-0.5" role="tablist" aria-label="Document type">
                {PROGRESS_TABS.map((d) => (
                  <button key={d.key} type="button" role="tab" aria-selected={docType === d.key} title={d.hint}
                    onClick={() => switchType(d.key)}
                    className={`text-xs font-semibold px-3 py-1.5 rounded-full transition ${
                      docType === d.key ? "bg-brand-ink text-white shadow-sm" : "text-slate-600 hover:text-brand-ink"}`}>
                    {d.label}
                  </button>
                ))}
              </div>
            )}
            {docType === "table" && format === "itemised" && (
              <>
                <label className="flex items-center gap-1.5 text-xs text-slate-600">One row per
                  <select value={settings.rowBy ?? "villa"} onChange={(e) => changeSettings({ rowBy: e.target.value as "plot" | "villa" })} className={pick}>
                    <option value="plot">plot (villas listed)</option>
                    <option value="villa">villa</option>
                  </select>
                </label>
                <label className="flex items-center gap-1.5 text-xs text-slate-600">Qty
                  <select value={settings.qtyFrom ?? "count"} onChange={(e) => changeSettings({ qtyFrom: e.target.value as "villas" | "count" })} className={pick}>
                    <option value="villas">number of villas</option>
                    <option value="count">points counted</option>
                  </select>
                </label>
                <label className="flex items-center gap-1.5 text-xs text-slate-600">
                  <input type="checkbox" checked={!!settings.floorCol} onChange={(e) => changeSettings({ floorCol: e.target.checked })} />
                  Floor column
                </label>
              </>
            )}
            {docType === "table" && format === "slab" && (
              <>
                <label className="flex items-center gap-1.5 text-xs text-slate-600">Columns
                  <select value={settings.cols ?? "size_phase"} onChange={(e) => changeSettings({ cols: e.target.value as "size_phase" | "zone" })} className={pick}>
                    <option value="size_phase">Size + Phase</option>
                    <option value="zone">Zone</option>
                  </select>
                </label>
                <label className="flex items-center gap-1.5 text-xs text-slate-600">
                  <input type="checkbox" checked={!!settings.split} onChange={(e) => changeSettings({ split: e.target.checked })} />
                  One invoice per phase
                </label>
                {phases.length > 0 && (
                  <label className="flex items-center gap-1.5 text-xs text-slate-700 font-semibold">Phase
                    <select value={phase} onChange={(e) => rebuildTable("slab", settings, e.target.value, "phase")} className={pick}>
                      {phases.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                )}
              </>
            )}
            {docType === "proforma" && (
              <label className="flex items-center gap-2 text-xs text-slate-600">
                Quantity from
                <select value={countKey} onChange={(e) => changeCountField(e.target.value)}
                  className="border border-slate-300 rounded-lg px-2 py-1 text-sm">
                  {!countOptions.some((f) => f.key === countKey) && <option value={countKey}>{countLabel(countKey)}</option>}
                  {countOptions.map((f) => <option key={f.key as string} value={f.key as string}>{f.label}</option>)}
                </select>
              </label>
            )}
            {docType === "proforma" && (
              <span className="text-[11px] text-slate-500">
                Previous = earlier entries {periodStart ? `before ${periodStart.split("-").reverse().join("/")}` : "(none — no period start)"} · amber boxes need the contract qty (remembered)
              </span>
            )}
            {docType === "summary" && proforma && (
              <span className="text-[11px] text-slate-500">
                Raise after the proforma is approved — type the approved amount in “Total Amount of Work Done”.
              </span>
            )}
            <label className="flex items-center gap-1.5 text-xs text-slate-700 font-semibold ml-auto"
              title="The date printed on the invoice. Changing it does not change the rows: they are always the entries of the period selected in the Finalized list.">
              Invoice date
              <input type="date" aria-label="Invoice date" value={dmyToIso(invoiceDate)}
                onChange={(e) => e.target.value && setInvoiceDate(isoToDmy(e.target.value))}
                className={`${pick} !py-0.5 font-normal`} />
            </label>
            {docType !== "proforma" && (
              <label className="flex items-center gap-1.5 text-xs text-slate-700 font-semibold"
                title="Adds the statement of account as the page after the invoice. It is shown under the invoice below, and everything on it can be changed.">
                <input type="checkbox" checked={soaOn} onChange={(e) => toggleSoa(e.target.checked)} />
                Statement of account page
              </label>
            )}
            <label className="flex items-center gap-1.5 text-xs text-slate-700 font-semibold"
              title="On: nothing is printed in the header and footer areas, so the PDF fits your pre-printed letterhead. Off: the PDF draws the Sunstar header itself, for plain paper.">
              <input type="checkbox" checked={letterhead} onChange={(e) => toggleLetterhead(e.target.checked)} />
              Letterhead paper <span className="font-normal text-slate-500">(no header / footer)</span>
            </label>
            {tableSub != null && Math.abs(tableSub - entriesTotal) >= 0.01 && (
              <span className="w-full text-[11px] text-amber-700"
                title="The invoice no longer adds up to the prices on the listed entries — from your edits, rows removed, or light quantities × rate differing from the entry prices.">
                Entries in the list total AED {fmtMoney(entriesTotal)} · this invoice's sub total is AED {fmtMoney(tableSub)}
              </span>
            )}
          </div>
        </div>

        {/* A4 sheet */}
        <div className="flex-1 overflow-auto p-4 md:p-6">
          {!inv || !t ? (
            <div className="text-center text-slate-500 py-20">Preparing invoice…</div>
          ) : docType === "table" && table ? (
            <TableSheet doc={table} set={setT} letterhead={letterhead} logoUrl={logoUrl} stampUrl={stampPngUrl} />
          ) : docType === "proforma" && proforma ? (
            <ProformaSheet doc={proforma} set={setP} clients={clients} onPickClient={pickClient} logoUrl={logoUrl} stampUrl={stampUrl} letterhead={letterhead} />
          ) : docType === "summary" && summary ? (
            <SummarySheet doc={summary} set={setS} logoUrl={logoUrl} stampUrl={stampUrl} letterhead={letterhead}
              proformaSubtotal={proforma ? proformaTotals(proforma).subtotal : null} />
          ) : (
            <div className="mx-auto bg-white shadow-lg w-[794px] max-w-full p-[34px] text-black text-[12px]" style={{ fontFamily: "Helvetica, Arial, sans-serif" }}>
              {/* Header (left off on letterhead paper) */}
              {letterhead ? <LetterheadGap where="header" /> : (
                <div className="border border-black flex items-center gap-4 px-3 py-3">
                  <img src={logoUrl} alt="" className="w-[166px] shrink-0" />
                  <div className="flex-1 text-center text-[#7030A0] italic">
                    <Field value={inv.companyName} onChange={(v) => set("companyName", v)} className="text-center text-[21px] font-bold" />
                    <Field value={inv.companyAddress} onChange={(v) => set("companyAddress", v)} className="text-center text-[13px]" />
                    <Field value={inv.companyContact} onChange={(v) => set("companyContact", v)} className="text-center text-[11px]" />
                  </div>
                </div>
              )}

              {/* TO | TITLE | FROM */}
              <div className={`grid grid-cols-[64fr_54fr_64fr] border-x border-b border-black bg-[#E4DFEC] font-bold ${letterhead ? "border-t" : ""}`}>
                <div className="p-2 border-r border-black space-y-0.5">
                  <div>TO:</div>
                  <ClientNameField value={inv.clientName} onChange={(v) => set("clientName", v)} clients={clients} onPick={pickClient} />
                  <Area value={inv.clientAddress} onChange={(v) => set("clientAddress", v)}
                    placeholder="Client address — type it once, it is remembered" className={missing(inv.clientAddress)} />
                  <div className="flex items-baseline gap-1"><span>TRN:</span>
                    <Field value={inv.clientTrn} onChange={(v) => set("clientTrn", v)} placeholder="Client TRN" /></div>
                </div>
                <div className="p-2 border-r border-black flex items-center">
                  <Area value={inv.title} onChange={(v) => set("title", v)} className="text-center text-[16px]" />
                </div>
                <div className="p-2 space-y-0.5">
                  <Field value={inv.fromName} onChange={(v) => set("fromName", v)} />
                  <div className="flex items-baseline gap-1"><span className="shrink-0">INVOICE NO:</span>
                    <Field value={inv.invoiceNo} onChange={(v) => set("invoiceNo", v)} placeholder="e.g. INV/…/01" /></div>
                  <div className="flex items-baseline gap-1"><span className="shrink-0">INVOICE DATE:</span>
                    <Field value={inv.invoiceDate} onChange={(v) => set("invoiceDate", v)} /></div>
                  <div className="flex items-baseline gap-1"><span className="shrink-0">PERIOD:</span>
                    <Field value={inv.period} onChange={(v) => set("period", v)} placeholder="optional" /></div>
                  <div className="flex items-baseline gap-1"><span>TRN:</span>
                    <Field value={inv.ourTrn} onChange={(v) => set("ourTrn", v)} /></div>
                </div>
              </div>

              {/* Optional reference rows */}
              <div className="grid grid-cols-[28fr_154fr] border-x border-b border-black bg-[#F2F2F2] items-center">
                <div className="px-2 py-1.5 border-r border-black text-[10px] font-bold">PROJECT NAME</div>
                <div className="px-2 py-1"><Field value={inv.project} onChange={(v) => set("project", v)}
                  placeholder="Project name (optional)" className="text-center text-[16px] font-bold" /></div>
              </div>
              <div className="flex items-baseline justify-between gap-6 border-x border-b border-black px-2 py-1 font-bold">
                <div className="flex items-baseline gap-1 flex-1"><span className="shrink-0">JOB NO:</span>
                  <Field value={inv.jobNo} onChange={(v) => set("jobNo", v)} placeholder="optional" /></div>
                <div className="flex items-baseline gap-1 flex-1"><span className="shrink-0 ml-auto">LPO REF:</span>
                  <Field value={inv.lpoRef} onChange={(v) => set("lpoRef", v)} placeholder="optional" className="text-right" /></div>
              </div>

              {/* Lines */}
              <table className="w-full border-collapse">
                <thead className="bg-[#D9D9D9] font-bold text-center">
                  <tr>
                    <th className={`${cell} w-[46px]`}>S.NO</th>
                    <th className={cell}>DESCRIPTION</th>
                    <th className={`${cell} w-[118px]`}>QTY</th>
                    <th className={`${cell} w-[56px]`}>UNIT</th>
                    <th className={`${cell} w-[92px]`}>RATE (AED)</th>
                    <th className={`${cell} w-[108px]`}>AMOUNT (AED)</th>
                  </tr>
                </thead>
                <tbody>
                  {inv.lines.map((l, i) => (
                    <tr key={l.id} className="group">
                      <td className={`${cell} text-center`}>{i + 1}</td>
                      <td className={cell}><Area value={l.desc} onChange={(v) => setLine(l.id, "desc", v)} placeholder="Description" /></td>
                      <td className={cell}><Area value={l.qty} onChange={(v) => setLine(l.id, "qty", v)} className="text-right" /></td>
                      <td className={cell}><Field value={l.unit} onChange={(v) => setLine(l.id, "unit", v)} className="text-center" /></td>
                      <td className={cell}><MoneyField value={l.rate} onChange={(v) => setLine(l.id, "rate", v)} className="text-right" /></td>
                      <td className={`${cell} relative`}>
                        <MoneyField value={l.amount} onChange={(v) => setLine(l.id, "amount", v)} className="text-right" />
                        <RowDelete title="Delete this line" onClick={() => set("lines", inv.lines.filter((x) => x.id !== l.id))} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-[#F2F2F2] font-bold text-right">
                  <tr><td colSpan={5} className={cell}>SUB TOTAL</td><td className={cell}>{fmtMoney(t.subtotal)}</td></tr>
                  <tr>
                    <td colSpan={5} className={cell}>
                      <span className="inline-flex items-baseline justify-end gap-1">VAT (
                        <input value={inv.vatRate} onChange={(e) => set("vatRate", e.target.value)} inputMode="decimal"
                          className={`${EDIT} !w-10 text-center !mx-0`} />%)</span>
                    </td>
                    <td className={cell}>{fmtMoney(t.vat)}</td>
                  </tr>
                  <tr className="text-[14px]"><td colSpan={5} className={cell}>GRAND TOTAL</td><td className={cell}>{fmtMoney(t.grand)}</td></tr>
                </tfoot>
              </table>
              <button type="button" onClick={() => set("lines", [...inv.lines, blankLine()])}
                className="mt-1 mb-2 w-full border border-dashed border-sky-400 text-sky-700 rounded-md py-1 text-xs font-semibold hover:bg-sky-50">
                + Add line
              </button>

              {/* Account details + stamp, regards */}
              <div className="border border-black bg-[#D9D9D9] px-2 py-1 font-bold">ACCOUNT DETAILS</div>
              <div className="border-x border-b border-black grid grid-cols-2 items-center min-h-[136px]">
                <div className="p-2 font-bold"><Area value={inv.bankLines} onChange={(v) => set("bankLines", v)} className="leading-[1.65]" /></div>
                <div className="p-2"><img src={stampUrl} alt="Company stamp" className="w-[196px]" /></div>
              </div>
              <div className="border-x border-b border-black p-2 font-bold">
                <Area value={inv.regardsLines} onChange={(v) => set("regardsLines", v)} className="leading-[1.65]" />
              </div>
              {letterhead && <LetterheadGap where="footer" />}
            </div>
          )}
          {inv && t && statement && (
            <SoaSheet doc={statement} onHead={soaHead} onRow={soaRow} onRemove={soaRemove} onAdd={soaAdd}
              logoUrl={logoUrl} stampUrl={stampPngUrl} />
          )}
        </div>
      </div>
    </div>
  );
}
