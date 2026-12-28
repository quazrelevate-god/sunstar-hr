import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { todayDubai } from "../lib/data";
import type { ToastKind } from "./Toast";
import { STATUS_LABEL, T, booking, dmy, isLate, num } from "../lib/registers";
import type { StockRow, ToolRequest, VehicleRequest, VehicleStatus } from "../lib/registers";

/*
 * Worker's phone: request a tool (from what is free in the stores) or a
 * vehicle, for a number of hours a day between two dates. The admin approves
 * when handing it over, and takes it back with "Handover".
 */

type Kind = "tool" | "vehicle";
const STATUS_CLS: Record<string, string> = {
  requested: "bg-amber-100 text-amber-800", delivered: "bg-sky-100 text-sky-800", returned: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-700", cancelled: "bg-slate-100 text-slate-500",
};

export default function EmployeeRequests({ flash, sites }: { flash: (m: string, k?: ToastKind) => void; sites: string[] }) {
  const { employee } = useAuth();
  const today = todayDubai();
  const [kind, setKind] = useState<Kind>("tool");
  const [stock, setStock] = useState<StockRow[]>([]);
  const [vehicles, setVehicles] = useState<VehicleStatus[]>([]);
  const [mine, setMine] = useState<{ tools: ToolRequest[]; vehicles: VehicleRequest[] }>({ tools: [], vehicles: [] });
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState(1);
  const [hours, setHours] = useState("8");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [site, setSite] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    const [s, v, a, b] = await Promise.all([
      supabase.rpc("sunstar_tool_stock"),
      supabase.rpc("sunstar_vehicle_status"),
      supabase.from(T.toolReq).select("*").order("created_at", { ascending: false }).limit(50),
      supabase.from(T.vehicleReq).select("*").order("created_at", { ascending: false }).limit(50),
    ]);
    const err = s.error ?? v.error ?? a.error ?? b.error;
    if (err) flash(`Couldn't load: ${err.message}`, "error");
    setStock((s.data as StockRow[]) ?? []);
    setVehicles((v.data as VehicleStatus[]) ?? []);
    setMine({ tools: (a.data as ToolRequest[]) ?? [], vehicles: (b.data as VehicleRequest[]) ?? [] });
  }
  useEffect(() => {
    load();
    const ch = supabase.channel("my-requests")
      .on("postgres_changes", { event: "*", schema: "public", table: T.toolReq }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: T.vehicleReq }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const item = stock.find((s) => s.id === itemId);
  const vehicle = vehicles.find((v) => v.id === itemId);
  const h = Number(hours);
  const lo = from <= to ? from : to, hi = from <= to ? to : from;
  const b = booking({ from_date: lo, to_date: hi, hours_per_day: Number.isFinite(h) ? h : 0 });

  function pick(k: Kind) { setKind(k); setItemId(""); setQty(1); }

  async function submit() {
    if (!employee) return;
    if (!itemId) return flash(kind === "tool" ? "Pick a tool" : "Pick a vehicle", "error");
    if (!(h > 0 && h <= 24)) return flash("Hours per day must be between 1 and 24", "error");
    if (lo < today) return flash("The dates can't be in the past", "error");
    if (kind === "tool" && (!item || qty < 1 || qty > item.available)) return flash(`Only ${item?.available ?? 0} available`, "error");
    setSaving(true);
    const base = { employee_id: employee.id, employee_name: employee.full_name, hours_per_day: h, from_date: lo, to_date: hi, site: site.trim() };
    const { error } = kind === "tool"
      ? await supabase.from(T.toolReq).insert({ ...base, item_id: itemId, qty, note: note.trim() })
      : await supabase.from(T.vehicleReq).insert({ ...base, vehicle_id: itemId, purpose: note.trim() });
    setSaving(false);
    if (error) return flash(error.message, "error");
    flash("Request sent — the office will approve it when handing over", "success");
    setItemId(""); setQty(1); setNote("");
    load();
  }
  async function cancel(table: string, id: string) {
    if (!confirm("Cancel this request?")) return;
    const { error } = await supabase.from(table).update({ status: "cancelled" }).eq("id", id).eq("status", "requested");
    if (error) return flash(error.message, "error");
    load();
  }

  const inp = "w-full border border-gray-300 rounded-xl px-3.5 py-3 text-[17px] bg-white focus:outline-none focus:ring-2 focus:ring-brand-blue/40";
  const label = "block text-sm font-bold text-brand-ink mb-1";
  const seg = (on: boolean) => `flex-1 py-3 rounded-xl text-[15px] font-bold transition ${on ? "bg-brand-blue text-white shadow" : "text-gray-600"}`;
  const toolName = (id: string) => stock.find((s) => s.id === id)?.name ?? "Tool";
  const vehicleName = (id: string) => { const v = vehicles.find((x) => x.id === id); return v ? `${v.name}${v.plate ? ` · ${v.plate}` : ""}` : "Vehicle"; };
  const list = [
    ...mine.tools.map((r) => ({ r, table: T.toolReq, title: `${r.qty} × ${toolName(r.item_id)}` })),
    ...mine.vehicles.map((r) => ({ r, table: T.vehicleReq, title: vehicleName(r.vehicle_id) })),
  ].sort((a, b) => b.r.created_at.localeCompare(a.r.created_at));

  return (
    <div className="space-y-4 max-w-xl mx-auto">
      <div className="bg-white rounded-2xl shadow-sm p-4 space-y-4">
        <div className="flex gap-1 bg-gray-100 rounded-2xl p-1" role="tablist">
          <button role="tab" aria-selected={kind === "tool"} className={seg(kind === "tool")} onClick={() => pick("tool")}>🔧 Tool</button>
          <button role="tab" aria-selected={kind === "vehicle"} className={seg(kind === "vehicle")} onClick={() => pick("vehicle")}>🚗 Vehicle</button>
        </div>

        <div>
          <label className={label} htmlFor="req-item">{kind === "tool" ? "Tool" : "Vehicle"}</label>
          <select id="req-item" value={itemId} onChange={(e) => { setItemId(e.target.value); setQty(1); }} className={inp}>
            <option value="">{kind === "tool" ? "Choose a tool…" : "Choose a vehicle…"}</option>
            {kind === "tool"
              ? stock.map((s) => <option key={s.id} value={s.id} disabled={s.available === 0}>
                  {s.name}{s.model_no ? ` (${s.model_no})` : ""} — {s.available === 0 ? "none free" : `${s.available} free`}</option>)
              : vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}{v.plate ? ` · ${v.plate}` : ""}{v.busy ? " — out now" : ""}</option>)}
          </select>
          {kind === "tool" && stock.length === 0 && <div className="text-sm text-gray-500 mt-1">No tools in the stores yet.</div>}
          {vehicle?.busy && <div className="text-sm text-amber-700 mt-1">This vehicle is out now. You can still ask; the office will give it when it's back.</div>}
        </div>

        {kind === "tool" && item && (
          <div>
            <label className={label}>Quantity <span className="font-normal text-gray-500">({item.available} free)</span></label>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} className="w-12 h-12 rounded-xl bg-gray-100 text-2xl font-bold" aria-label="Less">−</button>
              <div className="text-2xl font-extrabold w-12 text-center tabular-nums" aria-live="polite">{qty}</div>
              <button type="button" onClick={() => setQty((q) => Math.min(item.available, q + 1))} className="w-12 h-12 rounded-xl bg-gray-100 text-2xl font-bold" aria-label="More">+</button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div><label className={label} htmlFor="req-from">From</label><input id="req-from" type="date" min={today} value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} className={inp} /></div>
          <div><label className={label} htmlFor="req-to">To</label><input id="req-to" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} className={inp} /></div>
        </div>
        <div>
          <label className={label} htmlFor="req-hours">Hours per day</label>
          <input id="req-hours" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} className={inp} />
        </div>
        <div className="rounded-xl bg-brand-blueSoft px-3.5 py-2.5 text-[15px] text-brand-blueDark">
          <b>{b.days} day{b.days === 1 ? "" : "s"} × {num(Number.isFinite(h) ? h : 0)} h = {num(b.hours)} hours</b>
          <div className="text-sm">Hand it back by {dmy(hi)}.</div>
        </div>
        <div>
          <label className={label} htmlFor="req-site">Site</label>
          <input id="req-site" list="req-sites" value={site} onChange={(e) => setSite(e.target.value)} className={inp} placeholder="Where it will be used" />
          <datalist id="req-sites">{sites.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <div>
          <label className={label} htmlFor="req-note">{kind === "tool" ? "Note" : "Purpose"} <span className="font-normal text-gray-500">(optional)</span></label>
          <input id="req-note" value={note} onChange={(e) => setNote(e.target.value)} className={inp} />
        </div>
        <button type="button" onClick={submit} disabled={saving}
          className="w-full bg-brand-blue hover:bg-brand-blueDark text-white font-bold py-4 rounded-2xl text-lg shadow disabled:opacity-50">
          {saving ? "Sending…" : kind === "tool" ? "Request tool" : "Request vehicle"}
        </button>
      </div>

      <div className="bg-white rounded-2xl shadow-sm p-4">
        <div className="font-bold text-brand-ink mb-2">My requests</div>
        {list.length === 0 ? <div className="text-sm text-gray-500">None yet.</div> : (
          <ul className="divide-y">
            {list.map(({ r, table, title }) => {
              const late = isLate(r, today);
              return (
                <li key={r.id} className="py-3 flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-brand-ink">{title}</div>
                    <div className="text-sm text-gray-500">{dmy(r.from_date)} → {dmy(r.to_date)} · {num(Number(r.hours_per_day))} h/day{r.site ? ` · ${r.site}` : ""}</div>
                    <span className={`inline-block mt-1 text-xs font-bold rounded-full px-2 py-0.5 ${late ? "bg-red-600 text-white" : STATUS_CLS[r.status]}`}>
                      {late ? "Late — please hand it back" : STATUS_LABEL[r.status]}
                    </span>
                  </div>
                  {r.status === "requested" && (
                    <button type="button" onClick={() => cancel(table, r.id)} className="text-sm text-red-600 font-semibold px-2 py-1">Cancel</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
