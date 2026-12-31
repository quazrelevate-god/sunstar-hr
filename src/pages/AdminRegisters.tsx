import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { todayDubai } from "../lib/data";
import type { ToastKind } from "../components/Toast";
import {
  T, MONTHS, PAYMENT_MODES, PETTY_CATEGORIES, daysUntil, dmy, lastDay, money, num, parseNum, perLitre,
  pettyRegister, toolSheet, vehicleRegister,
} from "../lib/registers";
import type { FuelPrice, InventoryItem, PettyRow, ToolRequest, Vehicle, VehicleLog } from "../lib/registers";

/*
 * Registers — the office's own sheets, kept in the app (branch `registers`):
 *   Inventory   the tools & equipment list (wear & tear slider, lock to edit)
 *               + the Monthly Tools Inventory & Employee Acknowledgement Register
 *   Transport   the vehicle list (renewal warnings) + the Monthly Vehicle
 *               Transportation & Maintenance Register, typed by the admin,
 *               with the month's petrol and diesel price per litre
 *   Petty cash  admin-only cash in / cash out list. NOT connected to Finance.
 * Each section downloads in the owners' own sheet layout (Excel or PDF).
 * Tool and vehicle requests are approved and handed over in the Queue tab.
 */

type Flash = (m: string, k?: ToastKind) => void;
type Section = "inventory" | "transport" | "petty";

const box = "w-full rounded px-1.5 py-1 border border-transparent bg-transparent outline-none hover:border-dashed hover:border-sky-400 focus:border-sky-500 focus:bg-sky-50 disabled:hover:border-transparent disabled:text-slate-700";
const td = "border border-slate-200 px-0.5 py-0.5 align-middle";
const th = "border border-slate-300 px-2 py-1.5 text-xs font-semibold text-left bg-slate-50";

/** A text / number / date box that saves when you leave it. */
function EditCell({ value, onSave, type = "text", disabled, align, placeholder, label, className = "" }: {
  value: string | number | null; onSave: (v: string) => void; type?: "text" | "number" | "date";
  disabled?: boolean; align?: "right"; placeholder?: string; label?: string; className?: string;
}) {
  const shown = value == null ? "" : String(value);
  const [v, setV] = useState(shown);
  useEffect(() => setV(shown), [shown]);
  return (
    <input value={v} disabled={disabled} type={type === "date" ? "date" : "text"} inputMode={type === "number" ? "decimal" : undefined}
      aria-label={label} placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (v !== shown) onSave(v); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setV(shown); (e.target as HTMLInputElement).blur(); } }}
      className={`${box} ${align === "right" ? "text-right tabular-nums" : ""} ${className}`} />
  );
}

function DownloadButtons({ busy, onClick, disabled }: { busy: string; onClick: (k: "xlsx" | "pdf") => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => onClick("xlsx")} disabled={!!busy || disabled}
        className="border border-green-600 text-green-700 hover:bg-green-600 hover:text-white font-semibold px-3 py-1.5 rounded-lg text-sm transition disabled:opacity-50">
        {busy === "xlsx" ? "Preparing…" : "Excel"}
      </button>
      <button type="button" onClick={() => onClick("pdf")} disabled={!!busy || disabled}
        className="border border-brand-blue text-brand-blueDark hover:bg-brand-blue hover:text-white font-semibold px-3 py-1.5 rounded-lg text-sm transition disabled:opacity-50">
        {busy === "pdf" ? "Preparing…" : "PDF"}
      </button>
    </div>
  );
}

function MonthPicker({ ym, onChange }: { ym: string; onChange: (ym: string) => void }) {
  const [y, m] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
  const thisYear = Number(todayDubai().slice(0, 4));
  const set = (yy: number, mm: number) => onChange(`${yy}-${String(mm).padStart(2, "0")}`);
  return (
    <div className="flex items-center gap-1.5">
      <select aria-label="Month" value={m} onChange={(e) => set(y, Number(e.target.value))}
        className="border border-brand-blue rounded-lg px-2 py-1 text-sm bg-white text-brand-blueDark font-semibold">
        {MONTHS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
      </select>
      <select aria-label="Year" value={y} onChange={(e) => set(Number(e.target.value), m)}
        className="border border-brand-blue rounded-lg px-2 py-1 text-sm bg-white text-brand-blueDark font-semibold">
        {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((yy) => <option key={yy} value={yy}>{yy}</option>)}
      </select>
    </div>
  );
}

async function run(flash: Flash, p: PromiseLike<{ error: { message: string } | null }>, ok?: string) {
  const { error } = await p;
  if (error) { flash(`Couldn't save: ${error.message}`, "error"); return false; }
  if (ok) flash(ok, "success");
  return true;
}

export default function AdminRegisters({ flash }: { flash: Flash }) {
  const [section, setSection] = useState<Section>("inventory");
  const chip = (on: boolean) => `px-4 py-2 rounded-lg text-sm font-semibold transition ${on ? "bg-brand-blue text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`;
  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl shadow-sm px-4 py-3 flex flex-wrap items-center gap-3">
        <div className="mr-2">
          <div className="font-bold text-brand-ink text-lg leading-tight">Registers</div>
          <div className="text-xs text-slate-500">Tools, vehicles and petty cash. Requests are approved in the Queue tab.</div>
        </div>
        <div className="inline-flex gap-1 rounded-xl bg-slate-50 border border-slate-200 p-1" role="tablist">
          <button role="tab" aria-selected={section === "inventory"} className={chip(section === "inventory")} onClick={() => setSection("inventory")}>Inventory</button>
          <button role="tab" aria-selected={section === "transport"} className={chip(section === "transport")} onClick={() => setSection("transport")}>Transport</button>
          <button role="tab" aria-selected={section === "petty"} className={chip(section === "petty")} onClick={() => setSection("petty")}>Petty Cash</button>
        </div>
      </div>
      {section === "inventory" && <InventorySection flash={flash} />}
      {section === "transport" && <TransportSection flash={flash} />}
      {section === "petty" && <PettySection flash={flash} />}
    </div>
  );
}

/* ================================================================ INVENTORY */

function InventorySection({ flash }: { flash: Flash }) {
  const today = todayDubai();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [reqs, setReqs] = useState<ToolRequest[]>([]);
  const [codes, setCodes] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [ym, setYm] = useState(today.slice(0, 7));
  const [busy, setBusy] = useState("");

  async function load() {
    const [i, r, e] = await Promise.all([
      supabase.from(T.inventory).select("*").order("sort").order("name"),
      supabase.from(T.toolReq).select("*").order("created_at"),
      supabase.from("sunstar_employees").select("id,employee_code"),
    ]);
    const err = i.error ?? r.error;
    if (err) flash(`Couldn't load the inventory: ${err.message}`, "error");
    setItems((i.data as InventoryItem[]) ?? []);
    setReqs((r.data as ToolRequest[]) ?? []);
    setCodes(new Map(((e.data as { id: string; employee_code: string }[]) ?? []).map((x) => [x.id, x.employee_code])));
    setLoading(false);
  }
  useEffect(() => {
    load();
    const ch = supabase.channel("inventory-live")
      .on("postgres_changes", { event: "*", schema: "public", table: T.toolReq }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const out = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of reqs) if (r.status === "delivered") m.set(r.item_id, (m.get(r.item_id) ?? 0) + r.qty);
    return m;
  }, [reqs]);

  async function patch(id: string, p: Partial<InventoryItem>) {
    const before = items;
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
    if (!(await run(flash, supabase.from(T.inventory).update(p).eq("id", id)))) setItems(before);
  }
  async function add() {
    const { data, error } = await supabase.from(T.inventory)
      .insert({ name: "New item", sort: Math.max(0, ...items.map((x) => x.sort)) + 1 }).select().single();
    if (error) return flash(`Couldn't add: ${error.message}`, "error");
    setItems((xs) => [...xs, data as InventoryItem]);
  }
  async function remove(it: InventoryItem) {
    if (reqs.some((r) => r.item_id === it.id)) return flash("This item has requests on record — set its quantity to 0 instead", "error");
    if (!confirm(`Delete "${it.name}" from the inventory? This can't be undone.`)) return;
    if (await run(flash, supabase.from(T.inventory).delete().eq("id", it.id), "Deleted")) setItems((xs) => xs.filter((x) => x.id !== it.id));
  }
  async function download(kind: "xlsx" | "pdf") {
    setBusy(kind);
    try {
      const x = await import("../lib/registersExport");
      const lines = toolSheet(items, reqs, codes, `${ym}-01`, lastDay(ym));
      x.downloadTools(lines, items, out, `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`, ym, kind);
    } catch (e: any) { flash(`Couldn't create the file: ${e?.message ?? e}`, "error"); }
    finally { setBusy(""); }
  }

  const textCol = (it: InventoryItem, k: keyof InventoryItem, label: string, cls = "") => (
    <td className={td}>
      <EditCell value={it[k] as string} disabled={it.locked} label={`${it.name} — ${label}`} className={cls}
        onSave={(v) => { const t = v.trim(); if (k === "name" && !t) return flash("The equipment needs a name", "error"); patch(it.id, { [k]: t }); }} />
    </td>
  );

  return (
    <div className="bg-white rounded-2xl shadow-sm p-3 md:p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <div className="font-bold text-brand-ink">Tools & equipment</div>
          <div className="text-xs text-slate-500">Workers see what is available and request it on their phone. Lock a row to stop changes.</div>
        </div>
        <button type="button" onClick={add} className="bg-brand-ink text-white font-bold px-3 py-1.5 rounded-lg text-sm">+ Add item</button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">Monthly register</span>
          <MonthPicker ym={ym} onChange={setYm} />
          <DownloadButtons busy={busy} onClick={download} disabled={loading} />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className={`w-full min-w-[960px] border-collapse text-[13px] ${loading ? "opacity-50" : ""}`}>
          <thead>
            <tr>
              <th className={`${th} w-[19%]`}>Equipment</th><th className={`${th} w-24`}>Model No.</th><th className={`${th} w-[30%]`}>Supplier — company · phone · address · website</th>
              <th className={`${th} w-14 text-right`}>Qty</th><th className={`${th} w-12 text-right`}>Out</th>
              <th className={`${th} w-16 text-right`}>Free</th><th className={`${th} w-40`}>Wear & tear</th>
              <th className={`${th} w-24 text-center`}>Lock</th><th className={`${th} w-10`} />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && !loading && (
              <tr><td colSpan={9} className="border border-slate-200 px-3 py-8 text-center text-slate-400">No items yet. Click “+ Add item”.</td></tr>
            )}
            {items.map((it) => {
              const o = out.get(it.id) ?? 0, avail = Math.max(0, it.quantity - o);
              return (
                <tr key={it.id} className={it.locked ? "bg-slate-50/80" : ""}>
                  {textCol(it, "name", "Equipment", "font-semibold")}
                  {textCol(it, "model_no", "Model No.")}
                  <td className={td}>
                    <div className="grid grid-cols-2 gap-x-1">
                      {([["company", "Company", "font-semibold"], ["phone", "Phone", ""], ["address", "Address", "text-xs"], ["website", "Website", "text-xs"]] as const).map(([k, label, cls]) => (
                        <EditCell key={k} value={it[k]} disabled={it.locked} placeholder={it.locked ? "" : label} label={`${it.name} — ${label}`} className={`${cls} py-0.5`}
                          onSave={(v) => patch(it.id, { [k]: v.trim() })} />
                      ))}
                    </div>
                  </td>
                  <td className={td}>
                    <EditCell value={it.quantity} type="number" align="right" disabled={it.locked} label={`${it.name} — Quantity`}
                      onSave={(v) => {
                        const n = parseNum(v);
                        if (n == null || n === undefined || !Number.isInteger(n)) return flash("Quantity must be a whole number", "error");
                        if (n < o) return flash(`${o} are out with workers — the quantity can't be less`, "error");
                        patch(it.id, { quantity: n });
                      }} />
                  </td>
                  <td className={`${td} px-2 text-right tabular-nums`}>{o}</td>
                  <td className={`${td} px-2 text-right tabular-nums font-semibold ${avail === 0 ? "text-red-600" : "text-emerald-700"}`}>{avail}</td>
                  <td className={`${td} px-2`}>
                    <WearSlider value={it.wear_pct} disabled={it.locked} label={`${it.name} — wear and tear`} onCommit={(v) => patch(it.id, { wear_pct: v })} />
                  </td>
                  <td className={`${td} text-center`}>
                    <button type="button" onClick={() => patch(it.id, { locked: !it.locked })} aria-pressed={it.locked}
                      title={it.locked ? "Locked — click to unlock and edit" : "Click to lock this row"}
                      className={`whitespace-nowrap text-xs font-semibold px-2 py-1 rounded-md border ${it.locked ? "bg-amber-100 border-amber-300 text-amber-800" : "border-slate-300 text-slate-500 hover:bg-slate-100"}`}>
                      {it.locked ? "🔒 Locked" : "🔓 Lock"}
                    </button>
                  </td>
                  <td className={`${td} text-center`}>
                    <button type="button" onClick={() => remove(it)} disabled={it.locked} title="Delete this item"
                      className="w-7 h-7 rounded-full text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30">×</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 0–100 % slider; saves when let go. Green → amber → red as it wears. */
export function WearSlider({ value, onCommit, disabled, label }: { value: number; onCommit: (v: number) => void; disabled?: boolean; label?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const color = v >= 70 ? "accent-red-600 text-red-700" : v >= 40 ? "accent-amber-500 text-amber-700" : "accent-emerald-600 text-emerald-700";
  const commit = () => { if (v !== value) onCommit(v); };
  return (
    <div className="flex items-center gap-2">
      <input type="range" min={0} max={100} step={5} value={v} disabled={disabled} aria-label={label}
        onChange={(e) => setV(Number(e.target.value))} onMouseUp={commit} onTouchEnd={commit} onKeyUp={commit} onBlur={commit}
        className={`flex-1 ${color} disabled:opacity-60`} />
      <span className={`w-10 text-right text-xs font-bold tabular-nums ${color}`}>{v}%</span>
    </div>
  );
}

/* ================================================================ TRANSPORT */

function TransportSection({ flash }: { flash: Flash }) {
  const today = todayDubai();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [logs, setLogs] = useState<VehicleLog[]>([]);
  const [fuel, setFuel] = useState<FuelPrice[]>([]);
  const [ym, setYm] = useState(today.slice(0, 7));
  const [vid, setVid] = useState("");
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const from = `${ym}-01`, to = lastDay(ym);

  useEffect(() => {
    supabase.from(T.vehicles).select("*").order("sort").order("name").then(({ data, error }) => {
      if (error) flash(`Couldn't load the vehicles: ${error.message}`, "error");
      const vs = (data as Vehicle[]) ?? [];
      setVehicles(vs);
      setVid((cur) => cur || vs.find((v) => v.active)?.id || "");
    });
    supabase.from(T.fuel).select("month,petrol,diesel").then(({ data, error }) => {
      if (error) flash(`Couldn't load the fuel prices: ${error.message}`, "error");
      setFuel((data as FuelPrice[]) ?? []);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    setLoading(true);
    // This month's lines for every vehicle, plus the last line before it (for the next starting KM).
    supabase.from(T.vehicleLogs).select("*").lte("log_date", to).order("log_date").then(({ data, error }) => {
      if (error) flash(`Couldn't load the register: ${error.message}`, "error");
      setLogs((data as VehicleLog[]) ?? []);
      setLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ym]);

  const vehicle = vehicles.find((v) => v.id === vid);
  const monthLogs = (id: string) => logs.filter((l) => l.vehicle_id === id && l.log_date >= from && l.log_date <= to);
  const reg = useMemo(() => vehicleRegister(monthLogs(vid)), [logs, vid, ym]);   // eslint-disable-line react-hooks/exhaustive-deps
  const monthLabel = `${MONTHS[Number(ym.slice(5)) - 1].slice(0, 3)}-${ym.slice(2, 4)}`;

  async function patchVehicle(id: string, p: Partial<Vehicle>) {
    const before = vehicles;
    setVehicles((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
    if (!(await run(flash, supabase.from(T.vehicles).update(p).eq("id", id)))) setVehicles(before);
  }
  async function addVehicle() {
    const { data, error } = await supabase.from(T.vehicles)
      .insert({ name: "New vehicle", sort: Math.max(0, ...vehicles.map((x) => x.sort)) + 1 }).select().single();
    if (error) return flash(`Couldn't add: ${error.message}`, "error");
    setVehicles((xs) => [...xs, data as Vehicle]);
  }
  async function patchLog(id: string, p: Partial<VehicleLog>) {
    const before = logs;
    setLogs((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
    if (!(await run(flash, supabase.from(T.vehicleLogs).update(p).eq("id", id)))) setLogs(before);
  }
  const fuelNow = fuel.find((f) => f.month === from);
  /** Saves only the price that was typed, so petrol and diesel never overwrite each other. */
  async function saveFuel(k: "petrol" | "diesel", v: string) {
    const n = parseNum(v);
    if (n === undefined || n === 0) return flash("Type the price per litre, e.g. 2.65", "error");
    const before = fuel;
    setFuel((xs) => [...xs.filter((x) => x.month !== from), { month: from, petrol: null, diesel: null, ...fuelNow, [k]: n }]);
    if (!(await run(flash, supabase.from(T.fuel).upsert({ month: from, [k]: n }, { onConflict: "month" })))) setFuel(before);
  }
  async function addLog() {
    if (!vid) return;
    const prev = logs.filter((l) => l.vehicle_id === vid && l.end_km != null).sort((a, b) => a.log_date.localeCompare(b.log_date)).pop();
    const date = today >= from && today <= to ? today : from;
    const { data, error } = await supabase.from(T.vehicleLogs)
      .insert({ vehicle_id: vid, log_date: date, start_km: prev?.end_km ?? null }).select().single();
    if (error) return flash(`Couldn't add the line: ${error.message}`, "error");
    setLogs((xs) => [...xs, data as VehicleLog]);
  }
  async function removeLog(l: VehicleLog) {
    if (!confirm(`Delete the line of ${dmy(l.log_date)}? This can't be undone.`)) return;
    if (await run(flash, supabase.from(T.vehicleLogs).delete().eq("id", l.id))) setLogs((xs) => xs.filter((x) => x.id !== l.id));
  }
  async function download(kind: "xlsx" | "pdf") {
    setBusy(kind);
    try {
      const x = await import("../lib/registersExport");
      const list = vehicles.filter((v) => v.active).map((v) => ({ v, sheet: x.vehicleSheet(v, monthLabel, vehicleRegister(monthLogs(v.id)), fuelNow) }));
      x.downloadVehicles(list, ym, kind);
    } catch (e: any) { flash(`Couldn't create the file: ${e?.message ?? e}`, "error"); }
    finally { setBusy(""); }
  }

  const expiry = (iso: string | null) => {
    if (!iso) return <span className="text-xs text-amber-700">add date</span>;
    const d = daysUntil(iso, today);
    if (d < 0) return <span className="text-xs font-bold text-red-600">expired</span>;
    if (d <= 30) return <span className="text-xs font-bold text-amber-700">in {d} day{d === 1 ? "" : "s"}</span>;
    return null;
  };
  const numSave = (id: string, k: keyof VehicleLog) => (v: string) => {
    const n = parseNum(v);
    if (n === undefined) return flash("Type a number", "error");
    patchLog(id, { [k]: n });
  };

  return (
    <div className="space-y-4">
      {/* Vehicles */}
      <div className="bg-white rounded-2xl shadow-sm p-3 md:p-4 space-y-3">
        <div className="flex items-center gap-3">
          <div>
            <div className="font-bold text-brand-ink">Vehicles</div>
            <div className="text-xs text-slate-500">Workers request a vehicle on their phone; the key is handed over from the Queue tab.</div>
          </div>
          <button type="button" onClick={addVehicle} className="bg-brand-ink text-white font-bold px-3 py-1.5 rounded-lg text-sm">+ Add vehicle</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-sm">
            <thead><tr>
              <th className={th}>Make & model</th><th className={`${th} w-32`}>Registration No.</th>
              <th className={`${th} w-48`}>Registration expiry</th><th className={`${th} w-48`}>Insurance expiry</th>
              <th className={th}>Note</th><th className={`${th} w-24 text-center`}>In use</th>
            </tr></thead>
            <tbody>
              {vehicles.map((v) => (
                <tr key={v.id} className={v.active ? "" : "opacity-50"}>
                  <td className={td}><EditCell value={v.name} label={`${v.name} — make and model`} className="font-semibold"
                    onSave={(s) => (s.trim() ? patchVehicle(v.id, { name: s.trim() }) : flash("The vehicle needs a name", "error"))} /></td>
                  <td className={td}><EditCell value={v.plate} label={`${v.name} — registration number`} onSave={(s) => patchVehicle(v.id, { plate: s.trim() })} /></td>
                  <td className={td}><div className="flex items-center gap-1"><EditCell type="date" value={v.reg_expiry} label={`${v.name} — registration expiry`}
                    onSave={(s) => patchVehicle(v.id, { reg_expiry: s || null })} />{expiry(v.reg_expiry)}</div></td>
                  <td className={td}><div className="flex items-center gap-1"><EditCell type="date" value={v.insurance_expiry} label={`${v.name} — insurance expiry`}
                    onSave={(s) => patchVehicle(v.id, { insurance_expiry: s || null })} />{expiry(v.insurance_expiry)}</div></td>
                  <td className={td}><EditCell value={v.note} className="text-xs" label={`${v.name} — note`} onSave={(s) => patchVehicle(v.id, { note: s.trim() })} /></td>
                  <td className={`${td} text-center`}>
                    <input type="checkbox" checked={v.active} aria-label={`${v.name} — in use`} onChange={(e) => patchVehicle(v.id, { active: e.target.checked })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Monthly register */}
      <div className="bg-white rounded-2xl shadow-sm p-3 md:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="font-bold text-brand-ink">Monthly Vehicle Transportation & Maintenance Register</div>
          <select aria-label="Vehicle" value={vid} onChange={(e) => setVid(e.target.value)}
            className="border border-slate-300 rounded-lg px-2 py-1 text-sm bg-white font-semibold">
            {vehicles.filter((v) => v.active).map((v) => <option key={v.id} value={v.id}>{v.name}{v.plate ? ` · ${v.plate}` : ""}</option>)}
          </select>
          <MonthPicker ym={ym} onChange={setYm} />
          <button type="button" onClick={addLog} disabled={!vid} className="bg-brand-ink text-white font-bold px-3 py-1.5 rounded-lg text-sm disabled:opacity-40">+ Add line</button>
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-slate-500">All vehicles, {monthLabel}</span>
            <DownloadButtons busy={busy} onClick={download} />
          </div>
        </div>
        {vehicle && (
          <div className="text-xs text-slate-600 flex flex-wrap gap-x-5">
            <span><b>Vehicle:</b> {vehicle.name}</span><span><b>Registration:</b> {vehicle.plate || "—"}</span>
            <span><b>Next renewal:</b> {dmy(vehicle.reg_expiry) || "—"}</span><span><b>Reporting month:</b> {monthLabel}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-sky-200 bg-sky-50/60 px-3 py-2">
          <div>
            <div className="text-sm font-semibold text-brand-ink">Fuel price per litre · {monthLabel}</div>
            <div className="text-xs text-slate-500">Type it once a month; it is for all vehicles.</div>
          </div>
          {(["petrol", "diesel"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              {k === "petrol" ? "Petrol" : "Diesel"}
              <span className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white pl-2 pr-1">
                <span className="text-xs font-normal text-slate-500">AED</span>
                <span className="w-20"><EditCell key={from} value={perLitre(fuelNow?.[k])} type="number" align="right" placeholder="0.00"
                  label={`${k === "petrol" ? "Petrol" : "Diesel"} price per litre, ${monthLabel}`} onSave={(v) => saveFuel(k, v)} /></span>
              </span>
            </label>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className={`w-full min-w-[1400px] border-collapse text-[13px] ${loading ? "opacity-50" : ""}`}>
            <thead><tr>
              {["S. No.", "Date", "Starting KM", "Ending KM", "KM per Trip", "Cumulative KM", "Petrol Cost", "Cumulative Petrol Cost", "Workshop Cost",
                "Type of Repair", "Fine Date", "Fine Amount", "Fine Responsibility (Name)", "Total (petrol + workshop + fine)", ""].map((h, i) =>
                <th key={i} className={`${th} ${i === 14 ? "w-8" : ""}`}>{h}</th>)}
            </tr></thead>
            <tbody>
              {reg.rows.length === 0 && (
                <tr><td colSpan={15} className="border border-slate-200 px-3 py-8 text-center text-slate-400">No lines this month. Click “+ Add line”.</td></tr>
              )}
              {reg.rows.map((r, i) => (
                <tr key={r.id}>
                  <td className={`${td} px-2 text-center`}>{i + 1}</td>
                  <td className={`${td} w-36`}><EditCell type="date" value={r.log_date} label={`Line ${i + 1} — date`}
                    onSave={(s) => (s ? patchLog(r.id, { log_date: s }) : flash("Pick a date", "error"))} /></td>
                  <td className={td}><EditCell value={r.start_km} align="right" type="number" label={`Line ${i + 1} — starting KM`} onSave={numSave(r.id, "start_km")} /></td>
                  <td className={td}><EditCell value={r.end_km} align="right" type="number" label={`Line ${i + 1} — ending KM`} onSave={numSave(r.id, "end_km")} /></td>
                  <td className={`${td} px-2 text-right tabular-nums bg-slate-50 ${r.km != null && r.km < 0 ? "text-red-600 font-bold" : ""}`}>{r.km == null ? "" : num(r.km)}</td>
                  <td className={`${td} px-2 text-right tabular-nums bg-slate-50`}>{num(r.cumKm)}</td>
                  <td className={td}><EditCell value={r.petrol_cost} align="right" type="number" label={`Line ${i + 1} — petrol`} onSave={numSave(r.id, "petrol_cost")} /></td>
                  <td className={`${td} px-2 text-right tabular-nums bg-slate-50`}>{money(r.cumPetrol)}</td>
                  <td className={td}><EditCell value={r.workshop_cost} align="right" type="number" label={`Line ${i + 1} — workshop`} onSave={numSave(r.id, "workshop_cost")} /></td>
                  <td className={td}><EditCell value={r.repair_type} label={`Line ${i + 1} — repair`} onSave={(s) => patchLog(r.id, { repair_type: s.trim() })} /></td>
                  <td className={`${td} w-36`}><EditCell type="date" value={r.fine_date} label={`Line ${i + 1} — fine date`} onSave={(s) => patchLog(r.id, { fine_date: s || null })} /></td>
                  <td className={td}><EditCell value={r.fine_amount} align="right" type="number" label={`Line ${i + 1} — fine amount`} onSave={numSave(r.id, "fine_amount")} /></td>
                  <td className={td}><EditCell value={r.fine_person} label={`Line ${i + 1} — fine responsibility`} onSave={(s) => patchLog(r.id, { fine_person: s.trim() })} /></td>
                  <td className={`${td} px-2 text-right tabular-nums bg-slate-50 font-semibold`}>{r.rowTotal ? money(r.rowTotal) : ""}</td>
                  <td className={`${td} text-center`}>
                    <button type="button" onClick={() => removeLog(r)} title="Delete this line" className="w-7 h-7 rounded-full text-slate-400 hover:bg-red-50 hover:text-red-600">×</button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-[#FFC000] font-bold">
                <td className={`${td} px-2`} colSpan={4}>TOTAL</td>
                <td className={`${td} px-2 text-right tabular-nums`}>{num(reg.total.km)}</td><td className={td} />
                <td className={`${td} px-2 text-right tabular-nums`}>{money(reg.total.petrol)}</td><td className={td} />
                <td className={`${td} px-2 text-right tabular-nums`}>{money(reg.total.workshop)}</td><td className={td} colSpan={2} />
                <td className={`${td} px-2 text-right tabular-nums`}>{money(reg.total.fines)}</td><td className={td} />
                <td className={`${td} px-2 text-right tabular-nums`}>{money(reg.total.all)}</td><td className={td} />
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="text-xs text-slate-500">Grey columns are worked out. A new line starts from the last ending KM.</div>
      </div>
    </div>
  );
}

/* =============================================================== PETTY CASH */

const blankPetty = (date: string, voucher: number) => ({
  entry_date: date, voucher_no: String(voucher), category: "", description: "", amount_received: "", paid_to: "",
  payment_mode: "Cash", expense_amount: "", contact: "", remarks: "",
});

function PettySection({ flash }: { flash: Flash }) {
  const today = todayDubai();
  const [all, setAll] = useState<PettyRow[]>([]);
  const [ym, setYm] = useState(today.slice(0, 7));
  const [form, setForm] = useState<ReturnType<typeof blankPetty> | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const from = `${ym}-01`, to = lastDay(ym);

  useEffect(() => {
    supabase.from(T.petty).select("*").order("entry_date").then(({ data, error }) => {
      if (error) flash(`Couldn't load petty cash: ${error.message}`, "error");
      setAll((data as PettyRow[]) ?? []);
      setLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const opening = all.filter((r) => r.entry_date < from).reduce((s, r) => s + Number(r.amount_received ?? 0) - Number(r.expense_amount ?? 0), 0);
  const reg = useMemo(() => pettyRegister(all.filter((r) => r.entry_date >= from && r.entry_date <= to), opening), [all, from, to, opening]);
  const nextVoucher = Math.max(0, ...all.map((r) => r.voucher_no ?? 0)) + 1;
  const monthLabel = `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;

  async function save() {
    if (!form) return;
    const rec = parseNum(form.amount_received), exp = parseNum(form.expense_amount), v = parseNum(form.voucher_no);
    if (rec === undefined || exp === undefined) return flash("Amounts must be numbers", "error");
    if (rec == null && exp == null) return flash("Enter an amount received or an expense amount", "error");
    if (!form.entry_date) return flash("Pick a date", "error");
    setSaving(true);
    const row = {
      entry_date: form.entry_date, voucher_no: v ? Math.round(v) : null, category: form.category.trim(), description: form.description.trim(),
      amount_received: rec, paid_to: form.paid_to.trim(), payment_mode: form.payment_mode, expense_amount: exp,
      contact: form.contact.trim(), remarks: form.remarks.trim(),
    };
    const { data, error } = await supabase.from(T.petty).insert(row).select().single();
    setSaving(false);
    if (error) return flash(`Couldn't save: ${error.message}`, "error");
    setAll((xs) => [...xs, data as PettyRow]);
    flash("Saved", "success");
    setForm(null);
  }
  async function remove(r: PettyRow) {
    if (!confirm(`Delete voucher ${r.voucher_no ?? ""} of ${dmy(r.entry_date)}? This can't be undone.`)) return;
    if (await run(flash, supabase.from(T.petty).delete().eq("id", r.id), "Deleted")) setAll((xs) => xs.filter((x) => x.id !== r.id));
  }
  async function download(kind: "xlsx" | "pdf") {
    setBusy(kind);
    try { (await import("../lib/registersExport")).downloadPetty(reg, monthLabel, ym, kind); }
    catch (e: any) { flash(`Couldn't create the file: ${e?.message ?? e}`, "error"); }
    finally { setBusy(""); }
  }

  const f = form;
  const inp = "w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue/40";
  const field = (label: string, el: React.ReactNode) => <label className="block text-xs font-semibold text-slate-600">{label}<div className="mt-1">{el}</div></label>;

  return (
    <div className="bg-white rounded-2xl shadow-sm p-3 md:p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <div className="font-bold text-brand-ink">Petty Cash Register – Daily Expense Details</div>
          <div className="text-xs text-slate-500">Admin only. Kept separate from Finance.</div>
        </div>
        <button type="button" onClick={() => setForm(blankPetty(today >= from && today <= to ? today : from, nextVoucher))}
          className="bg-brand-blue text-white font-bold w-9 h-9 rounded-full text-xl leading-none shadow" title="Add an entry" aria-label="Add petty cash entry">+</button>
        <MonthPicker ym={ym} onChange={setYm} />
        <div className="ml-auto"><DownloadButtons busy={busy} onClick={download} disabled={loading} /></div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {([["Brought forward", reg.opening], ["Received", reg.received], ["Spent", reg.spent], ["Cash in hand", reg.closing]] as const).map(([k, v]) => (
          <div key={k} className="rounded-xl border border-slate-200 px-3 py-2">
            <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">{k}</div>
            <div className={`text-lg font-extrabold tabular-nums ${v < 0 ? "text-red-600" : "text-brand-ink"}`}>AED {money(v)}</div>
          </div>
        ))}
      </div>

      {f && (
        <div className="rounded-xl border-2 border-brand-blue/30 bg-sky-50/50 p-3 space-y-3">
          <div className="font-semibold text-brand-ink text-sm">New entry</div>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {field("Date", <input type="date" className={inp} value={f.entry_date} onChange={(e) => setForm({ ...f, entry_date: e.target.value })} />)}
            {field("Voucher No.", <input className={inp} inputMode="numeric" value={f.voucher_no} onChange={(e) => setForm({ ...f, voucher_no: e.target.value })} />)}
            {field("Expense category", <>
              <input className={inp} list="petty-cats" value={f.category} onChange={(e) => setForm({ ...f, category: e.target.value })} />
              <datalist id="petty-cats">{PETTY_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
            </>)}
            <div className="col-span-2 md:col-span-3">{field("Description / purpose", <input className={inp} value={f.description} onChange={(e) => setForm({ ...f, description: e.target.value })} />)}</div>
            {field("Amount received", <input className={inp} inputMode="decimal" placeholder="cash in" value={f.amount_received} onChange={(e) => setForm({ ...f, amount_received: e.target.value })} />)}
            {field("Expense amount", <input className={inp} inputMode="decimal" placeholder="cash out" value={f.expense_amount} onChange={(e) => setForm({ ...f, expense_amount: e.target.value })} />)}
            {field("Paid to", <input className={inp} value={f.paid_to} onChange={(e) => setForm({ ...f, paid_to: e.target.value })} />)}
            {field("Payment mode", <select className={inp} value={f.payment_mode} onChange={(e) => setForm({ ...f, payment_mode: e.target.value })}>
              {PAYMENT_MODES.map((m) => <option key={m}>{m}</option>)}</select>)}
            {field("Contact number", <input className={inp} value={f.contact} onChange={(e) => setForm({ ...f, contact: e.target.value })} />)}
            {field("Remarks / supplier", <input className={inp} value={f.remarks} onChange={(e) => setForm({ ...f, remarks: e.target.value })} />)}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={saving} className="bg-brand-blue text-white font-bold px-4 py-2 rounded-lg text-sm disabled:opacity-50">{saving ? "Saving…" : "Save entry"}</button>
            <button type="button" onClick={() => setForm(null)} className="px-4 py-2 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className={`w-full min-w-[1200px] border-collapse text-sm ${loading ? "opacity-50" : ""}`}>
          <thead className="bg-[#FFF2CC]"><tr>
            {["S. No.", "Date", "Voucher No.", "Expense Category", "Expense Description / Purpose", "Amount Received", "Paid To", "Payment Mode",
              "Expense Amount", "Balance Amount", "Contact Number", "Remarks / Supplier", ""].map((h, i) =>
              <th key={i} className="border border-slate-300 px-2 py-1.5 text-xs font-semibold text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {reg.opening !== 0 && (
              <tr className="text-slate-500 italic"><td className={`${td} px-2`} colSpan={9}>Balance brought forward</td>
                <td className={`${td} px-2 text-right tabular-nums`}>{money(reg.opening)}</td><td className={td} colSpan={3} /></tr>
            )}
            {reg.rows.length === 0 && (
              <tr><td colSpan={13} className="border border-slate-200 px-3 py-8 text-center text-slate-400">No entries in {monthLabel}. Click + to add one.</td></tr>
            )}
            {reg.rows.map((r, i) => (
              <tr key={r.id}>
                <td className={`${td} px-2 text-center`}>{i + 1}</td>
                <td className={`${td} px-2 whitespace-nowrap`}>{dmy(r.entry_date)}</td>
                <td className={`${td} px-2 text-center`}>{r.voucher_no ?? ""}</td>
                <td className={`${td} px-2`}>{r.category}</td>
                <td className={`${td} px-2`}>{r.description}</td>
                <td className={`${td} px-2 text-right tabular-nums`}>{r.amount_received == null ? "–" : money(Number(r.amount_received))}</td>
                <td className={`${td} px-2`}>{r.paid_to}</td>
                <td className={`${td} px-2`}>{r.payment_mode}</td>
                <td className={`${td} px-2 text-right tabular-nums`}>{r.expense_amount == null ? "" : money(Number(r.expense_amount))}</td>
                <td className={`${td} px-2 text-right tabular-nums font-semibold ${r.balance < 0 ? "text-red-600" : ""}`}>{money(r.balance)}</td>
                <td className={`${td} px-2`}>{r.contact}</td>
                <td className={`${td} px-2`}>{r.remarks}</td>
                <td className={`${td} text-center`}>
                  <button type="button" onClick={() => remove(r)} title="Delete this entry" className="w-7 h-7 rounded-full text-slate-400 hover:bg-red-50 hover:text-red-600">×</button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="bg-[#92D050] font-bold">
            <td className={`${td} px-2`} colSpan={5}>TOTAL</td>
            <td className={`${td} px-2 text-right tabular-nums`}>{money(reg.received)}</td><td className={td} colSpan={2} />
            <td className={`${td} px-2 text-right tabular-nums`}>{money(reg.spent)}</td>
            <td className={`${td} px-2 text-right tabular-nums`}>{money(reg.closing)}</td><td className={td} colSpan={3} />
          </tr></tfoot>
        </table>
      </div>
    </div>
  );
}
